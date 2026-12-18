import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveFfmpegBinaries } from './ffmpegResolver';
import { EncoderProbeResult, VerifiedEncoderName } from './types';

const execFileAsync = promisify(execFile);

const GPU_CANDIDATES: VerifiedEncoderName[] = [
  'h264_nvenc',
  'h264_qsv',
  'h264_amf',
  'libx264',
];

let cachedProbe: EncoderProbeResult | null = null;

async function runBinaryQuick(
  bin: string,
  args: string[],
  timeoutMs = 8000,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    });
    return { ok: true, stdout: stdout ?? '', stderr: stderr ?? '' };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: e.stdout ?? '',
      stderr: e.stderr ?? e.message ?? 'Unknown error',
    };
  }
}

export function parseFfmpegVersionCapabilities(versionLine: string): {
  isNewFfmpeg: boolean;
  supportsFpsMode: boolean;
} {
  const line = (versionLine || '').trim();
  const isNightly = /^ffmpeg version N-/.test(line);
  const verMatch = line.match(/^ffmpeg version\s+n?(\d+)(?:\.(\d+))?/i);
  const major = verMatch ? parseInt(verMatch[1], 10) : null;
  const minor = verMatch && verMatch[2] !== undefined ? parseInt(verMatch[2], 10) : 0;

  const isNewFfmpeg = isNightly || (major !== null && major >= 7);
  const supportsFpsMode =
    isNewFfmpeg || (major !== null && (major > 5 || (major === 5 && minor >= 1)));

  return { isNewFfmpeg, supportsFpsMode };
}

/**
 * Probes NVENC -> QSV -> AMF -> libx264 using real 256x256 test encodes so
 * driver mismatches or missing DLLs are caught up front rather than trusted from `-encoders`.
 */
export async function detectEncoders(forceRefresh = false): Promise<EncoderProbeResult> {
  if (cachedProbe && !forceRefresh) {
    return cachedProbe;
  }

  const { ffmpegPath, licensePath } = resolveFfmpegBinaries();
  const verRes = await runBinaryQuick(ffmpegPath, ['-version'], 4000);
  const firstLine = (verRes.stdout || verRes.stderr).split(/\r?\n/)[0] || 'FFmpeg';
  const { isNewFfmpeg, supportsFpsMode } = parseFfmpegVersionCapabilities(firstLine);

  const filtersRes = await runBinaryQuick(ffmpegPath, ['-hide_banner', '-filters'], 4000);
  const filterText = filtersRes.stdout + filtersRes.stderr;
  const supportsZscaleTonemap =
    /\bzscale\b/i.test(filterText) && /\btonemap\b/i.test(filterText);

  const encodersListRes = await runBinaryQuick(ffmpegPath, ['-hide_banner', '-encoders'], 4000);
  const listedEncodersText = encodersListRes.stdout + encodersListRes.stderr;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-gpu-probe-'));
  const tested: EncoderProbeResult['tested'] = [];
  const available: VerifiedEncoderName[] = [];

  try {
    for (const enc of GPU_CANDIDATES) {
      if (listedEncodersText && !listedEncodersText.includes(enc)) {
        tested.push({ encoder: enc, ok: false, reason: 'Not compiled in FFmpeg build' });
        continue;
      }

      const testOut = path.join(tempDir, `${enc}.mp4`);
      const res = await runBinaryQuick(
        ffmpegPath,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=256x256:r=30:d=0.25',
          '-frames:v',
          '2',
          '-c:v',
          enc,
          '-pix_fmt',
          'yuv420p',
          '-f',
          'mp4',
          testOut,
        ],
        7000,
      );

      let outSize = 0;
      try {
        outSize = fs.existsSync(testOut) ? fs.statSync(testOut).size : 0;
      } catch {
        outSize = 0;
      }

      if (res.ok && outSize > 0) {
        available.push(enc);
        tested.push({ encoder: enc, ok: true });
      } else {
        const msg = (res.stderr || 'Test encode failed').trim().split(/\r?\n/).pop();
        tested.push({ encoder: enc, ok: false, reason: msg });
      }
    }
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }

  const preferred: VerifiedEncoderName = available[0] ?? 'libx264';
  cachedProbe = {
    preferred,
    available: available.length > 0 ? available : ['libx264'],
    tested,
    ffmpegVersion: firstLine,
    isNewFfmpeg,
    supportsFpsMode,
    supportsZscaleTonemap,
    licensePath,
  };
  return cachedProbe;
}

/**
 * Maps Clipper CRF (14..35) and speed preset (`ultrafast`..`medium`) to each encoder's own flags,
 * because `-crf` only works on libx264.
 */
export function buildEncoderArgs(
  encoder: VerifiedEncoderName,
  crf: number,
  preset: 'ultrafast' | 'superfast' | 'veryfast' | 'fast' | 'medium',
): string[] {
  const safeCrf = Math.min(35, Math.max(14, Math.round(crf || 23)));

  if (encoder === 'h264_nvenc') {
    const cq = Math.min(36, Math.max(15, safeCrf + 1));
    const nvPresetMap: Record<typeof preset, string> = {
      ultrafast: 'p1',
      superfast: 'p2',
      veryfast: 'p3',
      fast: 'p4',
      medium: 'p5',
    };
    return [
      '-c:v',
      'h264_nvenc',
      '-rc',
      'vbr',
      '-cq',
      String(cq),
      '-b:v',
      '0',
      '-preset',
      nvPresetMap[preset] ?? 'p3',
    ];
  }

  if (encoder === 'h264_qsv') {
    const qsvQuality = Math.min(35, Math.max(15, safeCrf));
    const qsvPreset =
      preset === 'ultrafast' || preset === 'superfast'
        ? 'veryfast'
        : preset === 'veryfast'
          ? 'faster'
          : preset;
    return [
      '-c:v',
      'h264_qsv',
      '-global_quality',
      String(qsvQuality),
      '-preset',
      qsvPreset,
    ];
  }

  if (encoder === 'h264_amf') {
    const qp = Math.min(36, Math.max(15, safeCrf));
    const amfQuality =
      preset === 'ultrafast' || preset === 'superfast'
        ? 'speed'
        : preset === 'medium'
          ? 'quality'
          : 'balanced';
    return [
      '-c:v',
      'h264_amf',
      '-rc',
      'cqp',
      '-qp_i',
      String(qp),
      '-qp_p',
      String(qp),
      '-quality',
      amfQuality,
    ];
  }

  return ['-c:v', 'libx264', '-crf', String(safeCrf), '-preset', preset];
}
