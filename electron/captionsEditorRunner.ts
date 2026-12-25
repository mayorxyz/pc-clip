import { ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildFfmpegAssFilter, parseWhisperFullJson } from '../src/captions/assGenerator';
import {
  assHasDialogueEvents,
  buildBrandingFilterComplex,
} from '../src/captions/branding';
import type {
  CachedTranscript,
  CaptionEditorExportRequest,
  CaptionEditorExportResult,
  CaptionEditorProgressEvent,
  CaptionEditorTranscribeRequest,
  CaptionEditorTranscribeResult,
} from '../src/captions/types';
import {
  buildCaptionFfmpegArgs,
  buildWhisperArgs,
  checkCaptionDiskSpace,
  computeWhisperThreadCount,
  parseWhisperProgressPercent,
} from './captionRunner';
import { resolveFfmpegBinaries } from './ffmpegResolver';
import { checkDiskSpace, probeMedia } from './ffmpegRunner';
import { buildEncoderArgs, detectEncoders } from './gpuDetector';
import { readJsonAtomic, writeJsonAtomic } from './storageStore';
import { resolveWhisperAssets } from './whisperResolver';
import {
  fromWinLongPath,
  safeJoinPath,
  sanitizeWindowsFileName,
  toWinLongPath,
} from './winPaths';

interface ActiveEditorJob {
  jobId: string;
  proc: ChildProcess | null;
  cancelled: boolean;
  tempFiles: string[];
}

const activeEditorJobs = new Map<string, ActiveEditorJob>();

export function resolveBundledFontsDir(): string | undefined {
  const resourcesRoot = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    process.env.CLIPPER_FONTS_DIR,
    resourcesRoot ? path.join(resourcesRoot, 'fonts') : null,
    path.resolve(process.cwd(), 'public', 'fonts'),
    path.resolve(process.cwd(), 'dist', 'fonts'),
  ];
  for (const c of candidates) {
    if (!c) continue;
    try {
      if (fs.existsSync(c) && fs.statSync(c).isDirectory()) {
        return c;
      }
    } catch {
      // Ignore
    }
  }
  return undefined;
}

function unlinkFilesSafe(paths: string[]): void {
  for (const p of paths) {
    try {
      const safe = toWinLongPath(p);
      if (fs.existsSync(safe)) {
        fs.unlinkSync(safe);
      }
    } catch {
      // Ignore cleanup errors
    }
  }
}

function killProcGracefully(proc: ChildProcess | null): void {
  if (!proc || proc.killed) return;
  try {
    proc.stdin?.write('q\n');
  } catch {
    // Ignore
  }
  const t1 = setTimeout(() => {
    if (!proc.killed) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
  }, 250);
  t1.unref?.();
  const t2 = setTimeout(() => {
    if (!proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }
  }, 1000);
  t2.unref?.();
}

function killProcImmediate(proc: ChildProcess | null): void {
  if (!proc || proc.killed) return;
  try {
    proc.kill('SIGTERM');
  } catch {
    // Ignore
  }
  try {
    proc.kill('SIGKILL');
  } catch {
    // Ignore
  }
}

function parseOutTimeSeconds(progressChunk: string): number | null {
  const usMatch = progressChunk.match(/out_time_us=(\d+)/);
  if (usMatch) {
    const val = parseInt(usMatch[1], 10);
    if (Number.isFinite(val) && val >= 0) return val / 1_000_000;
  }
  const msMatch = progressChunk.match(/out_time_ms=(\d+)/);
  if (msMatch) {
    const val = parseInt(msMatch[1], 10);
    if (Number.isFinite(val) && val >= 0) return val / 1_000_000;
  }
  return null;
}

function computeTranscriptCacheKey(filePath: string, language: 'auto' | 'en'): string {
  const clean = fromWinLongPath(filePath);
  let sig = `${clean}|${language}`;
  try {
    const st = fs.statSync(toWinLongPath(clean));
    sig += `|${st.size}|${Math.floor(st.mtimeMs)}`;
  } catch {
    // Include path + language only if stat fails
  }
  return crypto.createHash('sha1').update(sig).digest('hex');
}

