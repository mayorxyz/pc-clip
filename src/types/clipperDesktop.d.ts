import type {
  BrandPreset,
  BulkBatchState,
  CachedTranscript,
  CaptionEditorExportRequest,
  CaptionEditorExportResult,
  CaptionEditorProgressEvent,
  CaptionEditorTranscribeRequest,
  CaptionEditorTranscribeResult,
  CaptionPreset,
  CaptionProject,
  CleanCopiesStats,
} from '../captions/types';
import type {
  AudioExtractRequest,
  AudioExtractResult,
  AudioProgressEvent,
  CaptionExtractRequest,
  CaptionExtractResult,
  CaptionProgressEvent,
  DesktopCutJobPayload,
  DesktopJobProgress,
  DesktopJobResult,
  DesktopProbeResult,
  DiskSpaceCheckResult,
  EncoderProbeResult,
  ProxyProgressEvent,
  ScannedDiskFile,
} from '../../electron/types';

export interface ClipperDesktopAPI {
  readonly isElectron: true;
  readonly platform: NodeJS.Platform;
  dialogs: {
    openFiles: () => Promise<string[]>;
    openFolder: () => Promise<string | null>;
  };
  files: {
    getPathForFile: (file: File) => string;
    getMediaUrl: (filePath: string) => string;
    scanFolder: (folderPath: string, includeSubfolders: boolean) => Promise<ScannedDiskFile[]>;
    statFiles: (
      paths: string[],
    ) => Promise<Array<{ filePath: string; exists: boolean; sizeBytes: number; lastModified: number }>>;
    outputExists: (outputDir: string, fileName: string) => Promise<boolean>;
    renameFile: (
      oldPath: string,
      newBaseName: string,
    ) => Promise<{ ok: boolean; newPath?: string; fileName?: string; error?: string }>;
    deleteFile: (filePath: string) => Promise<boolean>;
    revealInFolder: (filePath: string) => Promise<void>;
    openPath: (targetPath: string) => Promise<string>;
  };
  ffmpeg: {
    probe: (filePath: string) => Promise<DesktopProbeResult>;
    generateThumbnail: (
      filePath: string,
      durationHint?: number,
      isHdr?: boolean,
    ) => Promise<string | undefined>;
    ensureProxy: (
      filePath: string,
      durationHint: number,
      isHdr: boolean,
    ) => Promise<string | null>;
    cancelProxy: (filePath: string) => Promise<void>;
    onProxyProgress: (cb: (evt: ProxyProgressEvent) => void) => () => void;
    detectEncoders: (forceRefresh?: boolean) => Promise<EncoderProbeResult>;
    checkDiskSpace: (
      outputDir: string,
      estimatedBytes: number,
      includeMergeTemp: boolean,
    ) => Promise<DiskSpaceCheckResult>;
    runJob: (payload: DesktopCutJobPayload) => Promise<DesktopJobResult>;
    cancelJob: (jobId?: string) => Promise<void>;
    onJobProgress: (cb: (evt: DesktopJobProgress) => void) => () => void;
  };
  audio: {
    extract: (payload: AudioExtractRequest) => Promise<AudioExtractResult>;
    cancel: (jobId?: string) => Promise<void>;
    onProgress: (cb: (evt: AudioProgressEvent) => void) => () => void;
  };
  captions: {
    extract: (payload: CaptionExtractRequest) => Promise<CaptionExtractResult>;
    cancel: (jobId?: string) => Promise<void>;
    onProgress: (cb: (evt: CaptionProgressEvent) => void) => () => void;
  };
  captionEditor: {
    getCachedTranscript: (
      filePath: string,
      language: 'auto' | 'en',
    ) => Promise<CachedTranscript | null>;
    transcribe: (
      payload: CaptionEditorTranscribeRequest,
    ) => Promise<CaptionEditorTranscribeResult>;
    exportVideo: (
      payload: CaptionEditorExportRequest,
    ) => Promise<CaptionEditorExportResult>;
    cancel: (jobId?: string) => Promise<void>;
    importSrt: () => Promise<{
      filePath: string;
      fileName: string;
      content: string;
      error?: string;
    } | null>;
    saveSrt: (
      defaultDir: string,
      defaultBaseName: string,
      content: string,
    ) => Promise<{ ok: boolean; cancelled?: boolean; filePath?: string; fileName?: string; error?: string }>;
    loadPresets: () => Promise<CaptionPreset[]>;
    savePresets: (presets: CaptionPreset[]) => Promise<void>;
    importLogo: () => Promise<{
      logoPath?: string;
      logoFileName?: string;
      error?: string;
    } | null>;
    loadBrandPresets: () => Promise<BrandPreset[]>;
    saveBrandPresets: (presets: BrandPreset[]) => Promise<void>;
    loadBatch: () => Promise<BulkBatchState | null>;
    saveBatch: (batch: BulkBatchState) => Promise<void>;
    saveProject: (clipId: string, project: CaptionProject) => Promise<boolean>;
    loadProject: (clipId: string) => Promise<CaptionProject | null>;
    deleteProject: (clipId: string) => Promise<boolean>;
    copyCleanClip: (
      sourcePath: string,
      clipId: string,
    ) => Promise<{ ok: boolean; cleanCopyPath?: string; sizeBytes?: number; createdAt?: number; error?: string }>;
    getCleanCopiesStats: () => Promise<CleanCopiesStats>;
    deleteCleanCopy: (
      cleanCopyPath: string,
    ) => Promise<{ ok: boolean; deletedBytes: number; error?: string }>;
    deleteAllCleanCopies: () => Promise<{ ok: boolean; deletedPaths: string[]; deletedBytes: number }>;
    pruneCleanCopies: (
      maxAgeDays: number,
    ) => Promise<{ ok: boolean; deletedPaths: string[]; deletedBytes: number }>;
    onProgress: (cb: (evt: CaptionEditorProgressEvent) => void) => () => void;
  };
  storage: {
    getDefaultPaths: () => Promise<{
      videosDir: string;
      defaultOutputDir: string;
      appDataDir: string;
      logsDir: string;
      cleanCopiesDir?: string;
    }>;
    loadSettings: () => Promise<Record<string, unknown> | null>;
    saveSettings: (settings: unknown) => Promise<void>;
    loadLibrary: () => Promise<unknown[]>;
    saveLibrary: (clips: unknown[]) => Promise<void>;
    loadQueue: () => Promise<unknown[]>;
    saveQueue: (jobs: unknown[]) => Promise<void>;
    clearCache: () => Promise<void>;
  };
  app: {
    setTheme: (theme: 'light' | 'dark') => void;
  };
}

declare global {
  interface Window {
    clipperDesktop?: ClipperDesktopAPI;
  }
}

export {};
