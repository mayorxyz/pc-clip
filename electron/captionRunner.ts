import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveFfmpegBinaries } from './ffmpegResolver';
import { probeMedia } from './ffmpegRunner';
import {
  CaptionExtractRequest,
  CaptionExtractResult,
  CaptionItemResult,
  CaptionLanguage,
  CaptionProgressEvent,
} from './types';
import { resolveWhisperAssets } from './whisperResolver';
import {
  fromWinLongPath,
  safeJoinPath,
  sanitizeWindowsFileName,
  toWinLongPath,
} from './winPaths';

// 16 kHz, mono, 16-bit PCM WAV = 32,000 bytes/second (~1.92 MB/min, ~115 MB/hour).
const WAV_BYTES_PER_SECOND = 16000 * 1 * 2;
// Upper-bound estimate for .srt + .txt + full token-level .json combined.
const CAPTION_TEXT_BYTES_PER_SECOND = 600;
const TEMP_DISK_SAFETY_BYTES = 64 * 1024 * 1024;
const OUT_DISK_SAFETY_BYTES = 16 * 1024 * 1024;

interface ActiveCaptionBatch {
  jobId: string;
  proc: ChildProcess | null;
  cancelled: boolean;
  currentTempFiles: string[];
}

const activeCaptionBatches = new Map<string, ActiveCaptionBatch>();

/**
 * Limits whisper-cli thread count so Electron's UI and Windows remain responsive.
 * Leaves headroom for the OS and renderer process, capped at 8 threads.
 */
export function computeWhisperThreadCount(cpuCount = os.cpus().length || 4): number {
  const safeCount = Math.max(1, Math.floor(cpuCount));
  if (safeCount <= 2) return 1;
  if (safeCount <= 4) return safeCount - 1;
  return Math.min(8, safeCount - 2);
}

export function estimateCaptionDiskBytes(durationSeconds: number): {
  wavBytes: number;
  outputBytes: number;
  requiredTempBytes: number;
  requiredOutputBytes: number;
} {
  const safeDuration = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 60;
  const wavBytes = Math.ceil(safeDuration * WAV_BYTES_PER_SECOND);
  const outputBytes = Math.max(64 * 1024, Math.ceil(safeDuration * CAPTION_TEXT_BYTES_PER_SECOND));
  return {
    wavBytes,
    outputBytes,
    requiredTempBytes: wavBytes + TEMP_DISK_SAFETY_BYTES,
    requiredOutputBytes: outputBytes + OUT_DISK_SAFETY_BYTES,
  };
}

export function buildCaptionFfmpegArgs(inputPath: string, tempWavPath: string): string[] {
  return [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    inputPath,
    '-map',
    '0:a:0',
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-c:a',
    'pcm_s16le',
    '-progress',
    'pipe:1',
    '-nostats',
    tempWavPath,
  ];
}

export function buildWhisperArgs(params: {
  modelPath: string;
  wavPath: string;
  outputPrefix: string;
  language: CaptionLanguage;
  threads: number;
}): string[] {
  return [
    '-m',
    params.modelPath,
    '-f',
    params.wavPath,
    '-l',
    params.language === 'en' ? 'en' : 'auto',
    '-t',
    String(Math.max(1, Math.floor(params.threads))),
    '-osrt',
    '-otxt',
    '-ojf',
    '-of',
    params.outputPrefix,
    '-pp',
  ];
}