export function getCachedTranscript(
  cacheDir: string,
  filePath: string,
  language: 'auto' | 'en',
): CachedTranscript | null {
  const key = computeTranscriptCacheKey(filePath, language);
  const file = safeJoinPath(cacheDir, `${key}.json`);
  const cached = readJsonAtomic<CachedTranscript | null>(file, null);
  if (cached && cached.cacheKey === key && Array.isArray(cached.cues) && cached.cues.length > 0) {
    return cached;
  }
  return null;
}

function saveCachedTranscript(
  cacheDir: string,
  entry: CachedTranscript,
): void {
  fs.mkdirSync(toWinLongPath(cacheDir), { recursive: true });
  const file = safeJoinPath(cacheDir, `${entry.cacheKey}.json`);
  writeJsonAtomic(file, entry);
}

function spawnTracked(params: {
  job: ActiveEditorJob;
  binaryPath: string;
  args: string[];
  cwd?: string;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}): Promise<{ ok: boolean; cancelled: boolean; stderr: string; exitCode: number | null }> {
  const { job, binaryPath, args, cwd, onStdout, onStderr } = params;
  return new Promise((resolve) => {
    let proc: ChildProcess;
    try {
      proc = spawn(binaryPath, args, { cwd, windowsHide: true });
    } catch (err) {
      resolve({
        ok: false,
        cancelled: job.cancelled,
        stderr: err instanceof Error ? err.message : String(err),
        exitCode: -1,
      });
      return;
    }

    job.proc = proc;
    let stderr = '';

    proc.stdout?.on('data', (buf: Buffer) => onStdout?.(buf.toString('utf8')));
    proc.stderr?.on('data', (buf: Buffer) => {
      const text = buf.toString('utf8');
      stderr += text;
      if (stderr.length > 32_000) stderr = stderr.slice(-32_000);
      onStderr?.(text);
    });
    proc.on('close', (code) => {
      if (job.proc === proc) job.proc = null;
      resolve({
        ok: !job.cancelled && code === 0,
        cancelled: job.cancelled,
        stderr,
        exitCode: code,
      });
    });
    proc.on('error', (err) => {
      if (job.proc === proc) job.proc = null;
      resolve({
        ok: false,
        cancelled: job.cancelled,
        stderr: `${stderr}\n${err.message}`.trim(),
        exitCode: -1,
      });
    });
  });
}

function resolveUniqueMp4Path(outputDir: string, baseName: string): { finalPath: string; fileName: string } {
  const safeDir = toWinLongPath(outputDir);
  fs.mkdirSync(safeDir, { recursive: true });
  const safeBase = sanitizeWindowsFileName(baseName, 'video_captioned');

  let fileName = `${safeBase}.mp4`;
  let finalPath = safeJoinPath(safeDir, fileName);
  let counter = 1;
  while (fs.existsSync(finalPath)) {
    fileName = `${safeBase}_${counter}.mp4`;
    finalPath = safeJoinPath(safeDir, fileName);
    counter += 1;
    if (counter > 9999) {
      fileName = `${safeBase}_${Date.now()}.mp4`;
      finalPath = safeJoinPath(safeDir, fileName);
      break;
    }
  }
  return { finalPath, fileName };
}

