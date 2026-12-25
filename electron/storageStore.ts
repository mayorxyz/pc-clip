import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeJoinPath, toWinLongPath } from './winPaths';

export interface AppDataPaths {
  rootDir: string;
  settingsFile: string;
  libraryFile: string;
  queueFile: string;
  captionPresetsFile: string;
  brandPresetsFile: string;
  captionBatchFile: string;
  captionCacheDir: string;
  captionLogosDir: string;
  cleanCopiesDir: string;
  captionProjectsDir: string;
  logsDir: string;
  thumbnailsDir: string;
  proxyDir: string;
  tempDir: string;
}

export function getAppDataPaths(customRoot?: string): AppDataPaths {
  const baseAppData =
    customRoot ||
    process.env.APPDATA ||
    (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'));

  const rootDir = customRoot ? customRoot : path.join(baseAppData, 'Clipper');
  const proxyDir = path.join(os.tmpdir(), 'clipper-proxies');
  const tempDir = path.join(os.tmpdir(), 'clipper-tmp');
  const captionCacheDir = path.join(rootDir, 'caption-cache');
  const captionLogosDir = path.join(rootDir, 'caption-logos');
  const cleanCopiesDir = path.join(rootDir, 'clean-copies');
  const captionProjectsDir = path.join(rootDir, 'caption-projects');

  const dirs = [
    rootDir,
    captionCacheDir,
    captionLogosDir,
    cleanCopiesDir,
    captionProjectsDir,
    path.join(rootDir, 'logs'),
    path.join(rootDir, 'thumbnails'),
    proxyDir,
    tempDir,
  ];
  for (const d of dirs) {
    fs.mkdirSync(toWinLongPath(d), { recursive: true });
  }

  return {
    rootDir,
    settingsFile: path.join(rootDir, 'settings.json'),
    libraryFile: path.join(rootDir, 'library.json'),
    queueFile: path.join(rootDir, 'queue.json'),
    captionPresetsFile: path.join(rootDir, 'caption-presets.json'),
    brandPresetsFile: path.join(rootDir, 'brand-presets.json'),
    captionBatchFile: path.join(rootDir, 'caption-batch.json'),
    captionCacheDir,
    captionLogosDir,
    cleanCopiesDir,
    captionProjectsDir,
    logsDir: path.join(rootDir, 'logs'),
    thumbnailsDir: path.join(rootDir, 'thumbnails'),
    proxyDir,
    tempDir,
  };
}

export function readJsonAtomic<T>(filePath: string, fallback: T): T {
  try {
    const safePath = toWinLongPath(filePath);
    if (!fs.existsSync(safePath)) return fallback;
    const raw = fs.readFileSync(safePath, 'utf8');
    if (!raw.trim()) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  const safeTarget = toWinLongPath(filePath);
  const dir = path.dirname(safeTarget);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = safeJoinPath(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`,
  );
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, safeTarget);
}

export function writeJobFailureLog(
  paths: AppDataPaths,
  jobId: string,
  details: {
    outputName: string;
    encoder: string;
    args: string[];
    error: string;
    stderr: string;
  },
): string {
  const safeId = jobId.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const logPath = safeJoinPath(paths.logsDir, `${safeId}.log`);
  const content = [
    `Timestamp: ${new Date().toISOString()}`,
    `Job ID: ${jobId}`,
    `Output: ${details.outputName}`,
    `Encoder: ${details.encoder}`,
    `Error: ${details.error}`,
    `Command Args: ${JSON.stringify(details.args)}`,
    '--- FFmpeg Output ---',
    details.stderr.slice(-16000),
    '',
  ].join('\n');
  fs.writeFileSync(logPath, content, 'utf8');
  return logPath;
}
