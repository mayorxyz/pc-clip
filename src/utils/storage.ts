import { CutLayout, CutModeSetting, FitModeSetting, ResolvedCutMode } from '../engine';
import { QueueJobStatus } from '../types/app';
import { RatioId } from './configLoader';
import { SELECTION_MODE_THRESHOLDS } from './selectionMode';

export type LibraryViewMode = 'grid' | 'list' | 'compact' | 'large';
export type LibrarySortOption =
  | 'newest'
  | 'oldest'
  | 'name-asc'
  | 'name-desc'
  | 'duration-desc'
  | 'duration-asc'
  | 'size-desc'
  | 'size-asc';

export type NameClashBehavior = 'skip' | 'ask' | 'rename';
export type QualityPreset = 'draft' | 'balanced' | 'high' | 'custom';
export type EncoderPreset = 'ultrafast' | 'superfast' | 'veryfast' | 'fast' | 'medium';
export type HardwareAccelSetting = 'auto' | 'cpu';

export interface AppSettings {
  // Output
  filenamePattern: string;
  nameClashBehavior: NameClashBehavior;
  autoSaveOutput: boolean;
  outputFolderPath: string;
  // Sources
  savedVideosFolder: string;
  scanVideosOnStartup: boolean;
  includeSubfoldersDefault: boolean;
  // Defaults
  defaultLayout: CutLayout;
  defaultMode: CutModeSetting;
  defaultFitMode: FitModeSetting;
  // Video
  qualityPreset: QualityPreset;
  crf: number;
  encoderPreset: EncoderPreset;
  fps: 'keep' | 24 | 30 | 60;
  hardwareAcceleration: HardwareAccelSetting;
  container: 'mp4';
  // Audio
  audioMode: 'keep' | 'mute';
  audioBitrate: '96k' | '128k' | '192k' | '320k';
  // Queue
  queueConcurrency: number;
  autoClearDays: number;
  autoRetryFailed: number;
  // Library
  libraryDefaultView: LibraryViewMode;
  libraryDefaultSort: LibrarySortOption;
  thumbnailSize: 'sm' | 'md' | 'lg';
  // Interface
  theme: 'light' | 'dark';
  confirmBeforeDelete: boolean;
  notifyOnFinish: boolean;
  reducedMotion: boolean;
  // Storage & Engine
  fileSizeWarningMB: number;
  bulkThreshold: number;
  cleanCopyAutoDeleteDays: 0 | 7 | 30 | 90;
}

export interface SavedClipRecord {
  id: string;
  name: string;
  fileName: string;
  filePath?: string;
  sourceName: string;
  durationSeconds: number;
  layout: CutLayout;
  mode: ResolvedCutMode;
  sizeBytes: number;
  width: number;
  height: number;
  createdAt: number;
  blob?: Blob;
  thumbnailDataUrl?: string;
  fromFolderScan?: boolean;
  missing?: boolean;
  isHdr?: boolean;
  captionProjectId?: string;
  cleanCopyPath?: string;
  cleanCopySizeBytes?: number;
  cleanCopyCreatedAt?: number;
  cleanCopyDeleted?: boolean;
  captionStatus?: 'none' | 'pending' | 'captioned' | 'failed';
  captionError?: string;
  captionPresetId?: string | null;
  brandPresetId?: string | null;
  captionTitle?: string;
  /** Stable ID linking a clip and its captioned exports into one Library group (never filename-based). */
  groupId?: string;
  /** Explicit version type for Library grouping and filtering. */
  versionKind?: 'clean' | 'captioned';
  /** Sequential captioned version number within the group (1, 2, 3...). */
  versionNumber?: number;
}

export interface PersistedJobRecord {
  id: string;
  batchId?: string;
  sourceId: string;
  sourcePath: string;
  outputName: string;
  sourceName: string;
  layout: CutLayout;
  mode: ResolvedCutMode;
  requestedMode?: CutModeSetting;
  fitMode: FitModeSetting;
  segments: Array<{ start: number; end: number }>;
  parts?: Array<{ sourceId: string; sourcePath: string; start: number; end: number }>;
  segmentsCount: number;
  totalDuration: number;
  status: QueueJobStatus;
  error?: string;
  logPath?: string;
  encoderUsed?: string;
  retriedOnCpu?: boolean;
  savedClipId?: string;
  resultFileName?: string;
  resultOutputPath?: string;
  resultSizeBytes?: number;
  savedMethod?: 'folder' | 'download' | 'disk';
  retryCount?: number;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  addCaptions?: boolean;
  captionPresetId?: string | null;
  brandPresetId?: string | null;
  title?: string;
}

