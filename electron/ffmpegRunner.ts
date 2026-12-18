import { ChildProcess, execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildVideoFilterGraph } from '../src/engine/filterGraph';
import { CropAlign, resolveFitMode } from '../src/engine/fitMode';
import { resolveFfmpegBinaries } from './ffmpegResolver';
import { buildEncoderArgs, detectEncoders } from './gpuDetector';
import { AppDataPaths, writeJobFailureLog } from './storageStore';
import {
  DesktopCutJobPayload,
  DesktopJobProgress,
  DesktopJobResult,
  DesktopProbeResult,
  DiskSpaceCheckResult,
  ProxyProgressEvent,
  VerifiedEncoderName,
} from './types';
import {
  fromWinLongPath,
  pathToMediaUrl,
  safeJoinPath,
  sanitizeWindowsFileName,
  toWinLongPath,
} from './winPaths';

const execFileAsync = promisify(execFile);

const MAX_PROXY_CACHE_BYTES = 1.5 * 1024 * 1024 * 1024; // 1.5 GB max proxy cache
const TARGET_EVICT_BYTES = 1.15 * 1024 * 1024 * 1024;

const activeJobProcesses = new Map<
  string,
  { proc: ChildProcess | null; cancelled: boolean; tempFiles: string[] }
>();

const activeProxyProcesses = new Map<
  string,
  { proc: ChildProcess | null; cancelled: boolean; tempFiles: string[] }
>();

function parseFractionFps(raw?: string): number {
  if (!raw || raw === '0/0') return 30;
  if (raw.includes('/')) {
    const [numStr, denStr] = raw.split('/');
    const num = parseFloat(numStr);
    const den = parseFloat(denStr);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      const fps = num / den;
      if (fps > 0 && fps < 240) return Number(fps.toFixed(3));
    }
    return 30;
  }
  const n = parseFloat(raw);
  return Number.isFinite(n) && n > 0 && n < 240 ? Number(n.toFixed(3)) : 30;
}