export async function transcribeForCaptionEditor(
  req: CaptionEditorTranscribeRequest,
  cacheDir: string,
  tempDir: string,
  onProgress: (evt: CaptionEditorProgressEvent) => void,
): Promise<CaptionEditorTranscribeResult> {
  const displayPath = fromWinLongPath(req.filePath);
  const fileName = path.basename(displayPath);

  if (!req.forceRetranscribe) {
    const cached = getCachedTranscript(cacheDir, displayPath, req.language);
    if (cached) {
      onProgress({
        jobId: req.jobId,
        kind: 'transcribe',
        progress: 100,
        stage: 'Loaded cached transcript',
        status: 'done',
      });
      return {
        ok: true,
        fromCache: true,
        cues: cached.cues,
      };
    }
  }

  const whisper = resolveWhisperAssets();
  if (!whisper.cliPath || !whisper.modelPath) {
    const err =
      whisper.missingReason ||
      'Bundled whisper.cpp caption engine or model is missing.';
    onProgress({
      jobId: req.jobId,
      kind: 'transcribe',
      progress: 0,
      stage: 'Whisper unavailable',
      status: 'failed',
      error: err,
    });
    return { ok: false, cues: [], error: err };
  }

  const safeIn = toWinLongPath(displayPath);
  if (!fs.existsSync(safeIn)) {
    const err = 'Source video file not found on disk.';
    onProgress({
      jobId: req.jobId,
      kind: 'transcribe',
      progress: 0,
      stage: 'File missing',
      status: 'failed',
      error: err,
    });
    return { ok: false, cues: [], error: err };
  }

  const probe = await probeMedia(displayPath);
  if (!probe.hasAudio) {
    const err = 'This video has no audio track to transcribe. You can still import an .srt file.';
    onProgress({
      jobId: req.jobId,
      kind: 'transcribe',
      progress: 0,
      stage: 'No audio track',
      status: 'failed',
      error: err,
    });
    return { ok: false, cues: [], error: err };
  }

  const diskCheck = checkCaptionDiskSpace(cacheDir, tempDir, probe.duration);
  if (!diskCheck.ok) {
    const err = diskCheck.reason || 'Not enough free disk space for transcription.';
    onProgress({
      jobId: req.jobId,
      kind: 'transcribe',
      progress: 0,
      stage: 'Low disk space',
      status: 'failed',
      error: err,
    });
    return { ok: false, cues: [], error: err };
  }

  const { ffmpegPath } = resolveFfmpegBinaries();
  const threads = computeWhisperThreadCount();
  const tag = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
  fs.mkdirSync(toWinLongPath(tempDir), { recursive: true });
  const tempWav = safeJoinPath(tempDir, `.clipper_edcap_${tag}.wav`);
  const tempPrefix = path.join(fromWinLongPath(tempDir), `.clipper_edcap_${tag}`);
  const tempJson = `${tempPrefix}.json`;
  const tempSrt = `${tempPrefix}.srt`;
  const tempTxt = `${tempPrefix}.txt`;
  const tempFiles = [tempWav, tempJson, tempSrt, tempTxt];

  const job: ActiveEditorJob = {
    jobId: req.jobId,
    proc: null,
    cancelled: false,
    tempFiles: [...tempFiles],
  };
  activeEditorJobs.set(req.jobId, job);

  try {
    onProgress({
      jobId: req.jobId,
      kind: 'transcribe',
      progress: 5,
      stage: 'Extracting temporary 16 kHz mono WAV',
      status: 'running',
    });

    const wavRes = await spawnTracked({
      job,
      binaryPath: ffmpegPath,
      args: buildCaptionFfmpegArgs(safeIn, tempWav),
      onStdout: (text) => {
        const elapsed = parseOutTimeSeconds(text);
        if (elapsed !== null && probe.duration > 0) {
          const pct = Math.round(5 + Math.min(1, elapsed / probe.duration) * 15);
          onProgress({
            jobId: req.jobId,
            kind: 'transcribe',
            progress: pct,
            stage: 'Extracting temporary 16 kHz mono WAV',
            status: 'running',
          });
        }
      },
    });

    if (job.cancelled || wavRes.cancelled) {
      throw new Error('__CANCELLED__');
    }
    if (!wavRes.ok || !fs.existsSync(toWinLongPath(tempWav))) {
      const tail = wavRes.stderr.trim().split(/\r?\n/).pop() || `FFmpeg exited with code ${wavRes.exitCode}`;
      throw new Error(`Could not prepare audio: ${tail}`);
    }

    const langLabel = req.language === 'en' ? 'English' : 'Auto';
    onProgress({
      jobId: req.jobId,
      kind: 'transcribe',
      progress: 20,
      stage: `Transcribing (${langLabel}, ${threads} ${threads === 1 ? 'thread' : 'threads'})`,
      status: 'running',
    });

    const whisperArgs = buildWhisperArgs({
      modelPath: path.resolve(fromWinLongPath(whisper.modelPath)),
      wavPath: path.resolve(fromWinLongPath(tempWav)),
      outputPrefix: path.resolve(fromWinLongPath(tempPrefix)),
      language: req.language,
      threads,
    });

    let lastPct = 20;
    const onChunk = (text: string) => {
      const pct = parseWhisperProgressPercent(text);
      if (pct !== null) {
        const mapped = Math.min(98, Math.round(20 + (pct / 100) * 77));
        if (mapped !== lastPct) {
          lastPct = mapped;
          onProgress({
            jobId: req.jobId,
            kind: 'transcribe',
            progress: mapped,
            stage: `Transcribing (${langLabel}, ${pct}%)`,
            status: 'running',
          });
        }
      }
    };

    const wRes = await spawnTracked({
      job,
      binaryPath: whisper.cliPath,
      args: whisperArgs,
      cwd: whisper.cliDir ?? path.dirname(whisper.cliPath),
      onStdout: onChunk,
      onStderr: onChunk,
    });

    // Always delete temporary WAV right after whisper-cli completes
    unlinkFilesSafe([tempWav]);

    if (job.cancelled || wRes.cancelled) {
      throw new Error('__CANCELLED__');
    }
    if (!wRes.ok) {
      const tail = wRes.stderr.trim().split(/\r?\n/).filter(Boolean).pop() || `whisper-cli exited with code ${wRes.exitCode}`;
      throw new Error(`Transcription failed: ${tail}`);
    }

    if (!fs.existsSync(toWinLongPath(tempJson))) {
      throw new Error('Whisper finished without writing full JSON word timestamps.');
    }

    const rawJson = JSON.parse(fs.readFileSync(toWinLongPath(tempJson), 'utf8'));
    const cues = parseWhisperFullJson(rawJson);

    const cacheKey = computeTranscriptCacheKey(displayPath, req.language);
    saveCachedTranscript(cacheDir, {
      cacheKey,
      filePath: displayPath,
      fileName,
      language: req.language,
      cues,
      createdAt: Date.now(),
      durationSeconds: probe.duration > 0 ? probe.duration : undefined,
    });

    onProgress({
      jobId: req.jobId,
      kind: 'transcribe',
      progress: 100,
      stage: `Transcribed ${cues.length} ${cues.length === 1 ? 'line' : 'lines'}`,
      status: 'done',
    });

    return { ok: true, cues };
  } catch (err) {
    if (job.cancelled || (err instanceof Error && err.message === '__CANCELLED__')) {
      onProgress({
        jobId: req.jobId,
        kind: 'transcribe',
        progress: 0,
        stage: 'Cancelled',
        status: 'cancelled',
      });
      return { ok: false, cancelled: true, cues: [] };
    }
    const msg = err instanceof Error ? err.message : 'Transcription failed.';
    onProgress({
      jobId: req.jobId,
      kind: 'transcribe',
      progress: 0,
      stage: 'Transcription failed',
      status: 'failed',
      error: msg,
    });
    return { ok: false, cues: [], error: msg };
  } finally {
    unlinkFilesSafe(tempFiles);
    activeEditorJobs.delete(req.jobId);
  }
}