const SETTINGS_KEY = 'clipper_settings_v3';
const LAST_VIEW_KEY = 'clipper_library_last_view';
const DB_NAME = 'clipper_storage_v3';
const DB_VERSION = 1;
const CLIPS_STORE = 'clips';
const JOBS_STORE = 'jobs_history';
const HANDLES_STORE = 'handles';
const OUTPUT_DIR_KEY = 'output_dir';

export const DEFAULT_SETTINGS: AppSettings = {
  filenamePattern: '{source}_{n}_{ratio}_{date}',
  nameClashBehavior: 'rename',
  autoSaveOutput: true,
  outputFolderPath: '',
  savedVideosFolder: 'Videos',
  scanVideosOnStartup: true,
  includeSubfoldersDefault: true,
  defaultLayout: 'original',
  defaultMode: 'auto',
  defaultFitMode: 'auto',
  qualityPreset: 'balanced',
  crf: 23,
  encoderPreset: 'veryfast',
  fps: 'keep',
  hardwareAcceleration: 'auto',
  container: 'mp4',
  audioMode: 'keep',
  audioBitrate: '128k',
  queueConcurrency: 1,
  autoClearDays: 0,
  autoRetryFailed: 0,
  libraryDefaultView: 'grid',
  libraryDefaultSort: 'newest',
  thumbnailSize: 'md',
  theme: 'light',
  confirmBeforeDelete: true,
  notifyOnFinish: false,
  reducedMotion: false,
  fileSizeWarningMB: 2000,
  bulkThreshold: SELECTION_MODE_THRESHOLDS.bulkMin,
  cleanCopyAutoDeleteDays: 0,
};

const VALID_RATIOS = new Set<string>([
  'original',
  '9:16',
  '16:9',
  '1:1',
  '4:3',
  '3:4',
  '5.8in',
  '2:1',
  '2.35:1',
  '1.85:1',
]);

