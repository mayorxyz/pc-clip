import type { SavedClipRecord } from './storage';

export type LibraryVersionFilter = 'all' | 'clean' | 'captioned';

export interface LibraryClipGroup {
  groupId: string;
  /** Visible versions for this group after applying the active version filter. */
  versions: SavedClipRecord[];
  /** Total visible versions belonging to this group across all filters. */
  totalVersionsInGroup: number;
  hasClean: boolean;
  hasCaptioned: boolean;
  /** Representative clip for thumbnail, duration, layout, and group title. */
  primary: SavedClipRecord;
}

export function normalizePathKey(filePath: string): string {
  return filePath
    .trim()
    .replace(/^\\\\\?\\/, '')
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

export function normalizeNameKey(fileName: string): string {
  return fileName.trim().toLowerCase();
}

export function getClipVersionKind(clip: SavedClipRecord): 'clean' | 'captioned' {
  if (clip.versionKind === 'captioned') return 'captioned';
  if (clip.versionKind === 'clean') return 'clean';
  return clip.captionStatus === 'captioned' ? 'captioned' : 'clean';
}

/**
 * Strictly ID-based grouping key. Never derives groups from filenames.
 */
export function getClipGroupId(clip: SavedClipRecord): string {
  return clip.groupId && clip.groupId.trim().length > 0 ? clip.groupId.trim() : clip.id;
}

export function matchesVersionFilter(
  clip: SavedClipRecord,
  filter: LibraryVersionFilter,
): boolean {
  if (filter === 'all') return true;
  return getClipVersionKind(clip) === filter;
}

export function buildLibraryGroups(
  filteredClips: SavedClipRecord[],
  allClips: SavedClipRecord[],
  filter: LibraryVersionFilter,
): LibraryClipGroup[] {
  const totalByGroup = new Map<string, { count: number; hasClean: boolean; hasCaptioned: boolean }>();
  for (const clip of allClips) {
    const gid = getClipGroupId(clip);
    const kind = getClipVersionKind(clip);
    const existing = totalByGroup.get(gid) ?? { count: 0, hasClean: false, hasCaptioned: false };
    existing.count += 1;
    if (kind === 'clean') existing.hasClean = true;
    else existing.hasCaptioned = true;
    totalByGroup.set(gid, existing);
  }

  const groupOrder: string[] = [];
  const buckets = new Map<string, SavedClipRecord[]>();

  for (const clip of filteredClips) {
    if (!matchesVersionFilter(clip, filter)) continue;
    const gid = getClipGroupId(clip);
    let bucket = buckets.get(gid);
    if (!bucket) {
      bucket = [];
      buckets.set(gid, bucket);
      groupOrder.push(gid);
    }
    bucket.push(clip);
  }

  return groupOrder.map((groupId) => {
    const versions = buckets.get(groupId)!;
    versions.sort((a, b) => {
      const aKind = getClipVersionKind(a);
      const bKind = getClipVersionKind(b);
      if (aKind !== bKind) {
        return aKind === 'clean' ? -1 : 1;
      }
      if (aKind === 'captioned') {
        const aVer = a.versionNumber ?? 1;
        const bVer = b.versionNumber ?? 1;
        if (aVer !== bVer) return aVer - bVer;
      }
      return a.createdAt - b.createdAt;
    });

    const stats = totalByGroup.get(groupId) ?? {
      count: versions.length,
      hasClean: versions.some((v) => getClipVersionKind(v) === 'clean'),
      hasCaptioned: versions.some((v) => getClipVersionKind(v) === 'captioned'),
    };
    const primary =
      versions.find((v) => getClipVersionKind(v) === 'captioned') ??
      versions[versions.length - 1] ??
      versions[0];

    return {
      groupId,
      versions,
      totalVersionsInGroup: stats.count,
      hasClean: stats.hasClean,
      hasCaptioned: stats.hasCaptioned,
      primary,
    };
  });
}

export function getNextCaptionVersionNumber(
  allClips: SavedClipRecord[],
  groupId: string,
): number {
  let maxVersion = 0;
  for (const clip of allClips) {
    if (getClipGroupId(clip) !== groupId) continue;
    if (getClipVersionKind(clip) !== 'captioned') continue;
    const num = clip.versionNumber ?? 1;
    if (num > maxVersion) maxVersion = num;
  }
  return maxVersion + 1;
}

export function stripCaptionSuffixFromStem(fileNameOrStem: string): string {
  const withoutExt = fileNameOrStem.replace(/\.[^.]+$/, '');
  return withoutExt.replace(/_(?:captioned|branded)(?:_\d+)?$/i, '') || withoutExt;
}

export function getNextNumberedCaptionBaseName(
  fileNameOrStem: string,
  existingFileNames: string[],
  options?: { suffix?: 'captioned' | 'branded'; forceNumbered?: boolean },
): string {
  const suffix = options?.suffix ?? 'captioned';
  const base = stripCaptionSuffixFromStem(fileNameOrStem);
  const usedNames = new Set(existingFileNames.map(normalizeNameKey));

  if (!options?.forceNumbered) {
    const plain = `${base}_${suffix}`;
    if (!usedNames.has(normalizeNameKey(`${plain}.mp4`))) {
      return plain;
    }
  }

  let counter = 2;
  while (counter < 10000) {
    const candidate = `${base}_${suffix}_${counter}`;
    if (!usedNames.has(normalizeNameKey(`${candidate}.mp4`))) {
      return candidate;
    }
    counter += 1;
  }
  return `${base}_${suffix}_${Date.now()}`;
}

/**
 * Keeps a saved clean copy on disk whenever any remaining Library clip
 * (especially a captioned version) still references it.
 */
export function shouldDeleteCleanCopy(
  remainingClips: SavedClipRecord[],
  cleanCopyPath: string | undefined,
): boolean {
  if (!cleanCopyPath || !cleanCopyPath.trim()) return false;
  const targetKey = normalizePathKey(cleanCopyPath);
  for (const clip of remainingClips) {
    if (clip.cleanCopyDeleted || !clip.cleanCopyPath) continue;
    if (normalizePathKey(clip.cleanCopyPath) === targetKey) {
      return false;
    }
  }
  return true;
}

export function shouldDeleteCaptionProject(
  remainingClips: SavedClipRecord[],
  projectId: string | undefined,
): boolean {
  if (!projectId || !projectId.trim()) return false;
  for (const clip of remainingClips) {
    if (clip.captionProjectId === projectId || clip.id === projectId) {
      return false;
    }
  }
  return true;
}

export function isPathInsideDir(filePath: string, dirPath: string): boolean {
  const normFile = normalizePathKey(filePath);
  const normDir = normalizePathKey(dirPath);
  if (!normFile || !normDir) return false;
  return normFile === normDir || normFile.startsWith(`${normDir}/`);
}

export function dedupeScannedFiles<T extends { filePath: string; fileName: string }>(
  scanned: T[],
  existingClips: SavedClipRecord[],
  excludeDirs: string[] = [],
): T[] {
  const existingPaths = new Set<string>();
  const existingNames = new Set<string>();
  const cleanCopyPaths = new Set<string>();

  for (const clip of existingClips) {
    if (clip.filePath) existingPaths.add(normalizePathKey(clip.filePath));
    if (clip.fileName) existingNames.add(normalizeNameKey(clip.fileName));
    if (clip.cleanCopyPath) cleanCopyPaths.add(normalizePathKey(clip.cleanCopyPath));
  }

  const seenBatchPaths = new Set<string>();
  const seenBatchNames = new Set<string>();
  const unique: T[] = [];

  for (const entry of scanned) {
    const pathKey = normalizePathKey(entry.filePath);
    const nameKey = normalizeNameKey(entry.fileName);

    if (cleanCopyPaths.has(pathKey)) continue;
    if (excludeDirs.some((dir) => dir && isPathInsideDir(entry.filePath, dir))) continue;
    if (existingPaths.has(pathKey) || existingNames.has(nameKey)) continue;
    if (seenBatchPaths.has(pathKey) || seenBatchNames.has(nameKey)) continue;

    seenBatchPaths.add(pathKey);
    seenBatchNames.add(nameKey);
    unique.push(entry);
  }

  return unique;
}
