import path from 'node:path';

const RESERVED_WINDOWS_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

/**
 * Converts a Windows path (> 248 chars or any path on win32) into extended-length
 * `\\?\` syntax so Node fs and child processes handle >260 character paths cleanly.
 */
export function toWinLongPath(inputPath: string): string {
  if (!inputPath) return inputPath;
  if (process.platform !== 'win32') {
    return path.resolve(inputPath);
  }
  if (inputPath.startsWith('\\\\?\\')) {
    return inputPath;
  }
  const normalized = path.win32.resolve(inputPath);
  if (normalized.length < 248) {
    return normalized;
  }
  if (normalized.startsWith('\\\\')) {
    return `\\\\?\\UNC\\${normalized.slice(2)}`;
  }
  return `\\\\?\\${normalized}`;
}

/**
 * Strips the extended-length `\\?\` prefix for readable UI display and Chromium URLs.
 */
export function fromWinLongPath(inputPath: string): string {
  if (!inputPath) return inputPath;
  if (inputPath.startsWith('\\\\?\\UNC\\')) {
    return `\\\\${inputPath.slice(8)}`;
  }
  if (inputPath.startsWith('\\\\?\\')) {
    return inputPath.slice(4);
  }
  return inputPath;
}

/**
 * Joins path segments cleanly while preserving extended-length Windows path support.
 */
export function safeJoinPath(baseDir: string, ...segments: string[]): string {
  const cleanBase = fromWinLongPath(baseDir);
  const joined =
    process.platform === 'win32'
      ? path.win32.join(cleanBase, ...segments)
      : path.join(cleanBase, ...segments);
  return toWinLongPath(joined);
}

/**
 * Sanitizes a clip filename for Windows NTFS/exFAT while preserving spaces
 * and all non-English UTF-8 Unicode letters.
 */
export function sanitizeWindowsFileName(rawName: string, fallback = 'clip'): string {
  const stripped = rawName
    .replace(/\.[^.]+$/, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .replace(/^[. ]+/g, '')
    .trim();

  let safe = stripped || fallback;
  const upper = safe.toUpperCase();
  if (RESERVED_WINDOWS_NAMES.has(upper)) {
    safe = `${safe}_clip`;
  }

  // Keep single filename component comfortably under Windows 255-char component limit
  if (safe.length > 180) {
    safe = safe.slice(0, 180).replace(/[. ]+$/g, '') || fallback;
  }
  return safe;
}

/**
 * Encodes a local filesystem path into a safe `clipper-media://local` URL.
 */
export function pathToMediaUrl(filePath: string): string {
  const clean = fromWinLongPath(filePath);
  const params = new URLSearchParams({ path: clean });
  return `clipper-media://local?${params.toString()}`;
}

export function mediaUrlToPath(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'clipper-media:') return null;
    const p = parsed.searchParams.get('path');
    return p ? toWinLongPath(p) : null;
  } catch {
    return null;
  }
}