export async function exportCaptionedVideo(
  req: CaptionEditorExportRequest,
  tempDir: string,
  onProgress: (evt: CaptionEditorProgressEvent) => void,
): Promise<CaptionEditorExportResult> {
  const displayIn = fromWinLongPath(req.inputPath);
  const safeIn = toWinLongPath(displayIn);
  if (!fs.existsSync(safeIn)) {
    const err = 'Source video file not found on disk.';
    onProgress({
      jobId: req.jobId,
      kind: 'export',
      progress: 0,
      stage: 'File missing',
      status: 'failed',
      error: err,
    });
    return { ok: false, error: err };
  }

  const probe = await probeMedia(displayIn);
  if (!probe.readable || probe.width <= 0 || probe.height <= 0) {
    const err = probe.error || 'Could not inspect source video.';
    onProgress({
      jobId: req.jobId,
      kind: 'export',
      progress: 0,
      stage: 'Probe failed',
      status: 'failed',
      error: err,
    });
    return { ok: false, error: err };
  }

  const replaceTargetClean = req.replaceOutputPath?.trim()
    ? fromWinLongPath(req.replaceOutputPath.trim())
    : null;
  const outputDirClean = replaceTargetClean
    ? path.dirname(replaceTargetClean)
    : fromWinLongPath(req.outputDir);
  const safeOutputDir = toWinLongPath(outputDirClean);
  fs.mkdirSync(safeOutputDir, { recursive: true });
  fs.mkdirSync(toWinLongPath(tempDir), { recursive: true });

  const estimatedBytes = Math.max(8 * 1024 * 1024, Math.round(probe.sizeBytes * 1.15));
  const diskCheck = checkDiskSpace(outputDirClean, tempDir, estimatedBytes, false);
  if (!diskCheck.ok) {
    const err = diskCheck.reason || 'Insufficient free disk space to export captioned video.';
    onProgress({
      jobId: req.jobId,
      kind: 'export',
      progress: 0,
      stage: 'Low disk space',
      status: 'failed',
      error: err,
    });
    return { ok: false, error: err };
  }

  const rawStem =
    req.outputBaseName?.trim() ||
    path.basename(displayIn, path.extname(displayIn)) + '_captioned';
  const uniqueTarget = replaceTargetClean
    ? {
        finalPath: toWinLongPath(replaceTargetClean),
        fileName: path.basename(replaceTargetClean),
      }
    : resolveUniqueMp4Path(safeOutputDir, rawStem);

  const tag = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
  const tempAssPath = safeJoinPath(tempDir, `.clipper_burn_${tag}.ass`);
  const tempOutMp4 = safeJoinPath(
    safeOutputDir,
    `.${uniqueTarget.fileName}.${tag}.tmp.mp4`,
  );
  const tempFiles = [tempAssPath, tempOutMp4];

  const job: ActiveEditorJob = {
    jobId: req.jobId,
    proc: null,
    cancelled: false,
    tempFiles: [...tempFiles],
  };
  activeEditorJobs.set(req.jobId, job);

  try {
    const logoOverlay = req.logoOverlay;
    const rawLogoPath =
      logoOverlay?.enabled && logoOverlay.logoPath ? fromWinLongPath(logoOverlay.logoPath) : null;
    const hasLogo = Boolean(rawLogoPath && fs.existsSync(toWinLongPath(rawLogoPath)));
    const hasAssEvents = assHasDialogueEvents(req.assContent);

    if (hasAssEvents) {
      fs.writeFileSync(toWinLongPath(tempAssPath), req.assContent, 'utf8');
    }

    const { ffmpegPath } = resolveFfmpegBinaries();
    const caps = await detectEncoders();
    const fontsDir = resolveBundledFontsDir();
    const assFilter = hasAssEvents
      ? buildFfmpegAssFilter(fromWinLongPath(tempAssPath), fontsDir)
      : undefined;

    const runWithEncoder = async (encoder: typeof caps.preferred) => {
      const encoderArgs = buildEncoderArgs(encoder, 21, 'veryfast');
      const syncArgs = caps.supportsFpsMode ? ['-fps_mode', 'passthrough'] : ['-vsync', 'passthrough'];
      const audioArgs = probe.hasAudio
        ? probe.audioCodec === 'aac'
          ? ['-c:a', 'copy']
          : ['-c:a', 'aac', '-b:a', '192k']
        : ['-an'];

      let filterArgs: string[];
      let inputArgs: string[];

      if (hasLogo && rawLogoPath && logoOverlay) {
        const filterComplex = buildBrandingFilterComplex({
          logo: logoOverlay,
          videoWidth: probe.width,
          videoHeight: probe.height,
          assFilter,
        });
        inputArgs = ['-i', safeIn, '-i', toWinLongPath(rawLogoPath)];
        filterArgs = ['-filter_complex', filterComplex, '-map', '[vout]'];
        if (probe.hasAudio) {
          filterArgs.push('-map', '0:a?');
        }
      } else {
        inputArgs = ['-i', safeIn];
        filterArgs = assFilter ? ['-vf', assFilter] : [];
      }

      const args = [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        ...inputArgs,
        ...filterArgs,
        ...encoderArgs,
        '-pix_fmt',
        'yuv420p',
        ...syncArgs,
        ...audioArgs,
        '-movflags',
        '+faststart',
        '-progress',
        'pipe:1',
        '-nostats',
        tempOutMp4,
      ];

      let lastPct = 3;
      return spawnTracked({
        job,
        binaryPath: ffmpegPath,
        args,
        onStdout: (chunk) => {
          const sec = parseOutTimeSeconds(chunk);
          if (sec !== null && probe.duration > 0) {
            const pct = Math.max(4, Math.min(98, Math.round((sec / probe.duration) * 95) + 3));
            if (pct !== lastPct) {
              lastPct = pct;
              onProgress({
                jobId: req.jobId,
                kind: 'export',
                progress: pct,
                stage: `Burning captions (${encoder})`,
                status: 'running',
              });
            }
          }
        },
      });
    };

    let encoderUsed = caps.preferred;
    let retriedOnCpu = false;

    onProgress({
      jobId: req.jobId,
      kind: 'export',
      progress: 3,
      stage: `Burning captions (${encoderUsed})`,
      status: 'running',
    });

    let res = await runWithEncoder(encoderUsed);

    if (!res.ok && !job.cancelled && encoderUsed !== 'libx264') {
      unlinkFilesSafe([tempOutMp4]);
      encoderUsed = 'libx264';
      retriedOnCpu = true;
      onProgress({
        jobId: req.jobId,
        kind: 'export',
        progress: 3,
        stage: 'Retrying export on CPU (libx264)',
        status: 'running',
      });
      res = await runWithEncoder('libx264');
    }

    if (job.cancelled || res.cancelled) {
      throw new Error('__CANCELLED__');
    }
    if (!res.ok || !fs.existsSync(tempOutMp4)) {
      const tail = res.stderr.trim().split(/\r?\n/).filter(Boolean).pop() || `FFmpeg exited with code ${res.exitCode}`;
      throw new Error(`Caption export failed: ${tail}`);
    }

    // Atomic swap: replace only when caller explicitly asked via replaceOutputPath;
    // otherwise keep non-overwrite guarantee by picking a fresh unique name.
    const finalTarget = replaceTargetClean
      ? uniqueTarget
      : fs.existsSync(uniqueTarget.finalPath)
        ? resolveUniqueMp4Path(safeOutputDir, rawStem)
        : uniqueTarget;
    fs.renameSync(tempOutMp4, finalTarget.finalPath);

    let sizeBytes = 0;
    try {
      sizeBytes = fs.statSync(finalTarget.finalPath).size;
    } catch {
      // Ignore
    }

    onProgress({
      jobId: req.jobId,
      kind: 'export',
      progress: 100,
      stage: `Saved ${finalTarget.fileName}`,
      status: 'done',
    });

    return {
      ok: true,
      outputPath: fromWinLongPath(finalTarget.finalPath),
      fileName: finalTarget.fileName,
      sizeBytes,
      durationSeconds: probe.duration,
      width: probe.width,
      height: probe.height,
      encoderUsed,
      retriedOnCpu,
    };
  } catch (err) {
    if (job.cancelled || (err instanceof Error && err.message === '__CANCELLED__')) {
      onProgress({
        jobId: req.jobId,
        kind: 'export',
        progress: 0,
        stage: 'Cancelled',
        status: 'cancelled',
      });
      return { ok: false, cancelled: true };
    }
    const msg = err instanceof Error ? err.message : 'Caption export failed.';
    onProgress({
      jobId: req.jobId,
      kind: 'export',
      progress: 0,
      stage: 'Export failed',
      status: 'failed',
      error: msg,
    });
    return { ok: false, error: msg };
  } finally {
    unlinkFilesSafe(tempFiles);
    activeEditorJobs.delete(req.jobId);
  }
}

export function cancelCaptionEditorJob(jobId?: string): void {
  if (jobId) {
    const job = activeEditorJobs.get(jobId);
    if (!job) return;
    job.cancelled = true;
    killProcGracefully(job.proc);
    return;
  }
  for (const job of activeEditorJobs.values()) {
    job.cancelled = true;
    killProcGracefully(job.proc);
  }
}

export function killAllCaptionEditorWork(): void {
  for (const job of activeEditorJobs.values()) {
    job.cancelled = true;
    killProcImmediate(job.proc);
    unlinkFilesSafe(job.tempFiles);
  }
  activeEditorJobs.clear();
}
