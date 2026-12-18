import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

function getNodeRequire(): NodeRequire | null {
  try {
    if (typeof require === 'function') {
      return require;
    }
    if (typeof import.meta !== 'undefined' && import.meta.url) {
      return createRequire(import.meta.url);
    }
  } catch {
    // ignore
  }
  return null;
}

export interface ResolvedFfmpegBinaries {
  ffmpegPath: string;
  ffprobePath: string;
  licensePath?: string;
}

function fixAsarUnpacked(p: string): string {
  if (p.includes('app.asar') && !p.includes('app.asar.unpacked')) {
    const unpacked = p.replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return p;
}

function existingFile(candidates: Array<string | null | undefined>): string | null {
  for (const c of candidates) {
    if (!c) continue;
    const fixed = fixAsarUnpacked(c);
    try {
      if (fs.existsSync(fixed) && fs.statSync(fixed).isFile()) {
        return fixed;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function tryPackagePath(pkgName: string): string | null {
  try {
    const req = getNodeRequire();
    if (!req) return null;
    const mod = req(pkgName);
    if (typeof mod === 'string') return mod;
    if (mod && typeof mod.path === 'string') return mod.path;
    return null;
  } catch {
    return null;
  }
}

export function resolveFfmpegBinaries(): ResolvedFfmpegBinaries {
  const exeSuffix = process.platform === 'win32' ? '.exe' : '';
  const resourcesRoot = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const cwdBin = path.resolve(process.cwd(), 'resources', 'bin');
  const resBin = resourcesRoot ? path.join(resourcesRoot, 'bin') : null;

  const ffmpegBin =
    existingFile([
      process.env.CLIPPER_FFMPEG_PATH,
      resBin ? path.join(resBin, `ffmpeg${exeSuffix}`) : null,
      path.join(cwdBin, `ffmpeg${exeSuffix}`),
      tryPackagePath('ffmpeg-static'),
    ]) ?? `ffmpeg${exeSuffix}`;

  const ffprobeBin =
    existingFile([
      process.env.CLIPPER_FFPROBE_PATH,
      resBin ? path.join(resBin, `ffprobe${exeSuffix}`) : null,
      path.join(cwdBin, `ffprobe${exeSuffix}`),
      tryPackagePath('ffprobe-static'),
    ]) ?? `ffprobe${exeSuffix}`;

  const licensePath =
    existingFile([
      resBin ? path.join(resBin, 'LICENSE.FFmpeg.txt') : null,
      path.join(cwdBin, 'LICENSE.FFmpeg.txt'),
      resBin ? path.join(resBin, 'LICENSE.txt') : null,
      path.join(cwdBin, 'LICENSE.txt'),
    ]) ?? undefined;

  return {
    ffmpegPath: ffmpegBin,
    ffprobePath: ffprobeBin,
    licensePath,
  };
}