export function parseWhisperProgressPercent(chunk: string): number | null {
  const matches = [...chunk.matchAll(/progress\s*=\s*(\d{1,3})\s*%/gi)];
  if (matches.length === 0) return null;
  const last = parseInt(matches[matches.length - 1][1], 10);
  if (!Number.isFinite(last)) return null;
  return Math.max(0, Math.min(100, last));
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

/**
 * Picks a base name in outputDir where NONE of .srt, .txt, or .json exist yet,
 * so caption outputs always stay paired and never overwrite existing files.
 */
export function resolveUniqueCaptionOutputTriple(
  outputDir: string,
  baseName: string,
): { srtPath: string; txtPath: string; jsonPath: string; baseName: string } {
  const safeDir = toWinLongPath(outputDir);
  fs.mkdirSync(safeDir, { recursive: true });
  const safeBase = sanitizeWindowsFileName(baseName, 'captions');

  let candidateBase = safeBase;
  let counter = 1;
  while (
    fs.existsSync(safeJoinPath(safeDir, `${candidateBase}.srt`)) ||
    fs.existsSync(safeJoinPath(safeDir, `${candidateBase}.txt`)) ||
    fs.existsSync(safeJoinPath(safeDir, `${candidateBase}.json`))
  ) {
    candidateBase = `${safeBase}_${counter}`;
    counter += 1;
    if (counter > 9999) {
      candidateBase = `${safeBase}_${Date.now()}`;
      break;
    }
  }

  return {
    baseName: candidateBase,
    srtPath: safeJoinPath(safeDir, `${candidateBase}.srt`),
    txtPath: safeJoinPath(safeDir, `${candidateBase}.txt`),
    jsonPath: safeJoinPath(safeDir, `${candidateBase}.json`),
  };
}

function getFreeBytesSafe(targetDir: string): number {
  try {
    const safe = toWinLongPath(targetDir);
    const existing = fs.existsSync(safe) ? safe : path.dirname(safe);
    const statfs = fs.statfsSync(existing);
    return Number(statfs.bavail) * Number(statfs.bsize);
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

export function checkCaptionDiskSpace(
  outputDir: string,
  tempDir: string,
  durationSeconds: number,
): { ok: boolean; reason?: string; requiredTempBytes: number; requiredOutputBytes: number } {
  const est = estimateCaptionDiskBytes(durationSeconds);
  const freeTemp = getFreeBytesSafe(tempDir);
  const freeOut = getFreeBytesSafe(outputDir);

  if (freeTemp < est.requiredTempBytes) {
    const needMb = Math.ceil(est.requiredTempBytes / (1024 * 1024));
    const freeMb = Math.floor(freeTemp / (1024 * 1024));
    const label = fromWinLongPath(tempDir).slice(0, 3) || tempDir;
    return {
      ok: false,
      requiredTempBytes: est.requiredTempBytes,
      requiredOutputBytes: est.requiredOutputBytes,
      reason: `Not enough temporary disk space on ${label} for caption audio: need ~${needMb} MB, only ${freeMb} MB free.`,
    };
  }

  if (freeOut < est.requiredOutputBytes) {
    const needMb = Math.ceil(est.requiredOutputBytes / (1024 * 1024));
    const freeMb = Math.floor(freeOut / (1024 * 1024));
    const label = fromWinLongPath(outputDir).slice(0, 3) || outputDir;
    return {
      ok: false,
      requiredTempBytes: est.requiredTempBytes,
      requiredOutputBytes: est.requiredOutputBytes,
      reason: `Not enough free disk space on ${label} to save captions: need ~${needMb} MB, only ${freeMb} MB free.`,
    };
  }

  return {
    ok: true,
    requiredTempBytes: est.requiredTempBytes,
    requiredOutputBytes: est.requiredOutputBytes,
  };
}

function unlinkFilesSafe(paths: string[]): void {
  for (const filePath of paths) {
    try {
      const safe = toWinLongPath(filePath);
      if (fs.existsSync(safe)) {
        fs.unlinkSync(safe);
      }
    } catch {
      // Ignore cleanup errors for locked or already-removed files
    }
  }
}

function killProcessGracefully(proc: ChildProcess | null): void {
  if (!proc || proc.killed) return;
  try {
    proc.stdin?.write('q\n');
  } catch {
    // Ignore closed stdin
  }
  const sigtermTimer = setTimeout(() => {
    if (!proc.killed) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
  }, 250);
  sigtermTimer.unref?.();

  const sigkillTimer = setTimeout(() => {
    if (!proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }
  }, 1000);
  sigkillTimer.unref?.();
}

function killProcessImmediate(proc: ChildProcess | null): void {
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

function spawnTrackedProcess(params: {
  batch: ActiveCaptionBatch;
  binaryPath: string;
  args: string[];
  cwd?: string;
  onStdout?: (text: string) => void;
  onStderr?: (text: string) => void;
}): Promise<{ ok: boolean; cancelled: boolean; stderr: string; exitCode: number | null }> {
  const { batch, binaryPath, args, cwd, onStdout, onStderr } = params;

  return new Promise((resolve) => {
    let proc: ChildProcess;
    try {
      proc = spawn(binaryPath, args, {
        cwd,
        windowsHide: true,
      });
    } catch (err) {
      resolve({
        ok: false,
        cancelled: batch.cancelled,
        stderr: err instanceof Error ? err.message : String(err),
        exitCode: -1,
      });
      return;
    }

    batch.proc = proc;
    let stderr = '';

    proc.stdout?.on('data', (chunk: Buffer) => {
      onStdout?.(chunk.toString('utf8'));
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (stderr.length > 32_000) {
        stderr = stderr.slice(-32_000);
      }
      onStderr?.(text);
    });

    proc.on('close', (code) => {
      if (batch.proc === proc) {
        batch.proc = null;
      }
      resolve({
        ok: !batch.cancelled && code === 0,
        cancelled: batch.cancelled,
        stderr,
        exitCode: code,
      });
    });

    proc.on('error', (err) => {
      if (batch.proc === proc) {
        batch.proc = null;
      }
      resolve({
        ok: false,
        cancelled: batch.cancelled,
        stderr: `${stderr}\n${err.message}`.trim(),
        exitCode: -1,
      });
    });
  });
}

function stripExtension(fileName: string): string {
  const ext = path.extname(fileName);
  return ext ? fileName.slice(0, -ext.length) : fileName;
}

export interface ExtractCaptionsOptions {
  /** Optional command wrapper used by cross-platform tests to run a mock CLI. */
  resolveWhisperCommand?: (cliPath: string, args: string[]) => { command: string; args: string[] };
}

export async function extractCaptionsBatch(
  req: CaptionExtractRequest,
  tempDir: string,
  onProgress: (evt: CaptionProgressEvent) => void,
  options?: ExtractCaptionsOptions,
): Promise<CaptionExtractResult> {
  const whisper = resolveWhisperAssets();
  const { ffmpegPath } = resolveFfmpegBinaries();
  const outputDirClean = fromWinLongPath(req.outputDir);
  const safeOutputDir = toWinLongPath(outputDirClean);
  const tempDirClean = fromWinLongPath(tempDir);
  const safeTempDir = toWinLongPath(tempDirClean);
  fs.mkdirSync(safeOutputDir, { recursive: true });
  fs.mkdirSync(safeTempDir, { recursive: true });

  const total = req.inputPaths.length;
  const results: CaptionItemResult[] = [];

  if (!whisper.cliPath || !whisper.modelPath) {
    const errMsg =
      whisper.missingReason ||
      'Bundled whisper.cpp caption engine or model is missing.';
    for (let i = 0; i < total; i++) {
      const displayPath = fromWinLongPath(req.inputPaths[i]);
      const fileName = path.basename(displayPath);
      onProgress({
        jobId: req.jobId,
        filePath: displayPath,
        fileName,
        index: i,
        total,
        status: 'failed',
        progress: 0,
        stage: 'Caption engine unavailable',
        error: errMsg,
      });
      results.push({
        filePath: displayPath,
        fileName,
        status: 'failed',
        outputPaths: [],
        error: errMsg,
      });
    }
    return {
      jobId: req.jobId,
      cancelled: false,
      items: results,
    };
  }

  const threads = computeWhisperThreadCount();
  const langLabel = req.language === 'en' ? 'English' : 'Auto';

  const batch: ActiveCaptionBatch = {
    jobId: req.jobId,
    proc: null,
    cancelled: false,
    currentTempFiles: [],
  };
  activeCaptionBatches.set(req.jobId, batch);

  try {
    for (let i = 0; i < total; i++) {
      const displayPath = fromWinLongPath(req.inputPaths[i]);
      const fileName = path.basename(displayPath);

      if (batch.cancelled) {
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'cancelled',
          progress: 0,
          stage: 'Cancelled',
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'cancelled',
          outputPaths: [],
        });
        continue;
      }

      batch.currentTempFiles = [];

      onProgress({
        jobId: req.jobId,
        filePath: displayPath,
        fileName,
        index: i,
        total,
        status: 'running',
        progress: 2,
        stage: 'Inspecting audio stream',
      });

      const safeIn = toWinLongPath(displayPath);
      if (!fs.existsSync(safeIn)) {
        const msg = 'Source file not found on disk.';
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'failed',
          progress: 0,
          stage: 'File missing',
          error: msg,
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'failed',
          outputPaths: [],
          error: msg,
        });
        continue;
      }

      const probe = await probeMedia(displayPath);

      if (batch.cancelled) {
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'cancelled',
          progress: 0,
          stage: 'Cancelled',
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'cancelled',
          outputPaths: [],
        });
        continue;
      }

      if (!probe.hasAudio) {
        const isUnreadableError =
          Boolean(probe.error) &&
          probe.error !== 'No video stream found inside container.' &&
          probe.error !== 'Container duration or dimensions are invalid.';

        if (isUnreadableError) {
          onProgress({
            jobId: req.jobId,
            filePath: displayPath,
            fileName,
            index: i,
            total,
            status: 'failed',
            progress: 0,
            stage: 'Could not read file',
            error: probe.error,
          });
          results.push({
            filePath: displayPath,
            fileName,
            status: 'failed',
            outputPaths: [],
            error: probe.error,
          });
        } else {
          const reason = 'No audio track found in this file.';
          onProgress({
            jobId: req.jobId,
            filePath: displayPath,
            fileName,
            index: i,
            total,
            status: 'skipped',
            progress: 0,
            stage: 'Skipped — no audio track',
            reason,
          });
          results.push({
            filePath: displayPath,
            fileName,
            status: 'skipped',
            outputPaths: [],
            reason,
          });
        }
        continue;
      }

      const diskCheck = checkCaptionDiskSpace(outputDirClean, tempDirClean, probe.duration);
      if (!diskCheck.ok) {
        const msg = diskCheck.reason || 'Insufficient free disk space for caption extraction.';
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'failed',
          progress: 0,
          stage: 'Insufficient disk space',
          error: msg,
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'failed',
          outputPaths: [],
          error: msg,
        });
        continue;
      }

      const rawStem = stripExtension(fileName);
      const uniqueTag = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
      const tempWavPath = safeJoinPath(safeTempDir, `.clipper_cap_${uniqueTag}.wav`);
      const tempOutPrefix = path.join(
        outputDirClean,
        `.clipper_cap_${uniqueTag}.tmp`,
      );
      const tempSrtPath = `${tempOutPrefix}.srt`;
      const tempTxtPath = `${tempOutPrefix}.txt`;
      const tempJsonPath = `${tempOutPrefix}.json`;

      const fileTempPaths = [tempWavPath, tempSrtPath, tempTxtPath, tempJsonPath];
      batch.currentTempFiles = [...fileTempPaths];

      let lastPctSent = 2;
      let lastSendTime = 0;
      const emitThrottled = (pct: number, stage: string) => {
        if (batch.cancelled) return;
        const clamped = Math.max(2, Math.min(99, Math.round(pct)));
        const now = Date.now();
        if (clamped !== lastPctSent && now - lastSendTime >= 150) {
          lastPctSent = clamped;
          lastSendTime = now;
          onProgress({
            jobId: req.jobId,
            filePath: displayPath,
            fileName,
            index: i,
            total,
            status: 'running',
            progress: clamped,
            stage,
            durationSeconds: probe.duration > 0 ? probe.duration : undefined,
          });
        }
      };

      try {
        // Step 1: FFmpeg creates a temporary 16 kHz mono WAV
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'running',
          progress: 4,
          stage: 'Preparing 16 kHz audio for Whisper',
          durationSeconds: probe.duration > 0 ? probe.duration : undefined,
        });

        const wavRes = await spawnTrackedProcess({
          batch,
          binaryPath: ffmpegPath,
          args: buildCaptionFfmpegArgs(safeIn, tempWavPath),
          onStdout: (text) => {
            const elapsed = parseOutTimeSeconds(text);
            if (elapsed !== null && probe.duration > 0) {
              const frac = Math.min(1, elapsed / probe.duration);
              emitThrottled(4 + frac * 11, 'Preparing 16 kHz audio for Whisper');
            }
          },
        });

        if (batch.cancelled || wavRes.cancelled) {
          throw new Error('__CANCELLED__');
        }
        if (!wavRes.ok || !fs.existsSync(toWinLongPath(tempWavPath))) {
          const tail =
            wavRes.stderr.trim().split(/\r?\n/).pop() ||
            `FFmpeg exited with code ${wavRes.exitCode}`;
          throw new Error(`Could not prepare audio for captions: ${tail}`);
        }

        // Step 2: Run bundled whisper-cli outputting .srt, .txt, and full .json (-ojf)
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'running',
          progress: 15,
          stage: `Transcribing captions (${langLabel}, ${threads} ${threads === 1 ? 'thread' : 'threads'})`,
          durationSeconds: probe.duration > 0 ? probe.duration : undefined,
        });
        lastPctSent = 15;
        lastSendTime = Date.now();

        // Pass clean standard paths to whisper-cli so C/C++ fopen and DLL loading behave reliably on Windows.
        const whisperArgs = buildWhisperArgs({
          modelPath: path.resolve(fromWinLongPath(whisper.modelPath)),
          wavPath: path.resolve(fromWinLongPath(tempWavPath)),
          outputPrefix: path.resolve(fromWinLongPath(tempOutPrefix)),
          language: req.language,
          threads,
        });

        const onWhisperChunk = (chunk: string) => {
          const pct = parseWhisperProgressPercent(chunk);
          if (pct !== null) {
            emitThrottled(
              15 + (pct / 100) * 82,
              `Transcribing captions (${langLabel}, ${pct}%)`,
            );
          }
        };

        const whisperInvocation = options?.resolveWhisperCommand
          ? options.resolveWhisperCommand(whisper.cliPath, whisperArgs)
          : { command: whisper.cliPath, args: whisperArgs };

        const whisperRes = await spawnTrackedProcess({
          batch,
          binaryPath: whisperInvocation.command,
          args: whisperInvocation.args,
          cwd: whisper.cliDir ?? path.dirname(whisper.cliPath),
          onStdout: onWhisperChunk,
          onStderr: onWhisperChunk,
        });

        // Immediately remove temp WAV as soon as whisper-cli exits.
        unlinkFilesSafe([tempWavPath]);
        batch.currentTempFiles = batch.currentTempFiles.filter((p) => p !== tempWavPath);

        if (batch.cancelled || whisperRes.cancelled) {
          throw new Error('__CANCELLED__');
        }
        if (!whisperRes.ok) {
          const tail =
            whisperRes.stderr.trim().split(/\r?\n/).filter(Boolean).pop() ||
            `whisper-cli exited with code ${whisperRes.exitCode}`;
          throw new Error(`Caption transcription failed: ${tail}`);
        }

        const safeTmpSrt = toWinLongPath(tempSrtPath);
        const safeTmpTxt = toWinLongPath(tempTxtPath);
        const safeTmpJson = toWinLongPath(tempJsonPath);
        if (!fs.existsSync(safeTmpSrt) || !fs.existsSync(safeTmpTxt)) {
          throw new Error('Whisper finished without creating the expected .srt and .txt files.');
        }

        // Resolve non-overlapping final triple right before moving into place (never overwrite).
        const dest = resolveUniqueCaptionOutputTriple(safeOutputDir, rawStem);
        fs.renameSync(safeTmpSrt, dest.srtPath);
        fs.renameSync(safeTmpTxt, dest.txtPath);

        const createdPaths: string[] = [
          fromWinLongPath(dest.srtPath),
          fromWinLongPath(dest.txtPath),
        ];
        let finalJsonPath: string | undefined;
        if (fs.existsSync(safeTmpJson)) {
          fs.renameSync(safeTmpJson, dest.jsonPath);
          finalJsonPath = fromWinLongPath(dest.jsonPath);
          createdPaths.push(finalJsonPath);
        }

        let totalBytes = 0;
        for (const outP of createdPaths) {
          try {
            totalBytes += fs.statSync(toWinLongPath(outP)).size;
          } catch {
            // Ignore stat error
          }
        }

        batch.currentTempFiles = [];

        const finalSrt = fromWinLongPath(dest.srtPath);
        const finalTxt = fromWinLongPath(dest.txtPath);

        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'done',
          progress: 100,
          stage: `Saved ${path.basename(finalSrt)} & ${path.basename(finalTxt)}`,
          outputPaths: createdPaths,
          srtPath: finalSrt,
          txtPath: finalTxt,
          jsonPath: finalJsonPath,
          durationSeconds: probe.duration > 0 ? probe.duration : undefined,
          sizeBytes: totalBytes,
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'done',
          outputPaths: createdPaths,
          srtPath: finalSrt,
          txtPath: finalTxt,
          jsonPath: finalJsonPath,
          durationSeconds: probe.duration > 0 ? probe.duration : undefined,
          sizeBytes: totalBytes,
        });
      } catch (err) {
        unlinkFilesSafe(fileTempPaths);
        batch.currentTempFiles = [];

        if (batch.cancelled || (err instanceof Error && err.message === '__CANCELLED__')) {
          onProgress({
            jobId: req.jobId,
            filePath: displayPath,
            fileName,
            index: i,
            total,
            status: 'cancelled',
            progress: 0,
            stage: 'Cancelled — temporary files deleted',
          });
          results.push({
            filePath: displayPath,
            fileName,
            status: 'cancelled',
            outputPaths: [],
          });
        } else {
          const msg = err instanceof Error ? err.message : 'Caption extraction failed.';
          onProgress({
            jobId: req.jobId,
            filePath: displayPath,
            fileName,
            index: i,
            total,
            status: 'failed',
            progress: 0,
            stage: 'Caption extraction failed',
            error: msg,
          });
          results.push({
            filePath: displayPath,
            fileName,
            status: 'failed',
            outputPaths: [],
            error: msg,
          });
        }
      } finally {
        // Always ensure temp WAV and any un-renamed temp artifacts are removed after process exit.
        unlinkFilesSafe(fileTempPaths);
        batch.currentTempFiles = [];
      }
    }
  } finally {
    unlinkFilesSafe(batch.currentTempFiles);
    activeCaptionBatches.delete(req.jobId);
  }

  return {
    jobId: req.jobId,
    cancelled: batch.cancelled,
    items: results,
  };
}

export function cancelCaptionExtraction(jobId?: string): void {
  if (jobId) {
    const batch = activeCaptionBatches.get(jobId);
    if (!batch) return;
    batch.cancelled = true;
    killProcessGracefully(batch.proc);
    unlinkFilesSafe(batch.currentTempFiles);
    batch.currentTempFiles = [];
    return;
  }

  for (const batch of activeCaptionBatches.values()) {
    batch.cancelled = true;
    killProcessGracefully(batch.proc);
    unlinkFilesSafe(batch.currentTempFiles);
    batch.currentTempFiles = [];
  }
}

export function killAllCaptionWork(): void {
  for (const batch of activeCaptionBatches.values()) {
    batch.cancelled = true;
    killProcessImmediate(batch.proc);
    unlinkFilesSafe(batch.currentTempFiles);
    batch.currentTempFiles = [];
  }
  activeCaptionBatches.clear();
}