export function sanitizeSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS };
  const rawClash = (raw as { nameClashBehavior?: string }).nameClashBehavior;
  const rawFit = (raw as { defaultFitMode?: string }).defaultFitMode;

  return {
    filenamePattern:
      typeof raw.filenamePattern === 'string' && raw.filenamePattern.trim()
        ? raw.filenamePattern
        : DEFAULT_SETTINGS.filenamePattern,
    nameClashBehavior:
      rawClash === 'skip' || rawClash === 'ask' || rawClash === 'rename'
        ? rawClash
        : rawClash === 'overwrite'
          ? 'rename'
          : DEFAULT_SETTINGS.nameClashBehavior,
    autoSaveOutput:
      typeof raw.autoSaveOutput === 'boolean' ? raw.autoSaveOutput : DEFAULT_SETTINGS.autoSaveOutput,
    outputFolderPath:
      typeof raw.outputFolderPath === 'string' ? raw.outputFolderPath.trim() : '',
    savedVideosFolder:
      typeof raw.savedVideosFolder === 'string' && raw.savedVideosFolder.trim()
        ? raw.savedVideosFolder.trim()
        : DEFAULT_SETTINGS.savedVideosFolder,
    scanVideosOnStartup:
      typeof raw.scanVideosOnStartup === 'boolean'
        ? raw.scanVideosOnStartup
        : DEFAULT_SETTINGS.scanVideosOnStartup,
    includeSubfoldersDefault:
      typeof raw.includeSubfoldersDefault === 'boolean'
        ? raw.includeSubfoldersDefault
        : DEFAULT_SETTINGS.includeSubfoldersDefault,
    defaultLayout:
      typeof raw.defaultLayout === 'string' && VALID_RATIOS.has(raw.defaultLayout)
        ? (raw.defaultLayout as RatioId)
        : DEFAULT_SETTINGS.defaultLayout,
    defaultMode:
      raw.defaultMode === 'auto' || raw.defaultMode === 'fast' || raw.defaultMode === 'exact'
        ? raw.defaultMode
        : DEFAULT_SETTINGS.defaultMode,
    defaultFitMode:
      rawFit === 'auto' || rawFit === 'none' || rawFit === 'blur-pad' || rawFit === 'letterbox'
        ? rawFit
        : rawFit === 'crop-fill' || rawFit === 'stretch'
          ? 'none'
          : DEFAULT_SETTINGS.defaultFitMode,
    qualityPreset:
      raw.qualityPreset === 'draft' ||
      raw.qualityPreset === 'balanced' ||
      raw.qualityPreset === 'high' ||
      raw.qualityPreset === 'custom'
        ? raw.qualityPreset
        : DEFAULT_SETTINGS.qualityPreset,
    crf:
      typeof raw.crf === 'number' && Number.isFinite(raw.crf)
        ? Math.min(35, Math.max(14, Math.round(raw.crf)))
        : DEFAULT_SETTINGS.crf,
    encoderPreset:
      raw.encoderPreset === 'ultrafast' ||
      raw.encoderPreset === 'superfast' ||
      raw.encoderPreset === 'veryfast' ||
      raw.encoderPreset === 'fast' ||
      raw.encoderPreset === 'medium'
        ? raw.encoderPreset
        : DEFAULT_SETTINGS.encoderPreset,
    fps:
      raw.fps === 'keep' || raw.fps === 24 || raw.fps === 30 || raw.fps === 60
        ? raw.fps
        : DEFAULT_SETTINGS.fps,
    hardwareAcceleration:
      raw.hardwareAcceleration === 'cpu' || raw.hardwareAcceleration === 'auto'
        ? raw.hardwareAcceleration
        : DEFAULT_SETTINGS.hardwareAcceleration,
    container: 'mp4',
    audioMode:
      raw.audioMode === 'keep' || raw.audioMode === 'mute'
        ? raw.audioMode
        : DEFAULT_SETTINGS.audioMode,
    audioBitrate:
      raw.audioBitrate === '96k' ||
      raw.audioBitrate === '128k' ||
      raw.audioBitrate === '192k' ||
      raw.audioBitrate === '320k'
        ? raw.audioBitrate
        : DEFAULT_SETTINGS.audioBitrate,
    queueConcurrency:
      typeof raw.queueConcurrency === 'number' && Number.isFinite(raw.queueConcurrency)
        ? Math.min(4, Math.max(1, Math.round(raw.queueConcurrency)))
        : DEFAULT_SETTINGS.queueConcurrency,
    autoClearDays:
      typeof raw.autoClearDays === 'number' && Number.isFinite(raw.autoClearDays)
        ? Math.min(90, Math.max(0, Math.round(raw.autoClearDays)))
        : DEFAULT_SETTINGS.autoClearDays,
    autoRetryFailed:
      typeof raw.autoRetryFailed === 'number' && Number.isFinite(raw.autoRetryFailed)
        ? Math.min(3, Math.max(0, Math.round(raw.autoRetryFailed)))
        : DEFAULT_SETTINGS.autoRetryFailed,
    libraryDefaultView:
      raw.libraryDefaultView === 'grid' ||
      raw.libraryDefaultView === 'list' ||
      raw.libraryDefaultView === 'compact' ||
      raw.libraryDefaultView === 'large'
        ? raw.libraryDefaultView
        : DEFAULT_SETTINGS.libraryDefaultView,
    libraryDefaultSort:
      raw.libraryDefaultSort === 'newest' ||
      raw.libraryDefaultSort === 'oldest' ||
      raw.libraryDefaultSort === 'name-asc' ||
      raw.libraryDefaultSort === 'name-desc' ||
      raw.libraryDefaultSort === 'duration-desc' ||
      raw.libraryDefaultSort === 'duration-asc' ||
      raw.libraryDefaultSort === 'size-desc' ||
      raw.libraryDefaultSort === 'size-asc'
        ? raw.libraryDefaultSort
        : DEFAULT_SETTINGS.libraryDefaultSort,
    thumbnailSize:
      raw.thumbnailSize === 'sm' || raw.thumbnailSize === 'md' || raw.thumbnailSize === 'lg'
        ? raw.thumbnailSize
        : DEFAULT_SETTINGS.thumbnailSize,
    theme: raw.theme === 'dark' || raw.theme === 'light' ? raw.theme : DEFAULT_SETTINGS.theme,
    confirmBeforeDelete:
      typeof raw.confirmBeforeDelete === 'boolean'
        ? raw.confirmBeforeDelete
        : DEFAULT_SETTINGS.confirmBeforeDelete,
    notifyOnFinish:
      typeof raw.notifyOnFinish === 'boolean' ? raw.notifyOnFinish : DEFAULT_SETTINGS.notifyOnFinish,
    reducedMotion:
      typeof raw.reducedMotion === 'boolean' ? raw.reducedMotion : DEFAULT_SETTINGS.reducedMotion,
    fileSizeWarningMB:
      typeof raw.fileSizeWarningMB === 'number' && Number.isFinite(raw.fileSizeWarningMB)
        ? Math.min(10000, Math.max(100, Math.round(raw.fileSizeWarningMB)))
        : DEFAULT_SETTINGS.fileSizeWarningMB,
    bulkThreshold:
      typeof raw.bulkThreshold === 'number' && Number.isFinite(raw.bulkThreshold)
        ? Math.min(100, Math.max(3, Math.round(raw.bulkThreshold)))
        : DEFAULT_SETTINGS.bulkThreshold,
    cleanCopyAutoDeleteDays:
      raw.cleanCopyAutoDeleteDays === 7 ||
      raw.cleanCopyAutoDeleteDays === 30 ||
      raw.cleanCopyAutoDeleteDays === 90
        ? raw.cleanCopyAutoDeleteDays
        : 0,
  };
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return sanitizeSettings(JSON.parse(raw) as Partial<AppSettings>);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    void window.clipperDesktop.storage.saveSettings(settings);
  }
}

