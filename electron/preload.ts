import { contextBridge, ipcRenderer, webUtils } from 'electron';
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
} from '../src/captions/types';
import {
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
} from './types';

function pathToMediaUrlClient(filePath: string): string {
  const clean = filePath.startsWith('\\\\?\\UNC\\')
    ? `\\\\${filePath.slice(8)}`
    : filePath.startsWith('\\\\?\\')
      ? filePath.slice(4)
      : filePath;
  const params = new URLSearchParams({ path: clean });
  return `clipper-media://local?${params.toString()}`;
}

export const clipperDesktopBridge = {
  isElectron: true as const,
  platform: process.platform,

  dialogs: {
    openFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:open-files'),
    openFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:open-folder'),
  },

  files: {
    getPathForFile: (file: File): string => webUtils.getPathForFile(file),
    getMediaUrl: (filePath: string): string => pathToMediaUrlClient(filePath),
    scanFolder: (folderPath: string, includeSubfolders: boolean): Promise<ScannedDiskFile[]> =>
      ipcRenderer.invoke('fs:scan-folder', folderPath, includeSubfolders),
    statFiles: (
      paths: string[],
    ): Promise<Array<{ filePath: string; exists: boolean; sizeBytes: number; lastModified: number }>> =>
      ipcRenderer.invoke('fs:stat-files', paths),
    outputExists: (outputDir: string, fileName: string): Promise<boolean> =>
      ipcRenderer.invoke('fs:output-exists', outputDir, fileName),
    renameFile: (
      oldPath: string,
      newBaseName: string,
    ): Promise<{ ok: boolean; newPath?: string; fileName?: string; error?: string }> =>
      ipcRenderer.invoke('fs:rename-file', oldPath, newBaseName),
    deleteFile: (filePath: string): Promise<boolean> =>
      ipcRenderer.invoke('fs:delete-file', filePath),
    revealInFolder: (filePath: string): Promise<void> =>
      ipcRenderer.invoke('shell:reveal-in-folder', filePath),
    openPath: (targetPath: string): Promise<string> =>
      ipcRenderer.invoke('shell:open-path', targetPath),
  },

  ffmpeg: {
    probe: (filePath: string): Promise<DesktopProbeResult> =>
      ipcRenderer.invoke('ffmpeg:probe', filePath),
    generateThumbnail: (
      filePath: string,
      durationHint?: number,
      isHdr?: boolean,
    ): Promise<string | undefined> =>
      ipcRenderer.invoke('ffmpeg:thumbnail', filePath, durationHint, isHdr),
    ensureProxy: (
      filePath: string,
      durationHint: number,
      isHdr: boolean,
    ): Promise<string | null> =>
      ipcRenderer.invoke('ffmpeg:ensure-proxy', filePath, durationHint, isHdr),
    cancelProxy: (filePath: string): Promise<void> =>
      ipcRenderer.invoke('ffmpeg:cancel-proxy', filePath),
    onProxyProgress: (cb: (evt: ProxyProgressEvent) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: ProxyProgressEvent) => {
        cb(payload);
      };
      ipcRenderer.on('ffmpeg:proxy-progress', handler);
      return () => {
        ipcRenderer.removeListener('ffmpeg:proxy-progress', handler);
      };
    },
    detectEncoders: (forceRefresh?: boolean): Promise<EncoderProbeResult> =>
      ipcRenderer.invoke('ffmpeg:detect-encoders', forceRefresh),
    checkDiskSpace: (
      outputDir: string,
      estimatedBytes: number,
      includeMergeTemp: boolean,
    ): Promise<DiskSpaceCheckResult> =>
      ipcRenderer.invoke('ffmpeg:check-disk', outputDir, estimatedBytes, includeMergeTemp),
    runJob: (payload: DesktopCutJobPayload): Promise<DesktopJobResult> =>
      ipcRenderer.invoke('ffmpeg:run-job', payload),
    cancelJob: (jobId?: string): Promise<void> =>
      ipcRenderer.invoke('ffmpeg:cancel-job', jobId),
    onJobProgress: (cb: (evt: DesktopJobProgress) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: DesktopJobProgress) => {
        cb(payload);
      };
      ipcRenderer.on('ffmpeg:job-progress', handler);
      return () => {
        ipcRenderer.removeListener('ffmpeg:job-progress', handler);
      };
    },
  },

  audio: {
    extract: (payload: AudioExtractRequest): Promise<AudioExtractResult> =>
      ipcRenderer.invoke('audio:extract', payload),
    cancel: (jobId?: string): Promise<void> =>
      ipcRenderer.invoke('audio:cancel', jobId),
    onProgress: (cb: (evt: AudioProgressEvent) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: AudioProgressEvent) => {
        cb(payload);
      };
      ipcRenderer.on('audio:progress', handler);
      return () => {
        ipcRenderer.removeListener('audio:progress', handler);
      };
    },
  },

  captions: {
    extract: (payload: CaptionExtractRequest): Promise<CaptionExtractResult> =>
      ipcRenderer.invoke('captions:extract', payload),
    cancel: (jobId?: string): Promise<void> =>
      ipcRenderer.invoke('captions:cancel', jobId),
    onProgress: (cb: (evt: CaptionProgressEvent) => void): (() => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: CaptionProgressEvent) => {
        cb(payload);
      };
      ipcRenderer.on('captions:progress', handler);
      return () => {
        ipcRenderer.removeListener('captions:progress', handler);
      };
    },
  },

  captionEditor: {
    getCachedTranscript: (
      filePath: string,
      language: 'auto' | 'en',
    ): Promise<CachedTranscript | null> =>
      ipcRenderer.invoke('captions-editor:get-cached-transcript', filePath, language),
    transcribe: (
      payload: CaptionEditorTranscribeRequest,
    ): Promise<CaptionEditorTranscribeResult> =>
      ipcRenderer.invoke('captions-editor:transcribe', payload),
    exportVideo: (
      payload: CaptionEditorExportRequest,
    ): Promise<CaptionEditorExportResult> =>
      ipcRenderer.invoke('captions-editor:export-video', payload),
    cancel: (jobId?: string): Promise<void> =>
      ipcRenderer.invoke('captions-editor:cancel', jobId),
    importSrt: (): Promise<{
      filePath: string;
      fileName: string;
      content: string;
      error?: string;
    } | null> => ipcRenderer.invoke('captions-editor:import-srt'),
    saveSrt: (
      defaultDir: string,
      defaultBaseName: string,
      content: string,
    ): Promise<{ ok: boolean; cancelled?: boolean; filePath?: string; fileName?: string; error?: string }> =>
      ipcRenderer.invoke('captions-editor:save-srt', defaultDir, defaultBaseName, content),
    loadPresets: (): Promise<CaptionPreset[]> =>
      ipcRenderer.invoke('captions-editor:load-presets'),
    savePresets: (presets: CaptionPreset[]): Promise<void> =>
      ipcRenderer.invoke('captions-editor:save-presets', presets),
    importLogo: (): Promise<{
      logoPath?: string;
      logoFileName?: string;
      error?: string;
    } | null> => ipcRenderer.invoke('captions-editor:import-logo'),
    loadBrandPresets: (): Promise<BrandPreset[]> =>
      ipcRenderer.invoke('captions-editor:load-brand-presets'),
    saveBrandPresets: (presets: BrandPreset[]): Promise<void> =>
      ipcRenderer.invoke('captions-editor:save-brand-presets', presets),
    loadBatch: (): Promise<BulkBatchState | null> =>
      ipcRenderer.invoke('captions-editor:load-batch'),
    saveBatch: (batch: BulkBatchState): Promise<void> =>
      ipcRenderer.invoke('captions-editor:save-batch', batch),
    saveProject: (clipId: string, project: CaptionProject): Promise<boolean> =>
      ipcRenderer.invoke('captions-editor:save-project', clipId, project),
    loadProject: (clipId: string): Promise<CaptionProject | null> =>
      ipcRenderer.invoke('captions-editor:load-project', clipId),
    deleteProject: (clipId: string): Promise<boolean> =>
      ipcRenderer.invoke('captions-editor:delete-project', clipId),
    copyCleanClip: (
      sourcePath: string,
      clipId: string,
    ): Promise<{ ok: boolean; cleanCopyPath?: string; sizeBytes?: number; createdAt?: number; error?: string }> =>
      ipcRenderer.invoke('captions-editor:copy-clean-clip', sourcePath, clipId),
    getCleanCopiesStats: (): Promise<CleanCopiesStats> =>
      ipcRenderer.invoke('captions-editor:get-clean-copies-stats'),
    deleteCleanCopy: (
      cleanCopyPath: string,
    ): Promise<{ ok: boolean; deletedBytes: number; error?: string }> =>
      ipcRenderer.invoke('captions-editor:delete-clean-copy', cleanCopyPath),
    deleteAllCleanCopies: (): Promise<{ ok: boolean; deletedPaths: string[]; deletedBytes: number }> =>
      ipcRenderer.invoke('captions-editor:delete-all-clean-copies'),
    pruneCleanCopies: (
      maxAgeDays: number,
    ): Promise<{ ok: boolean; deletedPaths: string[]; deletedBytes: number }> =>
      ipcRenderer.invoke('captions-editor:prune-clean-copies', maxAgeDays),
    onProgress: (cb: (evt: CaptionEditorProgressEvent) => void): (() => void) => {
      const handler = (
        _event: Electron.IpcRendererEvent,
        payload: CaptionEditorProgressEvent,
      ) => {
        cb(payload);
      };
      ipcRenderer.on('captions-editor:progress', handler);
      return () => {
        ipcRenderer.removeListener('captions-editor:progress', handler);
      };
    },
  },

  storage: {
    getDefaultPaths: (): Promise<{
      videosDir: string;
      defaultOutputDir: string;
      appDataDir: string;
      logsDir: string;
    }> => ipcRenderer.invoke('storage:get-default-paths'),
    loadSettings: (): Promise<Record<string, unknown> | null> =>
      ipcRenderer.invoke('storage:load-settings'),
    saveSettings: (settings: unknown): Promise<void> =>
      ipcRenderer.invoke('storage:save-settings', settings),
    loadLibrary: (): Promise<unknown[]> => ipcRenderer.invoke('storage:load-library'),
    saveLibrary: (clips: unknown[]): Promise<void> =>
      ipcRenderer.invoke('storage:save-library', clips),
    loadQueue: (): Promise<unknown[]> => ipcRenderer.invoke('storage:load-queue'),
    saveQueue: (jobs: unknown[]): Promise<void> =>
      ipcRenderer.invoke('storage:save-queue', jobs),
    clearCache: (): Promise<void> => ipcRenderer.invoke('storage:clear-cache'),
  },

  app: {
    setTheme: (theme: 'light' | 'dark'): void => {
      ipcRenderer.send('app:set-theme', theme);
    },
  },
};

contextBridge.exposeInMainWorld('clipperDesktop', clipperDesktopBridge);