function normalizeRotation(rawDeg: unknown): 0 | 90 | 180 | 270 {
  const n = typeof rawDeg === 'number' ? rawDeg : parseFloat(String(rawDeg ?? 0));
  if (!Number.isFinite(n)) return 0;
  const mod = ((Math.round(n / 90) * 90) % 360 + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

function extractRotation(videoStream: Record<string, unknown>): 0 | 90 | 180 | 270 {
  const tags = videoStream.tags as Record<string, unknown> | undefined;
  if (tags && tags.rotate !== undefined) {
    return normalizeRotation(tags.rotate);
  }
  const sideData = videoStream.side_data_list as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(sideData)) {
    for (const item of sideData) {
      if (item.rotation !== undefined) {
        return normalizeRotation(item.rotation);
      }
    }
  }
  return 0;
}

function isChromiumPlayable(
  fileName: string,
  codec: string | undefined,
  pixFmt: string | undefined,
  isHdr: boolean,
  audioCodec: string | undefined,
): boolean {
  const ext = path.extname(fileName).toLowerCase();
  if (!['.mp4', '.m4v', '.mov', '.webm'].includes(ext)) {
    return false;
  }
  if (isHdr) return false;
  if (pixFmt && /(10|12|16)/.test(pixFmt)) return false;

  const v = (codec || '').toLowerCase();
  const vOk = ['h264', 'vp8', 'vp9', 'av1'].includes(v);
  if (!vOk) return false;

  if (!audioCodec) return true;
  const a = audioCodec.toLowerCase();
  return ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(a);
}

export async function probeMedia(inputPath: string): Promise<DesktopProbeResult> {
  const safePath = toWinLongPath(inputPath);
  const displayPath = fromWinLongPath(inputPath);
  const fileName = path.basename(displayPath);

  let stat: fs.Stats;
  try {
    stat = fs.statSync(safePath);
  } catch (err) {
    return {
      fileName,
      filePath: displayPath,
      sizeBytes: 0,
      lastModified: Date.now(),
      mimeType: 'video/mp4',
      duration: 0,
      width: 0,
      height: 0,
      codedWidth: 0,
      codedHeight: 0,
      fps: 30,
      isVfr: false,
      hasAudio: false,
      rotation: 0,
      isHdr: false,
      browserPlayable: false,
      readable: false,
      error: err instanceof Error ? err.message : 'File not found on disk',
    };
  }

  if (stat.size === 0) {
    return {
      fileName,
      filePath: displayPath,
      sizeBytes: 0,
      lastModified: stat.mtimeMs,
      mimeType: 'video/mp4',
      duration: 0,
      width: 0,
      height: 0,
      codedWidth: 0,
      codedHeight: 0,
      fps: 30,
      isVfr: false,
      hasAudio: false,
      rotation: 0,
      isHdr: false,
      browserPlayable: false,
      readable: false,
      error: 'File is 0 bytes on disk.',
    };
  }

  const { ffprobePath } = resolveFfmpegBinaries();
  try {
    const { stdout } = await execFileAsync(
      ffprobePath,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', safePath],
      { timeout: 15000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
    );

    const parsed = JSON.parse(stdout || '{}') as {
      format?: Record<string, unknown>;
      streams?: Array<Record<string, unknown>>;
    };
    const streams = parsed.streams || [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');

    if (!videoStream) {
      return {
        fileName,
        filePath: displayPath,
        sizeBytes: stat.size,
        lastModified: stat.mtimeMs,
        mimeType: 'video/mp4',
        duration: 0,
        width: 0,
        height: 0,
        codedWidth: 0,
        codedHeight: 0,
        fps: 30,
        isVfr: false,
        hasAudio: Boolean(audioStream),
        rotation: 0,
        isHdr: false,
        browserPlayable: false,
        readable: false,
        error: 'No video stream found inside container.',
      };
    }

    const codedWidth = Number(videoStream.width) || 0;
    const codedHeight = Number(videoStream.height) || 0;
    const rotation = extractRotation(videoStream);
    const rotated = rotation === 90 || rotation === 270;
    const width = rotated ? codedHeight : codedWidth;
    const height = rotated ? codedWidth : codedHeight;

    const avgFps = parseFractionFps(String(videoStream.avg_frame_rate || ''));
    const rFps = parseFractionFps(String(videoStream.r_frame_rate || ''));
    const isVfr =
      rFps > 0 &&
      avgFps > 0 &&
      (Math.abs(rFps - avgFps) / Math.max(rFps, avgFps) > 0.04 || rFps > 120);

    const formatDuration = parseFloat(String(parsed.format?.duration ?? '0'));
    const streamDuration = parseFloat(String(videoStream.duration ?? '0'));
    const duration =
      Number.isFinite(formatDuration) && formatDuration > 0
        ? formatDuration
        : Number.isFinite(streamDuration) && streamDuration > 0
          ? streamDuration
          : 0;

    const codec = videoStream.codec_name ? String(videoStream.codec_name) : undefined;
    const pixelFormat = videoStream.pix_fmt ? String(videoStream.pix_fmt) : undefined;
    const colorTransfer = videoStream.color_transfer
      ? String(videoStream.color_transfer).toLowerCase()
      : undefined;
    const colorPrimaries = videoStream.color_primaries
      ? String(videoStream.color_primaries).toLowerCase()
      : undefined;
    const colorSpace = videoStream.color_space
      ? String(videoStream.color_space).toLowerCase()
      : undefined;

    const isHdr =
      colorTransfer === 'smpte2084' ||
      colorTransfer === 'arib-std-b67' ||
      colorPrimaries === 'bt2020';

    const audioCodec = audioStream?.codec_name ? String(audioStream.codec_name) : undefined;
    const audioSampleRate = audioStream?.sample_rate
      ? parseInt(String(audioStream.sample_rate), 10)
      : undefined;
    const audioChannels = audioStream?.channels ? Number(audioStream.channels) : undefined;

    const ext = path.extname(fileName).toLowerCase();
    const mimeType = ext === '.webm' ? 'video/webm' : ext === '.mov' ? 'video/quicktime' : 'video/mp4';

    const browserPlayable = isChromiumPlayable(fileName, codec, pixelFormat, isHdr, audioCodec);

    return {
      fileName,
      filePath: displayPath,
      sizeBytes: stat.size,
      lastModified: stat.mtimeMs,
      mimeType,
      duration,
      width,
      height,
      codedWidth,
      codedHeight,
      fps: avgFps,
      isVfr,
      hasAudio: Boolean(audioStream),
      codec,
      pixelFormat,
      rotation,
      colorTransfer,
      colorPrimaries,
      colorSpace,
      isHdr,
      audioCodec,
      audioSampleRate,
      audioChannels,
      browserPlayable,
      readable: duration > 0 && width > 0 && height > 0,
      error: duration <= 0 || width <= 0 ? 'Container duration or dimensions are invalid.' : undefined,
    };
  } catch (err) {
    return {
      fileName,
      filePath: displayPath,
      sizeBytes: stat.size,
      lastModified: stat.mtimeMs,
      mimeType: 'video/mp4',
      duration: 0,
      width: 0,
      height: 0,
      codedWidth: 0,
      codedHeight: 0,
      fps: 30,
      isVfr: false,
      hasAudio: false,
      rotation: 0,
      isHdr: false,
      browserPlayable: false,
      readable: false,
      error: err instanceof Error ? err.message : 'FFprobe failed to read file.',
    };
  }
}

export async function generateDiskThumbnail(
  inputPath: string,
  thumbnailsDir: string,
  durationHint = 0,
  isHdr = false,
): Promise<string | undefined> {
  const { ffmpegPath } = resolveFfmpegBinaries();
  const encoderCaps = await detectEncoders();
  const safeIn = toWinLongPath(inputPath);
  const hash = crypto.createHash('sha1').update(`${inputPath}:${durationHint}`).digest('hex').slice(0, 16);
  const outJpg = safeJoinPath(thumbnailsDir, `${hash}.jpg`);

  if (fs.existsSync(outJpg)) {
    try {
      const buf = fs.readFileSync(outJpg);
      if (buf.length > 0) {
        return `data:image/jpeg;base64,${buf.toString('base64')}`;
      }
    } catch {
      // rebuild below
    }
  }

  const seekSec = durationHint > 2 ? Math.min(5, Number((durationHint * 0.15).toFixed(2))) : 0;
  const vfParts: string[] = [];
  if (isHdr) {
    vfParts.push(buildHdrToneMapFilter(encoderCaps.supportsZscaleTonemap));
  }
  vfParts.push('scale=480:-2');

  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
  if (seekSec > 0) args.push('-ss', String(seekSec));
  args.push('-i', safeIn, '-frames:v', '1', '-vf', vfParts.join(','), '-q:v', '4', outJpg);

  try {
    await execFileAsync(ffmpegPath, args, { timeout: 15000, windowsHide: true });
    if (fs.existsSync(outJpg)) {
      const buf = fs.readFileSync(outJpg);
      if (buf.length > 0) {
        return `data:image/jpeg;base64,${buf.toString('base64')}`;
      }
    }
  } catch {
    // Retry at 0s if seek failed on edge streams
    try {
      await execFileAsync(
        ffmpegPath,
        ['-y', '-hide_banner', '-loglevel', 'error', '-i', safeIn, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '5', outJpg],
        { timeout: 15000, windowsHide: true },
      );
      if (fs.existsSync(outJpg)) {
        const buf = fs.readFileSync(outJpg);
        if (buf.length > 0) {
          return `data:image/jpeg;base64,${buf.toString('base64')}`;
        }
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function enforceProxyCacheLimit(proxyDir: string): void {
  try {
    const entries = fs
      .readdirSync(toWinLongPath(proxyDir), { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.mp4'))
      .map((e) => {
        const p = safeJoinPath(proxyDir, e.name);
        const st = fs.statSync(p);
        return { path: p, size: st.size, atimeMs: st.atimeMs || st.mtimeMs };
      });

    let total = entries.reduce((sum, e) => sum + e.size, 0);
    if (total <= MAX_PROXY_CACHE_BYTES) return;

    entries.sort((a, b) => a.atimeMs - b.atimeMs);
    for (const item of entries) {
      if (total <= TARGET_EVICT_BYTES) break;
      try {
        fs.unlinkSync(item.path);
        total -= item.size;
      } catch {
        // ignore locked
      }
    }
  } catch {
    // ignore
  }
}

export function clearDirectoryFiles(dirPath: string): void {
  try {
    const safeDir = toWinLongPath(dirPath);
    if (!fs.existsSync(safeDir)) return;
    for (const entry of fs.readdirSync(safeDir)) {
      try {
        fs.rmSync(safeJoinPath(safeDir, entry), { recursive: true, force: true });
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

function killChildProcessSafely(proc: ChildProcess | null): void {
  if (!proc || proc.killed) return;
  try {
    proc.stdin?.write('q\n');
  } catch {
    // ignore
  }
  setTimeout(() => {
    if (!proc.killed) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  }, 450);
  setTimeout(() => {
    if (!proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  }, 1500);
}

export async function ensurePreviewProxy(
  sourcePath: string,
  proxyDir: string,
  durationHint: number,
  isHdr: boolean,
  onProgress: (evt: ProxyProgressEvent) => void,
): Promise<string | null> {
  const cleanSource = fromWinLongPath(sourcePath);
  const safeIn = toWinLongPath(sourcePath);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(safeIn);
  } catch {
    onProgress({
      sourcePath: cleanSource,
      progress: 0,
      status: 'error',
      error: 'Source file not found on disk.',
    });
    return null;
  }

  const key = crypto
    .createHash('sha1')
    .update(`${cleanSource}|${stat.size}|${stat.mtimeMs}`)
    .digest('hex')
    .slice(0, 20);
  const finalProxy = safeJoinPath(proxyDir, `proxy_${key}.mp4`);

  if (fs.existsSync(finalProxy)) {
    try {
      const st = fs.statSync(finalProxy);
      if (st.size > 0) {
        const mediaUrl = pathToMediaUrl(finalProxy);
        onProgress({
          sourcePath: cleanSource,
          progress: 100,
          status: 'ready',
          proxyPath: fromWinLongPath(finalProxy),
          mediaUrl,
        });
        return mediaUrl;
      }
    } catch {
      // rebuild
    }
  }

  enforceProxyCacheLimit(proxyDir);

  const tmpProxy = safeJoinPath(proxyDir, `.proxy_${key}_${process.pid}.tmp.mp4`);
  const { ffmpegPath } = resolveFfmpegBinaries();
  const encoderCaps = await detectEncoders();

  const isUltraLong = durationHint > 7200; // > 2 hours
  const vfParts: string[] = [];
  if (isHdr) {
    vfParts.push(buildHdrToneMapFilter(encoderCaps.supportsZscaleTonemap));
  }
  vfParts.push(isUltraLong ? 'scale=-2:240,fps=15' : 'scale=-2:360,fps=24');
  vfParts.push('format=yuv420p');

  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    safeIn,
    '-vf',
    vfParts.join(','),
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    isUltraLong ? '33' : '30',
    '-maxrate',
    isUltraLong ? '240k' : '450k',
    '-bufsize',
    isUltraLong ? '480k' : '900k',
    '-c:a',
    'aac',
    '-b:a',
    '64k',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    '-fs',
    '900M',
    '-progress',
    'pipe:1',
    '-nostats',
    tmpProxy,
  ];

  const entry = {
    proc: null as ChildProcess | null,
    cancelled: false,
    tempFiles: [tmpProxy],
  };
  activeProxyProcesses.set(cleanSource, entry);
  onProgress({ sourcePath: cleanSource, progress: 2, status: 'building' });

  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    entry.proc = proc;

    let stderrBuf = '';
    const totalUs = Math.max(1, durationHint) * 1_000_000;

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const m = text.match(/out_time_us=(\d+)/);
      if (m) {
        const outUs = parseInt(m[1], 10);
        const pct = Math.max(3, Math.min(97, Math.round((outUs / totalUs) * 100)));
        onProgress({ sourcePath: cleanSource, progress: pct, status: 'building' });
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });

    proc.on('close', (code) => {
      activeProxyProcesses.delete(cleanSource);
      if (entry.cancelled) {
        try {
          if (fs.existsSync(tmpProxy)) fs.unlinkSync(tmpProxy);
        } catch {
          // ignore
        }
        onProgress({ sourcePath: cleanSource, progress: 0, status: 'cancelled' });
        resolve(null);
        return;
      }

      if (code === 0 && fs.existsSync(tmpProxy)) {
        try {
          fs.renameSync(tmpProxy, finalProxy);
          const mediaUrl = pathToMediaUrl(finalProxy);
          onProgress({
            sourcePath: cleanSource,
            progress: 100,
            status: 'ready',
            proxyPath: fromWinLongPath(finalProxy),
            mediaUrl,
          });
          resolve(mediaUrl);
          return;
        } catch (err) {
          stderrBuf += err instanceof Error ? err.message : String(err);
        }
      }

      try {
        if (fs.existsSync(tmpProxy)) fs.unlinkSync(tmpProxy);
      } catch {
        // ignore
      }
      onProgress({
        sourcePath: cleanSource,
        progress: 0,
        status: 'error',
        error: stderrBuf.trim().split(/\r?\n/).pop() || 'Proxy build failed',
      });
      resolve(null);
    });
  });
}

export function cancelPreviewProxy(sourcePath: string): void {
  const cleanSource = fromWinLongPath(sourcePath);
  const entry = activeProxyProcesses.get(cleanSource);
  if (!entry) return;
  entry.cancelled = true;
  killChildProcessSafely(entry.proc);
}

export function checkDiskSpace(
  outputDir: string,
  tempDir: string,
  estimatedOutputBytes: number,
  includeMergeTemp: boolean,
): DiskSpaceCheckResult {
  const safeOutput = toWinLongPath(outputDir);
  const safeTemp = toWinLongPath(tempDir);

  const multiplier = includeMergeTemp ? 2.5 : 1.5;
  const safetyBuffer = includeMergeTemp ? 256 * 1024 * 1024 : 128 * 1024 * 1024;
  const requiredBytes = Math.max(64 * 1024 * 1024, Math.round(estimatedOutputBytes * multiplier + safetyBuffer));

  const inspectDir = (dir: string): number => {
    try {
      const target = fs.existsSync(dir) ? dir : path.dirname(dir);
      const statfs = fs.statfsSync(target);
      return Number(statfs.bavail) * Number(statfs.bsize);
    } catch {
      return Number.MAX_SAFE_INTEGER;
    }
  };

  const freeOut = inspectDir(safeOutput);
  const freeTmp = inspectDir(safeTemp);
  const freeBytes = Math.min(freeOut, freeTmp);
  const driveLabel = fromWinLongPath(outputDir).slice(0, 3) || outputDir;

  if (freeBytes < requiredBytes) {
    const needMb = Math.ceil(requiredBytes / (1024 * 1024));
    const freeMb = Math.floor(freeBytes / (1024 * 1024));
    return {
      ok: false,
      freeBytes,
      requiredBytes,
      driveLabel,
      reason: `Insufficient free disk space on ${driveLabel}: need ~${needMb} MB (including temporary${includeMergeTemp ? ' merge' : ''} files), only ${freeMb} MB free.`,
    };
  }

  return {
    ok: true,
    freeBytes,
    requiredBytes,
    driveLabel,
  };
}

export function resolveUniqueDiskOutputPath(
  outputDir: string,
  rawOutputName: string,
): { finalPath: string; fileName: string } {
  const safeDir = toWinLongPath(outputDir);
  fs.mkdirSync(safeDir, { recursive: true });
  const baseSafe = sanitizeWindowsFileName(rawOutputName, 'clip');

  let candidateName = `${baseSafe}.mp4`;
  let candidatePath = safeJoinPath(safeDir, candidateName);
  let counter = 1;
  while (fs.existsSync(candidatePath)) {
    candidateName = `${baseSafe}_${counter}.mp4`;
    candidatePath = safeJoinPath(safeDir, candidateName);
    counter += 1;
    if (counter > 9999) {
      candidateName = `${baseSafe}_${Date.now()}.mp4`;
      candidatePath = safeJoinPath(safeDir, candidateName);
      break;
    }
  }

  return { finalPath: candidatePath, fileName: candidateName };
}

export function buildHdrToneMapFilter(supportsZscaleTonemap: boolean): string {
  if (supportsZscaleTonemap) {
    return 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';
  }
  return 'colorspace=all=bt709:iall=bt2020:fast=1,format=yuv420p';
}

function buildPartVideoFilter(params: {
  sourceW: number;
  sourceH: number;
  targetW: number;
  targetH: number;
  fitMode: DesktopCutJobPayload['fitMode'];
  cropAlign: string;
  letterboxColor: string;
  isHdr: boolean;
  supportsZscaleTonemap: boolean;
  targetFps?: number;
}): string {
  const {
    sourceW,
    sourceH,
    targetW,
    targetH,
    fitMode,
    cropAlign,
    letterboxColor,
    isHdr,
    supportsZscaleTonemap,
    targetFps,
  } = params;

  const prefix: string[] = [];
  if (isHdr) {
    prefix.push(buildHdrToneMapFilter(supportsZscaleTonemap));
  }

  const resolvedFit = resolveFitMode(fitMode, sourceW, sourceH, targetW, targetH);
  const graph = buildVideoFilterGraph({
    sourceW,
    sourceH,
    targetW,
    targetH,
    fitMode: resolvedFit.mode,
    cropAlign: cropAlign as CropAlign,
    letterboxColor,
  });

  const suffix: string[] = [];
  if (targetFps && targetFps > 0) {
    suffix.push(`fps=${targetFps}`);
  }
  suffix.push('setsar=1', 'setpts=PTS-STARTPTS', 'format=yuv420p');

  if (!graph) {
    return [...prefix, ...suffix].join(',');
  }

  if (graph.startsWith('[0:v]')) {
    // blur-pad style complex mini-graph -> adapt for arbitrary input stream via prefix/suffix in caller
    return graph;
  }

  return [...prefix, graph, ...suffix].join(',');
}

function spawnFfmpegWithProgress(params: {
  jobId: string;
  ffmpegPath: string;
  args: string[];
  totalDurationSec: number;
  stageLabel: string;
  encoderUsed: string;
  step: DesktopJobProgress['step'];
  onProgress: (p: DesktopJobProgress) => void;
  tempFiles: string[];
}): Promise<{ ok: boolean; cancelled: boolean; stderr: string; exitCode: number | null }> {
  const {
    jobId,
    ffmpegPath,
    args,
    totalDurationSec,
    stageLabel,
    encoderUsed,
    step,
    onProgress,
    tempFiles,
  } = params;

  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    const record = activeJobProcesses.get(jobId) ?? {
      proc,
      cancelled: false,
      tempFiles,
    };
    record.proc = proc;
    record.tempFiles = Array.from(new Set([...record.tempFiles, ...tempFiles]));
    activeJobProcesses.set(jobId, record);

    let stderr = '';
    const totalUs = Math.max(0.1, totalDurationSec) * 1_000_000;

    proc.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      const timeMatch = text.match(/out_time_us=(\d+)/);
      const speedMatch = text.match(/speed=([^\s\r\n]+)/);
      if (timeMatch) {
        const outUs = parseInt(timeMatch[1], 10);
        const pct = Math.max(6, Math.min(96, Math.round((outUs / totalUs) * 90) + 5));
        onProgress({
          jobId,
          progress: pct,
          stage: stageLabel,
          detail: speedMatch ? `${encoderUsed} · ${speedMatch[1]}` : encoderUsed,
          step,
          encoderUsed,
        });
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    proc.on('close', (code) => {
      resolve({
        ok: !record.cancelled && code === 0,
        cancelled: record.cancelled,
        stderr,
        exitCode: code,
      });
    });

    proc.on('error', (err) => {
      resolve({
        ok: false,
        cancelled: record.cancelled,
        stderr: stderr + '\n' + err.message,
        exitCode: -1,
      });
    });
  });
}

function cleanupTempFiles(files: string[]): void {
  for (const f of files) {
    try {
      const safe = toWinLongPath(f);
      if (fs.existsSync(safe)) fs.unlinkSync(safe);
    } catch {
      // ignore
    }
  }
}

export async function runCutJob(
  payload: DesktopCutJobPayload,
  appPaths: AppDataPaths,
  onProgress: (p: DesktopJobProgress) => void,
): Promise<DesktopJobResult> {
  const { ffmpegPath } = resolveFfmpegBinaries();
  const caps = await detectEncoders();

  const rawParts =
    payload.parts && payload.parts.length > 0
      ? payload.parts
      : payload.segments.map((s) => ({
          sourcePath: payload.sourcePath,
          start: s.start,
          end: s.end,
          width: payload.sourceWidth ?? 0,
          height: payload.sourceHeight ?? 0,
          hasAudio: payload.sourceHasAudio,
          isHdr: payload.sourceIsHdr,
          isVfr: payload.sourceIsVfr,
          fps: payload.sourceFps,
        }));

  if (rawParts.length === 0) {
    throw new Error('No cut segments or parts provided.');
  }

  // Ensure every part has real source dimensions & fps so fit calculations never confuse source vs target size
  const probedCache = new Map<string, DesktopProbeResult>();
  const parts = await Promise.all(
    rawParts.map(async (p) => {
      if (p.width && p.height && p.fps) return p;
      let probed = probedCache.get(p.sourcePath);
      if (!probed) {
        probed = await probeMedia(p.sourcePath);
        probedCache.set(p.sourcePath, probed);
      }
      return {
        ...p,
        width: p.width || probed.width,
        height: p.height || probed.height,
        fps: p.fps || probed.fps,
        hasAudio: p.hasAudio ?? probed.hasAudio,
        isHdr: p.isHdr ?? probed.isHdr,
        isVfr: p.isVfr ?? probed.isVfr,
      };
    }),
  );

  const totalDuration = parts.reduce(
    (sum, p) => sum + Math.max(0.05, p.end - p.start),
    0,
  );
  const isMultiPart = parts.length > 1;
  const distinctSources = new Set(parts.map((p) => p.sourcePath)).size;

  // Estimate output size generously for disk preflight (includes merge temp files)
  const estBitrateBps = payload.mode === 'fast' ? 8_000_000 : 5_000_000;
  const estimatedBytes = Math.max(2 * 1024 * 1024, Math.round((estBitrateBps / 8) * totalDuration));
  const disk = checkDiskSpace(
    payload.outputDir,
    appPaths.tempDir,
    estimatedBytes,
    isMultiPart || distinctSources > 1,
  );
  if (!disk.ok) {
    throw new Error(disk.reason || 'Insufficient free disk space.');
  }

  // If clashBehavior === 'skip' and exact target name exists, skip safely
  if (payload.clashBehavior === 'skip') {
    const baseSafe = sanitizeWindowsFileName(payload.outputName, 'clip');
    const exactCandidate = safeJoinPath(toWinLongPath(payload.outputDir), `${baseSafe}.mp4`);
    if (fs.existsSync(exactCandidate)) {
      throw new Error(`SKIPPED_EXISTING:${baseSafe}.mp4`);
    }
  }

  // Never overwrite an existing output file: resolve final unique path cleanly
  const targetOut = resolveUniqueDiskOutputPath(payload.outputDir, payload.outputName);
  const finalPath = targetOut.finalPath;
  const finalFileName = targetOut.fileName;
  const tmpOutPath = safeJoinPath(
    path.dirname(finalPath),
    `.${path.basename(finalPath)}.${process.pid}.${Date.now()}.tmp.mp4`,
  );
  const tempFiles: string[] = [tmpOutPath];

  activeJobProcesses.set(payload.id, {
    proc: null,
    cancelled: false,
    tempFiles,
  });

  onProgress({
    jobId: payload.id,
    progress: 3,
    stage: 'Opening source media',
    detail: fromWinLongPath(payload.sourcePath),
    step: 'reading',
  });

  try {
    const canFastCopy =
      payload.mode === 'fast' &&
      !payload.forcedExactReason &&
      payload.filterGraph === null &&
      payload.fps === 'keep' &&
      !payload.sourceIsHdr &&
      distinctSources === 1;

    if (canFastCopy) {
      if (parts.length === 1) {
        const seg = parts[0];
        const dur = Math.max(0.05, seg.end - seg.start);
        const args = [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          seg.start.toFixed(3),
          '-i',
          toWinLongPath(seg.sourcePath),
          '-t',
          dur.toFixed(3),
          '-map',
          '0:v:0',
          ...(payload.audioMode === 'keep' ? ['-map', '0:a:0?'] : ['-an']),
          '-c',
          'copy',
          '-avoid_negative_ts',
          'make_zero',
          '-movflags',
          '+faststart',
          '-progress',
          'pipe:1',
          '-nostats',
          tmpOutPath,
        ];

        const res = await spawnFfmpegWithProgress({
          jobId: payload.id,
          ffmpegPath,
          args,
          totalDurationSec: dur,
          stageLabel: 'Stream-copying packets (nearest keyframe)',
          encoderUsed: 'stream-copy',
          step: 'cutting',
          onProgress,
          tempFiles,
        });

        if (res.cancelled) throw new Error('CANCELLED');
        if (!res.ok) {
          const logPath = writeJobFailureLog(appPaths, payload.id, {
            outputName: finalFileName,
            encoder: 'stream-copy',
            args,
            error: `FFmpeg exited with code ${res.exitCode}`,
            stderr: res.stderr,
          });
          throw new Error(`Fast stream copy failed (see log: ${logPath}). Try switching row to Exact mode.`);
        }
      } else {
        // Multi-segment same-source Fast copy via concat demuxer
        const segFiles: string[] = [];
        const concatListPath = safeJoinPath(appPaths.tempDir, `concat_${payload.id}_${Date.now()}.txt`);
        tempFiles.push(concatListPath);

        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          const dur = Math.max(0.05, p.end - p.start);
          const segOut = safeJoinPath(appPaths.tempDir, `seg_${payload.id}_${i}_${Date.now()}.mp4`);
          tempFiles.push(segOut);
          segFiles.push(segOut);

          const segArgs = [
            '-y',
            '-hide_banner',
            '-loglevel',
            'error',
            '-ss',
            p.start.toFixed(3),
            '-i',
            toWinLongPath(p.sourcePath),
            '-t',
            dur.toFixed(3),
            '-map',
            '0:v:0',
            ...(payload.audioMode === 'keep' ? ['-map', '0:a:0?'] : ['-an']),
            '-c',
            'copy',
            '-avoid_negative_ts',
            'make_zero',
            '-progress',
            'pipe:1',
            '-nostats',
            segOut,
          ];

          const segRes = await spawnFfmpegWithProgress({
            jobId: payload.id,
            ffmpegPath,
            args: segArgs,
            totalDurationSec: dur,
            stageLabel: `Stream-copying segment ${i + 1}/${parts.length}`,
            encoderUsed: 'stream-copy',
            step: 'cutting',
            onProgress,
            tempFiles,
          });

          if (segRes.cancelled) throw new Error('CANCELLED');
          if (!segRes.ok) {
            const logPath = writeJobFailureLog(appPaths, payload.id, {
              outputName: finalFileName,
              encoder: 'stream-copy',
              args: segArgs,
              error: `Segment ${i + 1} failed with code ${segRes.exitCode}`,
              stderr: segRes.stderr,
            });
            throw new Error(`Fast merge segment ${i + 1} failed (log: ${logPath}).`);
          }
        }

        const listBody = segFiles
          .map((f) => `file '${fromWinLongPath(f).replace(/'/g, "'\\''")}'`)
          .join('\n');
        fs.writeFileSync(concatListPath, listBody, 'utf8');

        const concatArgs = [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          concatListPath,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          '-progress',
          'pipe:1',
          '-nostats',
          tmpOutPath,
        ];

        const concatRes = await spawnFfmpegWithProgress({
          jobId: payload.id,
          ffmpegPath,
          args: concatArgs,
          totalDurationSec: totalDuration,
          stageLabel: 'Concatenating copied segments',
          encoderUsed: 'stream-copy',
          step: 'saving',
          onProgress,
          tempFiles,
        });

        if (concatRes.cancelled) throw new Error('CANCELLED');
        if (!concatRes.ok) {
          const logPath = writeJobFailureLog(appPaths, payload.id, {
            outputName: finalFileName,
            encoder: 'stream-copy',
            args: concatArgs,
            error: `Concat failed with code ${concatRes.exitCode}`,
            stderr: concatRes.stderr,
          });
          throw new Error(`Fast concat failed (log: ${logPath}).`);
        }
      }

      fs.renameSync(tmpOutPath, finalPath);
      const outStat = fs.statSync(finalPath);
      const outProbe = await probeMedia(finalPath);
      onProgress({
        jobId: payload.id,
        progress: 100,
        stage: 'Saved to disk',
        detail: finalFileName,
        step: 'saving',
        encoderUsed: 'stream-copy',
      });
      return {
        fileName: finalFileName,
        outputPath: fromWinLongPath(finalPath),
        sizeBytes: outStat.size,
        durationSeconds: outProbe.duration > 0 ? outProbe.duration : totalDuration,
        width: outProbe.width || payload.targetWidth,
        height: outProbe.height || payload.targetHeight,
        encoderUsed: 'stream-copy',
      };
    }

    // EXACT / RE-ENCODE PIPELINE (Single cut, ratios/fits, HDR tone-map, VFR sync, or mixed-spec merge/join)
    const runExactWithEncoder = async (
      encoder: VerifiedEncoderName,
    ): Promise<{ ok: boolean; cancelled: boolean; stderr: string; args: string[] }> => {
      const targetW = Math.max(2, Math.floor(payload.targetWidth / 2) * 2);
      const targetH = Math.max(2, Math.floor(payload.targetHeight / 2) * 2);
      const syncFlag = caps.supportsFpsMode ? ['-fps_mode', 'cfr'] : ['-vsync', 'cfr'];
      const sourceFpsVal = parts[0]?.fps || payload.sourceFps || 30;
      const chosenFps =
        payload.fps !== 'keep'
          ? payload.fps
          : Math.max(1, Math.min(240, Number(sourceFpsVal.toFixed(3))));

      const filterScriptPath = safeJoinPath(
        appPaths.tempDir,
        `fg_${payload.id}_${encoder}_${Date.now()}.txt`,
      );
      tempFiles.push(filterScriptPath);

      const inputArgs: string[] = [];
      const filterLines: string[] = [];
      const concatInputs: string[] = [];

      if (!isMultiPart) {
        const seg = parts[0];
        const dur = Math.max(0.05, seg.end - seg.start);
        const preSeek = Math.max(0, seg.start - 3);
        const residual = Math.max(0, seg.start - preSeek);
        inputArgs.push(
          '-ss',
          preSeek.toFixed(3),
          '-i',
          toWinLongPath(seg.sourcePath),
        );

        const partHdr = Boolean(seg.isHdr ?? payload.sourceIsHdr);
        const partW = seg.width || targetW;
        const partH = seg.height || targetH;
        const resolvedFit = resolveFitMode(payload.fitMode, partW, partH, targetW, targetH);
        const trimPart = `trim=start=${residual.toFixed(3)}:duration=${dur.toFixed(3)},setpts=PTS-STARTPTS`;

        if (resolvedFit.mode === 'blur-pad') {
          const pre = partHdr ? `,${buildHdrToneMapFilter(caps.supportsZscaleTonemap)}` : '';
          const fpsPost = chosenFps ? `,fps=${chosenFps}` : '';
          filterLines.push(
            `[0:v]${trimPart}${pre},split=2[fg0][bg0];` +
              `[bg0]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},boxblur=24:2[bgb0];` +
              `[fg0]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease[fgf0];` +
              `[bgb0][fgf0]overlay=(W-w)/2:(H-h)/2,setsar=1${fpsPost},format=yuv420p[vout]`,
          );
        } else {
          const vFilter = buildPartVideoFilter({
            sourceW: partW,
            sourceH: partH,
            targetW,
            targetH,
            fitMode: payload.fitMode,
            cropAlign: payload.cropAlign,
            letterboxColor: payload.letterboxColor,
            isHdr: partHdr,
            supportsZscaleTonemap: caps.supportsZscaleTonemap,
            targetFps: chosenFps,
          });
          filterLines.push(`[0:v]${trimPart}${vFilter ? `,${vFilter}` : ''}[vout]`);
        }

        const hasAudio = seg.hasAudio ?? payload.sourceHasAudio;
        if (payload.audioMode === 'keep' && hasAudio) {
          filterLines.push(
            `[0:a]atrim=start=${residual.toFixed(3)}:duration=${dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[aout]`,
          );
        }
      } else {
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          const dur = Math.max(0.05, p.end - p.start);
          const preSeek = Math.max(0, p.start - 3);
          const residual = Math.max(0, p.start - preSeek);
          inputArgs.push(
            '-ss',
            preSeek.toFixed(3),
            '-i',
            toWinLongPath(p.sourcePath),
          );

          const partW = p.width || targetW;
          const partH = p.height || targetH;
          const partHdr = Boolean(p.isHdr);
          const resolvedFit = resolveFitMode(payload.fitMode, partW, partH, targetW, targetH);
          const trimPart = `trim=start=${residual.toFixed(3)}:duration=${dur.toFixed(3)},setpts=PTS-STARTPTS`;

          if (resolvedFit.mode === 'blur-pad') {
            const hdr = partHdr ? `,${buildHdrToneMapFilter(caps.supportsZscaleTonemap)}` : '';
            const fpsClause = chosenFps ? `,fps=${chosenFps}` : '';
            filterLines.push(
              `[${i}:v]${trimPart}${hdr},split=2[fg${i}][bg${i}];` +
                `[bg${i}]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},boxblur=24:2[bgb${i}];` +
                `[fg${i}]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease[fgf${i}];` +
                `[bgb${i}][fgf${i}]overlay=(W-w)/2:(H-h)/2,setsar=1${fpsClause},format=yuv420p[v${i}]`,
            );
          } else {
            const vCore = buildPartVideoFilter({
              sourceW: partW,
              sourceH: partH,
              targetW,
              targetH,
              fitMode: payload.fitMode,
              cropAlign: payload.cropAlign,
              letterboxColor: payload.letterboxColor,
              isHdr: partHdr,
              supportsZscaleTonemap: caps.supportsZscaleTonemap,
              targetFps: chosenFps,
            });
            filterLines.push(`[${i}:v]${trimPart},${vCore}[v${i}]`);
          }

          if (payload.audioMode === 'keep') {
            if (p.hasAudio !== false) {
              filterLines.push(
                `[${i}:a]atrim=start=${residual.toFixed(3)}:duration=${dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=async=1:first_pts=0,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[a${i}]`,
              );
            } else {
              filterLines.push(
                `anullsrc=r=48000:cl=stereo:d=${dur.toFixed(3)}[a${i}]`,
              );
            }
            concatInputs.push(`[v${i}][a${i}]`);
          } else {
            concatInputs.push(`[v${i}]`);
          }
        }

        if (payload.audioMode === 'keep') {
          filterLines.push(
            `${concatInputs.join('')}concat=n=${parts.length}:v=1:a=1[vout][aout]`,
          );
        } else {
          filterLines.push(
            `${concatInputs.join('')}concat=n=${parts.length}:v=1:a=0[vout]`,
          );
        }
      }

      fs.writeFileSync(filterScriptPath, filterLines.join(';\n'), 'utf8');

      const mapAudio =
        payload.audioMode === 'keep' &&
        (isMultiPart || payload.sourceHasAudio);

      const args = [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        ...inputArgs,
        caps.isNewFfmpeg ? '-/filter_complex' : '-filter_complex_script',
        filterScriptPath,
        '-map',
        '[vout]',
        ...(mapAudio
          ? ['-map', '[aout]', '-c:a', 'aac', '-b:a', payload.audioBitrate, '-ac', '2']
          : ['-an']),
        ...buildEncoderArgs(encoder, payload.crf, payload.encoderPreset),
        '-pix_fmt',
        'yuv420p',
        ...syncFlag,
        '-movflags',
        '+faststart',
        '-progress',
        'pipe:1',
        '-nostats',
        tmpOutPath,
      ];

      const res = await spawnFfmpegWithProgress({
        jobId: payload.id,
        ffmpegPath,
        args,
        totalDurationSec: totalDuration,
        stageLabel: isMultiPart ? `Encoding & merging (${parts.length} parts)` : 'Encoding frames',
        encoderUsed: encoder,
        step: 'encoding',
        onProgress,
        tempFiles,
      });

      return { ...res, args };
    };

    let chosenEncoder: VerifiedEncoderName =
      payload.hardwareAcceleration === 'cpu' ? 'libx264' : caps.preferred;
    let retriedOnCpu = false;

    let runRes = await runExactWithEncoder(chosenEncoder);
    if (runRes.cancelled) {
      throw new Error('CANCELLED');
    }

    // Automatic single retry on CPU (libx264) if GPU hardware encoder fails at runtime
    if (!runRes.ok && chosenEncoder !== 'libx264') {
      cleanupTempFiles([tmpOutPath]);
      retriedOnCpu = true;
      chosenEncoder = 'libx264';
      onProgress({
        jobId: payload.id,
        progress: 10,
        stage: 'GPU encode failed — retrying on CPU (libx264)',
        detail: finalFileName,
        step: 'encoding',
        encoderUsed: 'libx264',
      });
      runRes = await runExactWithEncoder('libx264');
      if (runRes.cancelled) {
        throw new Error('CANCELLED');
      }
    }

    if (!runRes.ok) {
      const logPath = writeJobFailureLog(appPaths, payload.id, {
        outputName: finalFileName,
        encoder: chosenEncoder,
        args: runRes.args,
        error: 'Exact encode exited with non-zero status',
        stderr: runRes.stderr,
      });
      const tail = runRes.stderr.trim().split(/\r?\n/).pop() || 'FFmpeg encoding failed';
      throw new Error(`${tail} (Log saved: ${logPath})`);
    }

    fs.renameSync(tmpOutPath, finalPath);
    const outStat = fs.statSync(finalPath);
    const outProbe = await probeMedia(finalPath);

    onProgress({
      jobId: payload.id,
      progress: 100,
      stage: 'Saved to disk',
      detail: finalFileName,
      step: 'saving',
      encoderUsed: chosenEncoder,
    });

    return {
      fileName: finalFileName,
      outputPath: fromWinLongPath(finalPath),
      sizeBytes: outStat.size,
      durationSeconds: outProbe.duration > 0 ? outProbe.duration : totalDuration,
      width: outProbe.width || payload.targetWidth,
      height: outProbe.height || payload.targetHeight,
      encoderUsed: chosenEncoder,
      retriedOnCpu,
    };
  } catch (err) {
    cleanupTempFiles(tempFiles);
    throw err;
  } finally {
    const active = activeJobProcesses.get(payload.id);
    if (active) {
      cleanupTempFiles(active.tempFiles.filter((f) => f !== finalPath));
      activeJobProcesses.delete(payload.id);
    }
  }
}

export function cancelCutJob(jobId?: string): void {
  if (jobId) {
    const entry = activeJobProcesses.get(jobId);
    if (!entry) return;
    entry.cancelled = true;
    killChildProcessSafely(entry.proc);
    return;
  }
  for (const entry of activeJobProcesses.values()) {
    entry.cancelled = true;
    killChildProcessSafely(entry.proc);
  }
}

export function cancelAllActiveWork(tempDir?: string): void {
  cancelCutJob();
  for (const key of Array.from(activeProxyProcesses.keys())) {
    cancelPreviewProxy(key);
  }
  if (tempDir) {
    clearDirectoryFiles(tempDir);
  }
}