export async function loadSettingsAsync(): Promise<AppSettings> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    try {
      const disk = await window.clipperDesktop.storage.loadSettings();
      if (disk) {
        const sanitized = sanitizeSettings(disk as Partial<AppSettings>);
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(sanitized));
        } catch {
          // ignore
        }
        return sanitized;
      }
    } catch {
      // fallback
    }
  }
  return loadSettings();
}

export function loadLastLibraryView(fallback: LibraryViewMode): LibraryViewMode {
  try {
    const val = localStorage.getItem(LAST_VIEW_KEY);
    if (val === 'grid' || val === 'list' || val === 'compact' || val === 'large') {
      return val;
    }
  } catch {
    // ignore
  }
  return fallback;
}

export function saveLastLibraryView(view: LibraryViewMode): void {
  try {
    localStorage.setItem(LAST_VIEW_KEY, view);
  } catch {
    // ignore
  }
}

export function sanitizeWindowsToken(raw: string, fallback = 'clip'): string {
  const cleaned = raw
    .replace(/\.[^.]+$/, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  return cleaned || fallback;
}

export function formatFilenameFromPattern(
  pattern: string,
  params: {
    sourceName: string;
    clipName: string;
    index: number;
    layout: CutLayout;
    mode: string;
    startSeconds?: number;
  },
): string {
  const sourceBase = sanitizeWindowsToken(params.sourceName, 'video');
  const clipBase = sanitizeWindowsToken(params.clipName, 'clip');
  const ratioToken = params.layout === 'original' ? 'orig' : params.layout.replace(':', 'x');
  const dateToken = new Date().toISOString().slice(0, 10);
  const indexToken = String(params.index).padStart(2, '0');
  const startSec = Math.max(0, Math.floor(params.startSeconds ?? 0));
  const startToken = `${String(Math.floor(startSec / 60)).padStart(2, '0')}m${String(startSec % 60).padStart(2, '0')}s`;

  const built = (pattern || '{source}_{n}_{ratio}_{date}')
    .replace(/\{source\}/gi, sourceBase)
    .replace(/\{name\}/gi, clipBase)
    .replace(/\{n\}/gi, indexToken)
    .replace(/\{index\}/gi, indexToken)
    .replace(/\{start\}/gi, startToken)
    .replace(/\{ratio\}/gi, ratioToken)
    .replace(/\{layout\}/gi, ratioToken)
    .replace(/\{mode\}/gi, params.mode)
    .replace(/\{date\}/gi, dateToken)
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();

  return built || clipBase;
}

function serializeClipForDisk(clip: SavedClipRecord): Omit<SavedClipRecord, 'blob'> {
  const { blob: _blob, ...rest } = clip;
  return rest;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CLIPS_STORE)) {
        db.createObjectStore(CLIPS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(JOBS_STORE)) {
        db.createObjectStore(JOBS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(HANDLES_STORE)) {
        db.createObjectStore(HANDLES_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllSavedClips(): Promise<SavedClipRecord[]> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    try {
      const list = (await window.clipperDesktop.storage.loadLibrary()) as SavedClipRecord[];
      list.sort((a, b) => b.createdAt - a.createdAt);
      return list;
    } catch {
      return [];
    }
  }
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CLIPS_STORE, 'readonly');
      const req = tx.objectStore(CLIPS_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as SavedClipRecord[]) || [];
        list.sort((a, b) => b.createdAt - a.createdAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveClipRecord(clip: SavedClipRecord): Promise<void> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    const existing = await getAllSavedClips();
    const cleaned = serializeClipForDisk(clip);
    const next = [cleaned, ...existing.filter((c) => c.id !== clip.id)];
    next.sort((a, b) => b.createdAt - a.createdAt);
    await window.clipperDesktop.storage.saveLibrary(next);
    return;
  }
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CLIPS_STORE, 'readwrite');
    tx.objectStore(CLIPS_STORE).put(clip);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveAllClipsDesktop(clips: SavedClipRecord[]): Promise<void> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    await window.clipperDesktop.storage.saveLibrary(clips.map(serializeClipForDisk));
  }
}

export async function deleteClipRecord(id: string): Promise<void> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    const existing = await getAllSavedClips();
    await window.clipperDesktop.storage.saveLibrary(
      existing.filter((c) => c.id !== id).map(serializeClipForDisk),
    );
    return;
  }
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CLIPS_STORE, 'readwrite');
    tx.objectStore(CLIPS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAllJobRecords(): Promise<PersistedJobRecord[]> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    try {
      const list = (await window.clipperDesktop.storage.loadQueue()) as PersistedJobRecord[];
      list.sort((a, b) => b.createdAt - a.createdAt);
      return list;
    } catch {
      return [];
    }
  }
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(JOBS_STORE, 'readonly');
      const req = tx.objectStore(JOBS_STORE).getAll();
      req.onsuccess = () => {
        const list = (req.result as PersistedJobRecord[]) || [];
        list.sort((a, b) => b.createdAt - a.createdAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveJobRecord(job: PersistedJobRecord): Promise<void> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    const existing = await getAllJobRecords();
    const next = [job, ...existing.filter((j) => j.id !== job.id)];
    next.sort((a, b) => b.createdAt - a.createdAt);
    await window.clipperDesktop.storage.saveQueue(next);
    return;
  }
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(JOBS_STORE, 'readwrite');
    tx.objectStore(JOBS_STORE).put(job);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveManyJobRecords(jobs: PersistedJobRecord[]): Promise<void> {
  if (jobs.length === 0) return;
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    const existing = await getAllJobRecords();
    const replaceIds = new Set(jobs.map((j) => j.id));
    const next = [...jobs, ...existing.filter((j) => !replaceIds.has(j.id))];
    next.sort((a, b) => b.createdAt - a.createdAt);
    await window.clipperDesktop.storage.saveQueue(next);
    return;
  }
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(JOBS_STORE, 'readwrite');
    const store = tx.objectStore(JOBS_STORE);
    for (const j of jobs) {
      store.put(j);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteJobRecord(id: string): Promise<void> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    const existing = await getAllJobRecords();
    await window.clipperDesktop.storage.saveQueue(existing.filter((j) => j.id !== id));
    return;
  }
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(JOBS_STORE, 'readwrite');
    tx.objectStore(JOBS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearJobRecordsByFilter(
  predicate: (job: PersistedJobRecord) => boolean,
): Promise<void> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    const existing = await getAllJobRecords();
    await window.clipperDesktop.storage.saveQueue(existing.filter((item) => !predicate(item)));
    return;
  }
  const all = await getAllJobRecords();
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(JOBS_STORE, 'readwrite');
    const store = tx.objectStore(JOBS_STORE);
    for (const item of all) {
      if (predicate(item)) {
        store.delete(item.id);
      }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveOutputDirectoryHandle(
  handle: FileSystemDirectoryHandle | null,
): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(HANDLES_STORE, 'readwrite');
      const store = tx.objectStore(HANDLES_STORE);
      if (handle) {
        store.put(handle, OUTPUT_DIR_KEY);
      } else {
        store.delete(OUTPUT_DIR_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function loadOutputDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(HANDLES_STORE, 'readonly');
      const req = tx.objectStore(HANDLES_STORE).get(OUTPUT_DIR_KEY);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function clearAppCacheStorage(): Promise<void> {
  if (typeof window !== 'undefined' && window.clipperDesktop) {
    await window.clipperDesktop.storage.clearCache();
  }
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([CLIPS_STORE, JOBS_STORE], 'readwrite');
      tx.objectStore(CLIPS_STORE).clear();
      tx.objectStore(JOBS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}
