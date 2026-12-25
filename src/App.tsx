import { useCallback, useEffect, useRef, useState } from 'react';
import type { EncoderProbeResult } from '../electron/types';
import { SidebarNav } from './components/SidebarNav';
import { VideoModal } from './components/VideoModal';
import {
  createCutEngineInstance,
  CutEngine,
  CutEngineError,
  CutJobInput,
  CutLayout,
  ElectronEngine,
  ElectronFileIndex,
  FileIndex,
  getCutEngine,
  getFileIndex,
  IndexedSourceFile,
} from './engine';
import { AudioPage } from './pages/AudioPage';
import { CaptionsPage } from './pages/CaptionsPage';
import { CreatePage } from './pages/CreatePage';
import { LibraryPage } from './pages/LibraryPage';
import { QueuePage } from './pages/QueuePage';
import { SettingsPage } from './pages/SettingsPage';
import { generateAssScript } from './captions/assGenerator';
import { DEFAULT_BRANDING, loadUserBrandPresets } from './captions/branding';
import {
  BUILT_IN_CAPTION_PRESETS,
  DEFAULT_CAPTION_STYLE,
  DEFAULT_TITLE_STYLE,
  loadUserCaptionPresets,
} from './captions/presets';
import type {
  CaptionCue,
  CaptionEditorExportResult,
  CaptionProject,
  CleanCopiesStats,
  TitleOverlay,
} from './captions/types';
import { PageId, QueueJob, SourceVideo } from './types/app';
import { EditableCut, JoinedClipDraft, nextLocalId } from './utils/cutsParser';
import {
  dedupeScannedFiles,
  getNextCaptionVersionNumber,
  normalizePathKey,
  shouldDeleteCaptionProject,
  shouldDeleteCleanCopy,
} from './utils/libraryGroups';
import {
  deleteFileInOutputDirectory,
  getDirectoryPermissionState,
  pickOutputDirectory,
  pickSourceDirectory,
  pickVideoFiles,
  renameFileInOutputDirectory,
  saveClipToOutput,
  scanOutputDirectory,
  verifyDirectoryPermission,
} from './utils/fileSystem';
import { notifyJobComplete } from './utils/sound';
import {
  AppSettings,
  clearAppCacheStorage,
  clearJobRecordsByFilter,
  deleteClipRecord,
  deleteJobRecord,
  getAllJobRecords,
  getAllSavedClips,
  loadOutputDirectoryHandle,
  loadSettings,
  loadSettingsAsync,
  PersistedJobRecord,
  saveAllClipsDesktop,
  saveClipRecord,
  SavedClipRecord,
  saveJobRecord,
  saveManyJobRecords,
  saveOutputDirectoryHandle,
  saveSettings,
} from './utils/storage';
import { generateVideoThumbnail, probeBlobMetadata } from './utils/thumbnails';

interface ActiveModalClip {
  title: string;
  fileName: string;
  blob?: Blob;
  filePath?: string;
  durationSeconds: number;
  layout: string;
  sizeBytes: number;
}

type ResolvedClashAction = 'skip' | 'rename';

interface ClashPromptState {
  fileName: string;
  batchId?: string;
  applyToBatch: boolean;
  resolve: (choice: ResolvedClashAction, applyBatch: boolean) => void;
}

interface DefaultDesktopPaths {
  videosDir: string;
  defaultOutputDir: string;
  appDataDir: string;
  logsDir: string;
  cleanCopiesDir?: string;
}

function inferRatioFromFilename(fileName: string): CutLayout {
  const lower = fileName.toLowerCase();
  const candidates: Array<[string, CutLayout]> = [
    ['9x16', '9:16'],
    ['16x9', '16:9'],
    ['1x1', '1:1'],
    ['4x3', '4:3'],
    ['3x4', '3:4'],
    ['5.8in', '5.8in'],
    ['2.35x1', '2.35:1'],
    ['1.85x1', '1.85:1'],
    ['2x1', '2:1'],
  ];
  for (const [token, layout] of candidates) {
    if (lower.includes(token)) return layout;
  }
  return 'original';
}

function extractFailureLogPath(message: string): string | undefined {
  const m = message.match(/(?:see log:|log:|Log saved:)\s*([^)]+)\)/i);
  return m ? m[1].trim() : undefined;
}

function toPersistedJobRecord(job: QueueJob): PersistedJobRecord {
  const totalDuration = job.cutInput.segments.reduce(
    (s, seg) => s + Math.max(0, seg.end - seg.start),
    0,
  );
  return {
    id: job.id,
    batchId: job.batchId,
    sourceId: job.sourceId,
    sourcePath: job.sourcePath,
    outputName: job.cutInput.outputName,
    sourceName: job.sourceName,
    layout: job.cutInput.layout,
    mode: job.cutInput.mode,
    requestedMode: job.cutInput.requestedMode,
    fitMode: job.cutInput.fitMode ?? 'auto',
    segments: job.cutInput.segments,
    parts: job.cutInput.parts?.map((p) => ({
      sourceId: p.sourceId,
      sourcePath: p.sourcePath,
      start: p.start,
      end: p.end,
    })),
    segmentsCount: job.cutInput.segments.length,
    totalDuration,
    status: job.status,
    error: job.error,
    logPath: job.logPath,
    encoderUsed: job.encoderUsed ?? job.result?.encoderUsed,
    retriedOnCpu: job.retriedOnCpu ?? job.result?.retriedOnCpu,
    savedClipId: job.savedClipId,
    resultFileName: job.result?.fileName,
    resultOutputPath: job.result?.outputPath,
    resultSizeBytes: job.result?.sizeBytes,
    savedMethod: job.savedMethod,
    retryCount: job.retryCount,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    addCaptions: job.cutInput.addCaptions,
    captionPresetId: job.cutInput.captionPresetId,
    brandPresetId: job.cutInput.brandPresetId,
    title: job.cutInput.metadata?.title,
  };
}

function fromPersistedJobRecord(
  rec: PersistedJobRecord,
  sourcesSnapshot: IndexedSourceFile[],
): QueueJob {
  const matchedSource =
    sourcesSnapshot.find((s) => s.id === rec.sourceId) ??
    sourcesSnapshot.find((s) => s.relativePath === rec.sourcePath || s.name === rec.sourceName);

  const normalizedStatus = rec.status === 'running' ? 'failed' : rec.status;
  const stage =
    rec.status === 'running'
      ? 'Interrupted on previous close'
      : rec.status === 'queued'
        ? 'Waiting in queue'
        : rec.status === 'done'
          ? 'Complete'
          : rec.status === 'skipped'
            ? 'Skipped (output already exists)'
            : rec.status === 'cancelled'
              ? 'Cancelled'
              : 'Failed';

  const errorMsg =
    rec.status === 'running'
      ? 'Clipper closed while this job was running. Click Retry to run again cleanly.'
      : rec.error;

  return {
    id: rec.id,
    batchId: rec.batchId,
    sourceId: matchedSource?.id ?? rec.sourceId,
    sourcePath: rec.sourcePath,
    sourceName: rec.sourceName,
    status: normalizedStatus,
    progress: normalizedStatus === 'done' || normalizedStatus === 'skipped' ? 100 : 0,
    stage,
    encoderUsed: rec.encoderUsed,
    retriedOnCpu: rec.retriedOnCpu,
    logPath: rec.logPath,
    error: errorMsg,
    savedClipId: rec.savedClipId,
    savedMethod: rec.savedMethod,
    retryCount: rec.retryCount ?? 0,
    createdAt: rec.createdAt,
    startedAt: normalizedStatus === 'queued' ? undefined : rec.startedAt,
    finishedAt: normalizedStatus === 'queued' ? undefined : rec.finishedAt,
    result:
      normalizedStatus === 'done' && rec.resultFileName
        ? {
            fileName: rec.resultFileName,
            outputPath: rec.resultOutputPath ?? '',
            mimeType: 'video/mp4',
            sizeBytes: rec.resultSizeBytes ?? 0,
            durationSeconds: rec.totalDuration,
            width: 0,
            height: 0,
            encoderUsed: rec.encoderUsed,
            retriedOnCpu: rec.retriedOnCpu,
            simulated: false,
          }
        : undefined,
    cutInput: {
      id: rec.id,
      sourceId: matchedSource?.id ?? rec.sourceId,
      sourcePath: rec.sourcePath,
      sourceFile: matchedSource?.file,
      outputName: rec.outputName,
      segments:
        rec.segments && rec.segments.length > 0
          ? rec.segments
          : [{ start: 0, end: Math.max(1, rec.totalDuration) }],
      parts: rec.parts?.map((p) => {
        const partSrc =
          sourcesSnapshot.find((s) => s.id === p.sourceId) ??
          sourcesSnapshot.find((s) => s.relativePath === p.sourcePath);
        return {
          sourceId: partSrc?.id ?? p.sourceId,
          sourcePath: p.sourcePath,
          sourceFile: partSrc?.file,
          start: p.start,
          end: p.end,
        };
      }),
      mode: rec.mode,
      requestedMode: rec.requestedMode ?? rec.mode,
      layout: rec.layout,
      fitMode: rec.fitMode,
      metadata: rec.title ? { title: rec.title } : undefined,
      addCaptions: rec.addCaptions,
      captionPresetId: rec.captionPresetId,
      brandPresetId: rec.brandPresetId,
    },
  };
}

export default function App() {
  const engineRef = useRef<CutEngine>(getCutEngine());
  const fileIndexRef = useRef<FileIndex>(getFileIndex());
  const activeWorkersRef = useRef<
    Map<string, { engine: CutEngine; sourceId: string; jobId: string }>
  >(new Map());
  const openSourcesRef = useRef<Set<string>>(new Set());
  const batchClashDecisionRef = useRef<Map<string, ResolvedClashAction>>(new Map());
  const didScanSavedVideosRef = useRef(false);
  const probeAbortRef = useRef<AbortController | null>(null);

  const [activePage, setActivePage] = useState<PageId>('library');
  const [audioPageVisited, setAudioPageVisited] = useState(false);
  const [captionsPageVisited, setCaptionsPageVisited] = useState(false);
  const [selectedCaptionClip, setSelectedCaptionClip] = useState<SavedClipRecord | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [defaultPaths, setDefaultPaths] = useState<DefaultDesktopPaths | null>(null);
  const [encoderInfo, setEncoderInfo] = useState<EncoderProbeResult | null>(null);
  const [outputDirHandle, setOutputDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [outputDirPermission, setOutputDirPermission] = useState<
    'granted' | 'prompt' | 'denied' | 'none'
  >('none');
  const [outputDirMessage, setOutputDirMessage] = useState<string | null>(null);

  const [clips, setClips] = useState<SavedClipRecord[]>([]);
  const [clipsLoading, setClipsLoading] = useState(true);
  const [scanningFolder, setScanningFolder] = useState(false);

  // Source Index State
  const [sources, setSources] = useState<SourceVideo[]>([]);
  const sourcesRef = useRef<SourceVideo[]>([]);
  sourcesRef.current = sources;

  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [focusedSourceId, setFocusedSourceId] = useState<string | null>(null);
  const [includeSubfolders, setIncludeSubfolders] = useState<boolean>(
    () => loadSettings().includeSubfoldersDefault,
  );
  const [probingProgress, setProbingProgress] = useState<{ done: number; total: number } | null>(
    null,
  );

  // Cuts & Queue
  const [cuts, setCuts] = useState<EditableCut[]>([]);
  const [joinedClips, setJoinedClips] = useState<JoinedClipDraft[]>([]);
  const [outputCombineMode, setOutputCombineMode] = useState<'separate' | 'merge'>('separate');
  const [mergedReelName, setMergedReelName] = useState<string>('merged_highlight');
  const [jobs, setJobs] = useState<QueueJob[]>([]);
  const jobsRef = useRef<QueueJob[]>([]);
  jobsRef.current = jobs;
  const [openSourceIds, setOpenSourceIds] = useState<string[]>([]);
  const [queueTick, setQueueTick] = useState(0);
  const [finishedCreateClip, setFinishedCreateClip] = useState<SavedClipRecord | null>(null);

  const [modalClip, setModalClip] = useState<ActiveModalClip | null>(null);
  const [clashPrompt, setClashPrompt] = useState<ClashPromptState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const effectiveDesktopOutputDir =
    settings.outputFolderPath || defaultPaths?.defaultOutputDir || '';
  const outputDirName = window.clipperDesktop
    ? effectiveDesktopOutputDir
    : outputDirHandle?.name ?? null;

  const syncOpenSourceIds = useCallback(() => {
    setOpenSourceIds(Array.from(openSourcesRef.current));
  }, []);

  // Sync reducedMotion & theme classes on <html>
  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', settings.reducedMotion);
  }, [settings.reducedMotion]);

  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
    window.clipperDesktop?.app.setTheme(settings.theme);
  }, [settings.theme]);

  useEffect(() => {
    if (engineRef.current instanceof ElectronEngine) {
      engineRef.current.setDefaultOutputDir(effectiveDesktopOutputDir);
    }
  }, [effectiveDesktopOutputDir]);

  // Subscribe to proxy build progress from main process
  useEffect(() => {
    const bridge = window.clipperDesktop;
    if (!bridge) return;
    return bridge.ffmpeg.onProxyProgress((evt) => {
      setSources((prev) =>
        prev.map((s) =>
          s.relativePath === evt.sourcePath
            ? {
                ...s,
                proxyStatus:
                  evt.status === 'building'
                    ? 'building'
                    : evt.status === 'ready'
                      ? 'ready'
                      : evt.status === 'error'
                        ? 'error'
                        : 'idle',
                proxyProgress: evt.progress,
                proxyUrl: evt.mediaUrl ?? s.proxyUrl,
                proxyError: evt.error,
              }
            : s,
        ),
      );
    });
  }, []);

  // Progressive non-blocking source prober
  const runProgressiveProbing = useCallback((items: IndexedSourceFile[]) => {
    if (items.length === 0) return;

    const controller = new AbortController();
    probeAbortRef.current = controller;
    setProbingProgress({ done: 0, total: items.length });

    void fileIndexRef.current
      .probeSourcesProgressive(
        items,
        (id, patch) => {
          setSources((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
        },
        (done, total) => {
          if (done >= total) {
            setProbingProgress(null);
          } else {
            setProbingProgress({ done, total });
          }
        },
        controller.signal,
      )
      .finally(() => {
        if (probeAbortRef.current === controller) {
          setProbingProgress(null);
        }
      });
  }, []);

  const appendNewSources = useCallback(
    (incoming: IndexedSourceFile[], autoSelectIfFirst = false) => {
      if (incoming.length === 0) return;
      setSources((prev) => {
        const existingPaths = new Set(prev.map((s) => s.relativePath));
        const deduped = incoming.filter((item) => !existingPaths.has(item.relativePath));
        if (deduped.length === 0) return prev;

        const next = [...prev, ...deduped];
        if (autoSelectIfFirst && prev.length === 0 && deduped.length === 1) {
          setSelectedSourceIds([deduped[0].id]);
          setFocusedSourceId(deduped[0].id);
        } else {
          setFocusedSourceId((curr) => curr ?? deduped[0].id);
        }
        return next;
      });
      runProgressiveProbing(incoming);
    },
    [runProgressiveProbing],
  );

  // Initial hydration: %APPDATA% settings, default paths, encoders, library clips (with missing-file check), queue, and startup folder scan
  useEffect(() => {
    let active = true;
    (async () => {
      const desktop = window.clipperDesktop;
      const [diskSettings, paths, enc] = await Promise.all([
        loadSettingsAsync(),
        desktop ? desktop.storage.getDefaultPaths() : Promise.resolve(null),
        desktop ? desktop.ffmpeg.detectEncoders().catch(() => null) : Promise.resolve(null),
      ]);
      if (!active) return;

      setSettings(diskSettings);
      setIncludeSubfolders(diskSettings.includeSubfoldersDefault);
      if (paths) setDefaultPaths(paths);
      if (enc) setEncoderInfo(enc);

      const [loadedClips, loadedJobs, loadedDir] = await Promise.all([
        getAllSavedClips(),
        getAllJobRecords(),
        desktop ? Promise.resolve(null) : loadOutputDirectoryHandle(),
      ]);
      if (!active) return;

      // Verify on-disk existence for desktop library clips
      let checkedClips = loadedClips;
      if (desktop && loadedClips.length > 0) {
        const diskClips = loadedClips.filter((c) => Boolean(c.filePath));
        if (diskClips.length > 0) {
          const stats = await desktop.files.statFiles(diskClips.map((c) => c.filePath!));
          const existsMap = new Map(stats.map((st) => [st.filePath, st.exists]));
          checkedClips = loadedClips.map((c) =>
            c.filePath ? { ...c, missing: existsMap.get(c.filePath) === false } : c,
          );
        }
      }

      let effectiveJobs = loadedJobs;
      if (diskSettings.autoClearDays > 0) {
        const cutoff = Date.now() - diskSettings.autoClearDays * 86400_000;
        await clearJobRecordsByFilter(
          (item) => item.status === 'done' && (item.finishedAt ?? item.createdAt) < cutoff,
        );
        effectiveJobs = loadedJobs.filter(
          (item) => !(item.status === 'done' && (item.finishedAt ?? item.createdAt) < cutoff),
        );
      }

      const hydratedJobs = effectiveJobs.map((rec) =>
        fromPersistedJobRecord(rec, sourcesRef.current),
      );
      const resetInterrupted = hydratedJobs.filter(
        (j, i) => effectiveJobs[i]?.status === 'running' && j.status === 'failed',
      );
      if (resetInterrupted.length > 0) {
        await saveManyJobRecords(resetInterrupted.map(toPersistedJobRecord));
      }

      if (desktop && diskSettings.cleanCopyAutoDeleteDays > 0) {
        try {
          const pruned = await desktop.captionEditor.pruneCleanCopies(
            diskSettings.cleanCopyAutoDeleteDays,
          );
          if (pruned.deletedPaths.length > 0) {
            const deletedSet = new Set(pruned.deletedPaths.map((p) => normalizePathKey(p)));
            const updatedAfterPrune: SavedClipRecord[] = [];
            checkedClips = checkedClips.map((c) => {
              if (c.cleanCopyPath && deletedSet.has(normalizePathKey(c.cleanCopyPath))) {
                const next: SavedClipRecord = {
                  ...c,
                  cleanCopyPath: undefined,
                  cleanCopySizeBytes: undefined,
                  cleanCopyDeleted: true,
                };
                updatedAfterPrune.push(next);
                return next;
              }
              return c;
            });
            for (const c of updatedAfterPrune) {
              await saveClipRecord(c);
              const projId = c.captionProjectId ?? c.id;
              const existingProj = await desktop.captionEditor.loadProject(projId).catch(() => null);
              if (existingProj) {
                await desktop.captionEditor
                  .saveProject(projId, {
                    ...existingProj,
                    cleanCopyPath: undefined,
                    cleanCopySizeBytes: undefined,
                    cleanCopyDeleted: true,
                    updatedAt: Date.now(),
                  })
                  .catch(() => {});
              }
            }
          }
        } catch {
          // ignore auto-prune errors at startup
        }
      }

      setClips(checkedClips);
      setJobs(hydratedJobs);
      setClipsLoading(false);

      if (loadedDir) {
        setOutputDirHandle(loadedDir);
        const perm = await getDirectoryPermissionState(loadedDir);
        if (active) {
          setOutputDirPermission(perm);
        }
      }

      if (!didScanSavedVideosRef.current && diskSettings.scanVideosOnStartup && desktop) {
        didScanSavedVideosRef.current = true;
        const folderToScan =
          diskSettings.savedVideosFolder === 'Videos' && paths?.videosDir
            ? paths.videosDir
            : diskSettings.savedVideosFolder;
        if (folderToScan) {
          const initial = await fileIndexRef.current.loadSavedVideosFolder(
            folderToScan,
            diskSettings.includeSubfoldersDefault,
          );
          if (active && initial.length > 0) {
            setSources(initial);
            setFocusedSourceId(initial[0].id);
            runProgressiveProbing(initial);
          }
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [runProgressiveProbing]);

  // Cleanup blob objectURLs on unmount
  useEffect(() => {
    return () => {
      probeAbortRef.current?.abort();
      sourcesRef.current.forEach((s) => {
        if (s.objectUrl && s.objectUrl.startsWith('blob:')) URL.revokeObjectURL(s.objectUrl);
      });
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const handleUpdateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setSettings((prev) => {
      const next: AppSettings = {
        ...prev,
        theme: prev.theme === 'dark' ? 'light' : 'dark',
      };
      saveSettings(next);
      return next;
    });
  }, []);

  const handleRefreshEncoders = useCallback(async () => {
    const bridge = window.clipperDesktop;
    if (!bridge) return;
    const res = await bridge.ffmpeg.detectEncoders(true);
    setEncoderInfo(res);
  }, []);

  const handleEnsureProxy = useCallback(async (sourceId: string) => {
    const bridge = window.clipperDesktop;
    if (!bridge) return;
    const src = sourcesRef.current.find((s) => s.id === sourceId);
    if (!src || !src.relativePath) return;

    setSources((prev) =>
      prev.map((s) =>
        s.id === sourceId
          ? { ...s, proxyStatus: 'building', proxyProgress: 1, proxyError: undefined }
          : s,
      ),
    );
    await bridge.ffmpeg.ensureProxy(src.relativePath, src.duration ?? 0, Boolean(src.isHdr));
  }, []);

  const handleCancelProxy = useCallback(async (sourceId: string) => {
    const bridge = window.clipperDesktop;
    if (!bridge) return;
    const src = sourcesRef.current.find((s) => s.id === sourceId);
    if (!src || !src.relativePath) return;
    await bridge.ffmpeg.cancelProxy(src.relativePath);
    setSources((prev) =>
      prev.map((s) => (s.id === sourceId ? { ...s, proxyStatus: 'idle', proxyProgress: 0 } : s)),
    );
  }, []);

  const handleAddFiles = useCallback(async () => {
    const bridge = window.clipperDesktop;
    if (bridge && fileIndexRef.current instanceof ElectronFileIndex) {
      const paths = await bridge.dialogs.openFiles();
      if (paths.length === 0) return;
      const indexed = await fileIndexRef.current.scanPaths(paths);
      appendNewSources(indexed, true);
      return;
    }

    const picked = await pickVideoFiles(true);
    if (picked.fallbackReason) {
      setNotice(picked.fallbackReason);
    }
    if (picked.files.length === 0) return;
    const indexed = await fileIndexRef.current.scanFiles(picked.files);
    appendNewSources(indexed, true);
  }, [appendNewSources]);

  const handleDropFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const indexed = await fileIndexRef.current.scanFiles(files);
      appendNewSources(indexed, true);
    },
    [appendNewSources],
  );

  const handleAddFolder = useCallback(async () => {
    const bridge = window.clipperDesktop;
    if (bridge) {
      const folderPath = await bridge.dialogs.openFolder();
      if (!folderPath) return;
      const scanned = await fileIndexRef.current.scanFolder({
        folderPath,
        includeSubfolders,
      });
      if (scanned.length > 0) {
        appendNewSources(scanned);
        setNotice(`Indexed ${scanned.length} video files from "${folderPath}".`);
      } else {
        setNotice(`No supported video files found in "${folderPath}".`);
      }
      return;
    }

    const picked = await pickSourceDirectory();
    if (picked.cancelled) return;

    if (picked.handle) {
      const scanned = await fileIndexRef.current.scanFolder({
        dirHandle: picked.handle,
        folderName: picked.handle.name,
        includeSubfolders,
      });
      if (scanned.length > 0) {
        appendNewSources(scanned);
        setNotice(`Indexed ${scanned.length} video files from "${picked.handle.name}".`);
        return;
      }
      setNotice(`No video files found in "${picked.handle.name}".`);
      return;
    }

    setNotice(
      picked.fallbackReason ||
        'Native folder picker is unavailable in browser preview. Run the desktop app or add video files directly.',
    );
  }, [appendNewSources, includeSubfolders]);

  const handleRescanSavedVideos = useCallback(async () => {
    const folderToScan =
      window.clipperDesktop && settings.savedVideosFolder === 'Videos' && defaultPaths?.videosDir
        ? defaultPaths.videosDir
        : settings.savedVideosFolder;
    const rescanned = await fileIndexRef.current.loadSavedVideosFolder(
      folderToScan,
      includeSubfolders,
    );
    appendNewSources(rescanned);
    setNotice(`Scanned ${folderToScan}: ${rescanned.length} video files checked.`);
  }, [appendNewSources, defaultPaths?.videosDir, includeSubfolders, settings.savedVideosFolder]);

  const handlePickSavedVideosFolder = useCallback(async () => {
    const bridge = window.clipperDesktop;
    if (!bridge) return;
    const folderPath = await bridge.dialogs.openFolder();
    if (!folderPath) return;
    handleUpdateSettings({ ...settings, savedVideosFolder: folderPath });
    setNotice(`Saved Videos folder set to ${folderPath}.`);
  }, [handleUpdateSettings, settings]);

  const handleToggleSelectSource = useCallback((id: string) => {
    setSelectedSourceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
    setFocusedSourceId(id);
  }, []);

  const handleSelectAllFiltered = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setSelectedSourceIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return Array.from(next);
    });
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedSourceIds([]);
  }, []);

  const handleRemoveSources = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const removeSet = new Set(ids);
    setSources((prev) => {
      prev.forEach((s) => {
        if (removeSet.has(s.id) && s.objectUrl && s.objectUrl.startsWith('blob:')) {
          URL.revokeObjectURL(s.objectUrl);
        }
      });
      const next = prev.filter((s) => !removeSet.has(s.id));
      setSelectedSourceIds((sel) => sel.filter((id) => !removeSet.has(id)));
      setFocusedSourceId((curr) => (curr && removeSet.has(curr) ? (next[0]?.id ?? null) : curr));
      return next;
    });
  }, []);

  const handleNewClip = useCallback(() => {
    setActivePage('create');
  }, []);

  const handlePickOutputFolder = useCallback(async () => {
    const bridge = window.clipperDesktop;
    if (bridge) {
      const folderPath = await bridge.dialogs.openFolder();
      if (!folderPath) return;
      handleUpdateSettings({ ...settings, outputFolderPath: folderPath });
      setOutputDirMessage(null);
      setNotice(`Output folder set to ${folderPath}.`);
      return;
    }

    const res = await pickOutputDirectory();
    if (res.error) {
      setOutputDirMessage(res.error);
      return;
    }
    if (res.handle) {
      await verifyDirectoryPermission(res.handle, true);
      const perm = await getDirectoryPermissionState(res.handle);
      setOutputDirHandle(res.handle);
      setOutputDirPermission(perm);
      setOutputDirMessage(null);
      await saveOutputDirectoryHandle(res.handle);
    }
  }, [handleUpdateSettings, settings]);

  const handleRequestOutputPermission = useCallback(async () => {
    if (!outputDirHandle) return;
    await verifyDirectoryPermission(outputDirHandle, true);
    const perm = await getDirectoryPermissionState(outputDirHandle);
    setOutputDirPermission(perm);
  }, [outputDirHandle]);

  const handleClearOutputFolder = useCallback(async () => {
    setOutputDirHandle(null);
    setOutputDirPermission('none');
    setOutputDirMessage(null);
    await saveOutputDirectoryHandle(null);
    if (settings.outputFolderPath) {
      handleUpdateSettings({ ...settings, outputFolderPath: '' });
    }
  }, [handleUpdateSettings, settings]);

  const checkOutputExistsAnywhere = useCallback(
    async (engine: CutEngine, fileName: string): Promise<boolean> => {
      if (window.clipperDesktop && effectiveDesktopOutputDir) {
        return await window.clipperDesktop.files.outputExists(effectiveDesktopOutputDir, fileName);
      }
      if (await engine.outputExists(fileName)) return true;
      if (outputDirHandle) {
        try {
          const perm = await verifyDirectoryPermission(outputDirHandle, false);
          if (perm) {
            await outputDirHandle.getFileHandle(fileName, { create: false });
            return true;
          }
        } catch {
          // file not in directory
        }
      }
      return false;
    },
    [effectiveDesktopOutputDir, outputDirHandle],
  );

  const resolveOutputClashBehavior = useCallback(
    async (
      engine: CutEngine,
      fileName: string,
      batchId?: string,
    ): Promise<ResolvedClashAction> => {
      if (settings.nameClashBehavior === 'rename') return 'rename';

      if (batchId && batchClashDecisionRef.current.has(batchId)) {
        return batchClashDecisionRef.current.get(batchId)!;
      }

      const exists = await checkOutputExistsAnywhere(engine, fileName);
      if (!exists) return 'rename';

      if (settings.nameClashBehavior === 'skip') {
        return 'skip';
      }

      // settings.nameClashBehavior === 'ask'
      return await new Promise<ResolvedClashAction>((resolve) => {
        setClashPrompt({
          fileName,
          batchId,
          applyToBatch: true,
          resolve: (choice, applyBatch) => {
            if (applyBatch && batchId) {
              batchClashDecisionRef.current.set(batchId, choice);
            }
            resolve(choice);
          },
        });
      });
    },
    [checkOutputExistsAnywhere, settings.nameClashBehavior],
  );

  const rescanOutputFolder = useCallback(async (): Promise<number> => {
    const bridge = window.clipperDesktop;
    if (bridge && effectiveDesktopOutputDir) {
      setScanningFolder(true);
      try {
        const files = await bridge.files.scanFolder(effectiveDesktopOutputDir, false);
        const onDiskKeys = new Set(files.map((f) => normalizePathKey(f.filePath)));

        // Update missing status for clips tracked on disk using normalized paths
        let updatedExisting = false;
        const refreshedExisting = clips.map((c) => {
          if (!c.filePath) return c;
          const nowMissing = !onDiskKeys.has(normalizePathKey(c.filePath));
          if (Boolean(c.missing) !== nowMissing) {
            updatedExisting = true;
            return { ...c, missing: nowMissing };
          }
          return c;
        });

        const excludeDirs = [
          defaultPaths?.cleanCopiesDir,
          defaultPaths?.appDataDir ? `${defaultPaths.appDataDir}/clean-copies` : undefined,
        ].filter((d): d is string => Boolean(d));

        const candidates = dedupeScannedFiles(files, clips, excludeDirs);
        const newRecords: SavedClipRecord[] = [];
        for (const entry of candidates) {
          const probe = await bridge.ffmpeg.probe(entry.filePath);
          if (!probe.readable) continue;
          const thumb = await bridge.ffmpeg
            .generateThumbnail(entry.filePath, probe.duration, probe.isHdr)
            .catch(() => undefined);
          const id = nextLocalId('clip');
          const record: SavedClipRecord = {
            id,
            groupId: id,
            versionKind: 'clean',
            name: entry.fileName.replace(/\.[^.]+$/, ''),
            fileName: entry.fileName,
            filePath: entry.filePath,
            sourceName: 'Output folder',
            durationSeconds: probe.duration,
            layout: inferRatioFromFilename(entry.fileName),
            mode: 'exact',
            sizeBytes: entry.sizeBytes,
            width: probe.width,
            height: probe.height,
            createdAt: entry.lastModified || Date.now(),
            thumbnailDataUrl: thumb,
            fromFolderScan: true,
            missing: false,
            isHdr: probe.isHdr,
          };
          newRecords.push(record);
        }

        if (newRecords.length > 0 || updatedExisting) {
          const merged = [...newRecords, ...refreshedExisting].sort(
            (a, b) => b.createdAt - a.createdAt,
          );
          await saveAllClipsDesktop(merged);
          setClips(merged);
        }
        return files.length;
      } finally {
        setScanningFolder(false);
      }
    }

    if (!outputDirHandle) return 0;
    setScanningFolder(true);
    if (clips.length > 0) {
      // also normalized dedupe for browser FS handle scan
    }
    try {
      const files = await scanOutputDirectory(outputDirHandle);
      const perm = await getDirectoryPermissionState(outputDirHandle);
      setOutputDirPermission(perm);

      const existingByName = new Set(clips.map((c) => c.fileName.trim().toLowerCase()));
      const newRecords: SavedClipRecord[] = [];

      for (const entry of files) {
        if (existingByName.has(entry.fileName.trim().toLowerCase())) continue;
        const [meta, thumb] = await Promise.all([
          probeBlobMetadata(entry.file),
          generateVideoThumbnail(entry.file),
        ]);
        const id = nextLocalId('clip');
        const record: SavedClipRecord = {
          id,
          groupId: id,
          versionKind: 'clean',
          name: entry.fileName.replace(/\.[^.]+$/, ''),
          fileName: entry.fileName,
          sourceName: 'Output folder',
          durationSeconds: meta.duration,
          layout: inferRatioFromFilename(entry.fileName),
          mode: 'exact',
          sizeBytes: entry.sizeBytes,
          width: meta.width,
          height: meta.height,
          createdAt: entry.lastModified || Date.now(),
          blob: entry.file,
          thumbnailDataUrl: thumb,
          fromFolderScan: true,
        };
        await saveClipRecord(record);
        newRecords.push(record);
      }

      if (newRecords.length > 0) {
        setClips((prev) => [...newRecords, ...prev].sort((a, b) => b.createdAt - a.createdAt));
      }
      return files.length;
    } finally {
      setScanningFolder(false);
    }
  }, [clips, defaultPaths?.appDataDir, defaultPaths?.cleanCopiesDir, effectiveDesktopOutputDir, outputDirHandle]);

  const handleRegenerateThumbnails = useCallback(async (): Promise<number> => {
    const bridge = window.clipperDesktop;
    let updatedCount = 0;
    const nextClips: SavedClipRecord[] = [];
    for (const clip of clips) {
      let thumb: string | undefined;
      if (clip.filePath && bridge) {
        thumb = await bridge.ffmpeg
          .generateThumbnail(clip.filePath, clip.durationSeconds, clip.isHdr)
          .catch(() => undefined);
      } else if (clip.blob) {
        thumb = await generateVideoThumbnail(clip.blob);
      }
      if (thumb) {
        const updated = { ...clip, thumbnailDataUrl: thumb };
        if (!bridge) await saveClipRecord(updated);
        nextClips.push(updated);
        updatedCount++;
      } else {
        nextClips.push(clip);
      }
    }
    if (bridge) {
      await saveAllClipsDesktop(nextClips);
    }
    setClips(nextClips);
    return updatedCount;
  }, [clips]);

  const handleClearAppCache = useCallback(async () => {
    await clearAppCacheStorage();
    setClips([]);
    setJobs((prev) => prev.filter((j) => j.status === 'running' || j.status === 'queued'));
    setFinishedCreateClip(null);
  }, []);

  const runCaptionPipelineForClip = useCallback(
    async (params: {
      clip: SavedClipRecord;
      title?: string;
      captionPresetId?: string | null;
      brandPresetId?: string | null;
      cleanCopyPath: string;
      cleanCopySizeBytes?: number;
      cleanCopyCreatedAt?: number;
      onStage?: (stage: string, progress: number) => void;
    }): Promise<SavedClipRecord> => {
      const bridge = window.clipperDesktop;
      const {
        clip,
        title,
        captionPresetId,
        brandPresetId,
        cleanCopyPath,
        cleanCopySizeBytes,
        cleanCopyCreatedAt,
        onStage,
      } = params;

      if (!bridge || !clip.filePath) {
        return clip;
      }

      const trimmedTitle = typeof title === 'string' ? title.trim() : '';
      const [userCapPresets, userBrandPresets] = await Promise.all([
        loadUserCaptionPresets().catch(() => []),
        loadUserBrandPresets().catch(() => []),
      ]);
      const allCapPresets = [...BUILT_IN_CAPTION_PRESETS, ...userCapPresets];
      const capPreset = captionPresetId
        ? allCapPresets.find((p) => p.id === captionPresetId)
        : allCapPresets[0];
      const style = capPreset ? { ...capPreset.style } : { ...DEFAULT_CAPTION_STYLE };

      const brandPreset = brandPresetId
        ? userBrandPresets.find((b) => b.id === brandPresetId)
        : undefined;
      const branding = brandPreset
        ? {
            logo: { ...brandPreset.branding.logo },
            watermark: { ...brandPreset.branding.watermark },
          }
        : {
            logo: { ...DEFAULT_BRANDING.logo },
            watermark: { ...DEFAULT_BRANDING.watermark },
          };

      const width = clip.width > 0 ? clip.width : 1920;
      const height = clip.height > 0 ? clip.height : 1080;
      const durationSeconds = clip.durationSeconds > 0 ? clip.durationSeconds : 10;

      const titles: TitleOverlay[] = trimmedTitle
        ? [
            {
              id: 'json_title',
              text: trimmedTitle,
              wholeClip: true,
              start: 0,
              end: durationSeconds,
              style: { ...DEFAULT_TITLE_STYLE },
            },
          ]
        : [];

      let cues: CaptionCue[] = [];
      let fromCache = false;
      const now = Date.now();

      try {
        onStage?.('Transcribing audio…', 20);
        const transcribeJobId = `cap_auto_tr_${clip.id}_${Date.now()}`;
        const trRes = await bridge.captionEditor.transcribe({
          jobId: transcribeJobId,
          filePath: cleanCopyPath,
          language: 'auto',
        });
        if (!trRes.ok) {
          throw new Error(trRes.error || 'Transcription failed.');
        }
        cues = trRes.cues;
        fromCache = Boolean(trRes.fromCache);

        onStage?.('Burning captions…', 65);
        const assContent = generateAssScript({
          cues,
          titles,
          style,
          watermark: branding.watermark,
          videoWidth: width,
          videoHeight: height,
          durationSeconds,
          captionsEnabled: true,
          titlesEnabled: true,
        });

        const hasActiveLogo = Boolean(branding.logo.enabled && branding.logo.logoPath);
        const exportJobId = `cap_auto_exp_${clip.id}_${Date.now()}`;
        const sepIdx = Math.max(clip.filePath.lastIndexOf('/'), clip.filePath.lastIndexOf('\\'));
        const outputDir = sepIdx > 0 ? clip.filePath.slice(0, sepIdx) : effectiveDesktopOutputDir;

        const expRes = await bridge.captionEditor.exportVideo({
          jobId: exportJobId,
          inputPath: cleanCopyPath,
          outputDir,
          assContent,
          logoOverlay: hasActiveLogo ? { ...branding.logo, logoDataUrl: undefined } : undefined,
          replaceOutputPath: clip.filePath,
        });

        if (!expRes.ok) {
          throw new Error(expRes.error || 'Burning captions failed.');
        }

        const refreshedThumb = await bridge.ffmpeg
          .generateThumbnail(clip.filePath, expRes.durationSeconds ?? durationSeconds, false)
          .catch(() => clip.thumbnailDataUrl);

        const project: CaptionProject = {
          version: 1,
          clipId: clip.id,
          cleanCopyPath,
          cleanCopySizeBytes,
          cleanCopyCreatedAt: cleanCopyCreatedAt ?? now,
          cleanCopyDeleted: false,
          captionedPath: clip.filePath,
          cues,
          titles,
          style,
          branding,
          captionsEnabled: true,
          titlesEnabled: true,
          width: expRes.width ?? width,
          height: expRes.height ?? height,
          durationSeconds: expRes.durationSeconds ?? durationSeconds,
          language: 'auto',
          fromCache,
          captionPresetId: captionPresetId ?? null,
          brandPresetId: brandPresetId ?? null,
          createdAt: now,
          updatedAt: Date.now(),
        };
        await bridge.captionEditor.saveProject(clip.id, project);

        const updatedClip: SavedClipRecord = {
          ...clip,
          groupId: clip.groupId ?? clip.id,
          versionKind: 'captioned',
          versionNumber: clip.versionNumber ?? 1,
          sizeBytes: expRes.sizeBytes ?? clip.sizeBytes,
          width: expRes.width ?? width,
          height: expRes.height ?? height,
          durationSeconds: expRes.durationSeconds ?? durationSeconds,
          thumbnailDataUrl: refreshedThumb,
          captionProjectId: clip.captionProjectId ?? clip.id,
          cleanCopyPath,
          cleanCopySizeBytes,
          cleanCopyCreatedAt: cleanCopyCreatedAt ?? now,
          cleanCopyDeleted: false,
          captionStatus: 'captioned',
          captionError: undefined,
          captionPresetId: captionPresetId ?? null,
          brandPresetId: brandPresetId ?? null,
          captionTitle: trimmedTitle || undefined,
        };
        await saveClipRecord(updatedClip);
        setClips((prev) => prev.map((c) => (c.id === updatedClip.id ? updatedClip : c)));
        setSelectedCaptionClip((curr) => (curr?.id === updatedClip.id ? updatedClip : curr));
        return updatedClip;
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Captioning failed.';
        const draftProject: CaptionProject = {
          version: 1,
          clipId: clip.id,
          cleanCopyPath,
          cleanCopySizeBytes,
          cleanCopyCreatedAt: cleanCopyCreatedAt ?? now,
          cleanCopyDeleted: false,
          captionedPath: clip.filePath,
          cues,
          titles,
          style,
          branding,
          captionsEnabled: true,
          titlesEnabled: true,
          width,
          height,
          durationSeconds,
          language: 'auto',
          fromCache,
          captionPresetId: captionPresetId ?? null,
          brandPresetId: brandPresetId ?? null,
          createdAt: now,
          updatedAt: Date.now(),
        };
        await bridge.captionEditor.saveProject(clip.id, draftProject).catch(() => {});

        const failedClip: SavedClipRecord = {
          ...clip,
          captionProjectId: clip.id,
          cleanCopyPath,
          cleanCopySizeBytes,
          cleanCopyCreatedAt: cleanCopyCreatedAt ?? now,
          cleanCopyDeleted: false,
          captionStatus: 'failed',
          captionError: errorMessage,
          captionPresetId: captionPresetId ?? null,
          brandPresetId: brandPresetId ?? null,
          captionTitle: trimmedTitle || undefined,
        };
        await saveClipRecord(failedClip);
        setClips((prev) => prev.map((c) => (c.id === failedClip.id ? failedClip : c)));
        setSelectedCaptionClip((curr) => (curr?.id === failedClip.id ? failedClip : curr));
        return failedClip;
      }
    },
    [effectiveDesktopOutputDir],
  );

  const handleRetryCaptions = useCallback(
    async (clipId: string) => {
      const bridge = window.clipperDesktop;
      const target = clips.find((c) => c.id === clipId);
      if (!bridge || !target || !target.cleanCopyPath || target.cleanCopyDeleted) {
        setNotice('Cannot retry captions because the clean copy is unavailable.');
        return;
      }
      const pendingClip: SavedClipRecord = {
        ...target,
        captionStatus: 'pending',
        captionError: undefined,
      };
      setClips((prev) => prev.map((c) => (c.id === clipId ? pendingClip : c)));
      await saveClipRecord(pendingClip);
      setNotice(`Retrying captions for ${target.fileName}…`);

      const resultClip = await runCaptionPipelineForClip({
        clip: pendingClip,
        title: target.captionTitle,
        captionPresetId: target.captionPresetId,
        brandPresetId: target.brandPresetId,
        cleanCopyPath: target.cleanCopyPath,
        cleanCopySizeBytes: target.cleanCopySizeBytes,
        cleanCopyCreatedAt: target.cleanCopyCreatedAt,
      });

      if (resultClip.captionStatus === 'captioned') {
        setNotice(`Captions applied to ${target.fileName}.`);
      } else {
        setNotice(
          `Caption retry failed for ${target.fileName}: ${resultClip.captionError || 'Unknown error'}`,
        );
      }
    },
    [clips, runCaptionPipelineForClip],
  );

  const handleClipReplaced = useCallback(
    async (clipId: string, result: CaptionEditorExportResult) => {
      if (!result.ok) return;
      const target = clips.find((c) => c.id === clipId);
      if (!target) return;
      const bridge = window.clipperDesktop;
      let nextThumb = target.thumbnailDataUrl;
      if (bridge && target.filePath) {
        nextThumb = await bridge.ffmpeg
          .generateThumbnail(target.filePath, result.durationSeconds ?? target.durationSeconds, false)
          .catch(() => target.thumbnailDataUrl);
      }
      const updated: SavedClipRecord = {
        ...target,
        sizeBytes: result.sizeBytes ?? target.sizeBytes,
        width: result.width ?? target.width,
        height: result.height ?? target.height,
        durationSeconds: result.durationSeconds ?? target.durationSeconds,
        thumbnailDataUrl: nextThumb,
        captionStatus: 'captioned',
        captionError: undefined,
      };
      await saveClipRecord(updated);
      setClips((prev) => prev.map((c) => (c.id === clipId ? updated : c)));
      setSelectedCaptionClip((curr) => (curr?.id === clipId ? updated : curr));
      setNotice(`Replaced ${target.fileName} with newly captioned video.`);
    },
    [clips],
  );

  const handleDeleteCleanCopies = useCallback(
    async (clipIds: string[]) => {
      const bridge = window.clipperDesktop;
      if (!bridge || clipIds.length === 0) return;
      const idSet = new Set(clipIds);
      const targets = clips.filter((c) => idSet.has(c.id) && c.cleanCopyPath && !c.cleanCopyDeleted);
      if (targets.length === 0) return;

      const targetPaths = new Set(
        targets
          .map((c) => (c.cleanCopyPath ? normalizePathKey(c.cleanCopyPath) : ''))
          .filter(Boolean),
      );
      const updatedMap = new Map<string, SavedClipRecord>();
      for (const p of targetPaths) {
        const rep = targets.find(
          (c) => c.cleanCopyPath && normalizePathKey(c.cleanCopyPath) === p,
        );
        if (rep?.cleanCopyPath) {
          await bridge.captionEditor.deleteCleanCopy(rep.cleanCopyPath).catch(() => {});
        }
      }
      // Mark all clips sharing any deleted clean copy path
      for (const clip of clips) {
        if (clip.cleanCopyPath && targetPaths.has(normalizePathKey(clip.cleanCopyPath))) {
          const projId = clip.captionProjectId ?? clip.id;
          const existingProj = await bridge.captionEditor.loadProject(projId).catch(() => null);
          if (existingProj) {
            await bridge.captionEditor
              .saveProject(projId, {
                ...existingProj,
                cleanCopyPath: undefined,
                cleanCopySizeBytes: undefined,
                cleanCopyDeleted: true,
                updatedAt: Date.now(),
              })
              .catch(() => {});
          }
          const nextClip: SavedClipRecord = {
            ...clip,
            cleanCopyPath: undefined,
            cleanCopySizeBytes: undefined,
            cleanCopyDeleted: true,
          };
          await saveClipRecord(nextClip);
          updatedMap.set(clip.id, nextClip);
        }
      }

      setClips((prev) => prev.map((c) => updatedMap.get(c.id) ?? c));
      setSelectedCaptionClip((curr) => (curr ? updatedMap.get(curr.id) ?? curr : curr));
      setNotice(
        `Deleted ${targetPaths.size} clean ${targetPaths.size === 1 ? 'copy' : 'copies'}. Captioned videos were not modified.`,
      );
    },
    [clips],
  );

  const handleDeleteAllCleanCopies = useCallback(async () => {
    const bridge = window.clipperDesktop;
    if (!bridge) return { deletedCount: 0, freedBytes: 0 };
    const res = await bridge.captionEditor.deleteAllCleanCopies();
    const updatedMap = new Map<string, SavedClipRecord>();
    for (const clip of clips) {
      if (clip.cleanCopyPath || (clip.captionProjectId && !clip.cleanCopyDeleted)) {
        const projId = clip.captionProjectId ?? clip.id;
        const existingProj = await bridge.captionEditor.loadProject(projId).catch(() => null);
        if (existingProj) {
          await bridge.captionEditor
            .saveProject(projId, {
              ...existingProj,
              cleanCopyPath: undefined,
              cleanCopySizeBytes: undefined,
              cleanCopyDeleted: true,
              updatedAt: Date.now(),
            })
            .catch(() => {});
        }
        const nextClip: SavedClipRecord = {
          ...clip,
          cleanCopyPath: undefined,
          cleanCopySizeBytes: undefined,
          cleanCopyDeleted: true,
        };
        await saveClipRecord(nextClip);
        updatedMap.set(clip.id, nextClip);
      }
    }
    if (updatedMap.size > 0) {
      setClips((prev) => prev.map((c) => updatedMap.get(c.id) ?? c));
      setSelectedCaptionClip((curr) => (curr ? updatedMap.get(curr.id) ?? curr : curr));
    }
    const deletedCount = res.deletedPaths.length;
    const freedBytes = res.deletedBytes;
    setNotice(
      `Deleted ${deletedCount} clean ${deletedCount === 1 ? 'copy' : 'copies'}. Captioned videos were not modified.`,
    );
    return { deletedCount, freedBytes };
  }, [clips]);

  const handleGetCleanCopiesStats = useCallback(async (): Promise<CleanCopiesStats> => {
    const bridge = window.clipperDesktop;
    if (!bridge) return { totalBytes: 0, count: 0, files: [] };
    return await bridge.captionEditor.getCleanCopiesStats();
  }, []);

  // Add batch jobs grouped by sourceId + persist immediately to IndexedDB
  const handleQueueJobs = useCallback(async (inputs: CutJobInput[]) => {
    if (inputs.length === 0) return;
    const batchId = nextLocalId('batch');
    const now = Date.now();
    const created: QueueJob[] = inputs.map((cutInput, idx) => {
      const parts = cutInput.sourcePath.split(/[/\\]/);
      const sourceName = cutInput.sourceFile?.name || parts[parts.length - 1] || cutInput.sourcePath;
      return {
        id: cutInput.id,
        batchId,
        sourceId: cutInput.sourceId,
        sourcePath: cutInput.sourcePath,
        cutInput,
        sourceName,
        status: 'queued',
        progress: 0,
        stage: 'Waiting in queue',
        retryCount: 0,
        createdAt: now + idx,
      };
    });

    await saveManyJobRecords(created.map(toPersistedJobRecord));
    setJobs((prev) => [...prev, ...created]);
    setActivePage('queue');
  }, []);

  // Grouped-by-Source Queue Runner (opens each source once per group, handles Skip/Ask, isolates failures)
  useEffect(() => {
    const concurrencyLimit = Math.max(1, settings.queueConcurrency || 1);
    const activeCount = activeWorkersRef.current.size;
    if (activeCount >= concurrencyLimit) return;

    const busySources = new Set(
      Array.from(activeWorkersRef.current.values()).map((w) => w.sourceId),
    );

    const availableSlots = concurrencyLimit - activeCount;
    const candidates: QueueJob[] = [];

    // Prefer already-open sources first so an open stream finishes cleanly before opening another
    const queuedPool = jobs.filter((j) => j.status === 'queued');
    queuedPool.sort((a, b) => {
      const aOpen = openSourcesRef.current.has(a.sourceId) ? 0 : 1;
      const bOpen = openSourcesRef.current.has(b.sourceId) ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return a.createdAt - b.createdAt;
    });

    for (const candidate of queuedPool) {
      if (candidates.length >= availableSlots) break;
      if (busySources.has(candidate.sourceId)) continue;
      busySources.add(candidate.sourceId);
      candidates.push(candidate);
    }

    if (candidates.length === 0) return;

    for (const nextJob of candidates) {
      const engine = createCutEngineInstance();
      const activeId = nextJob.id;
      const sourceId = nextJob.sourceId;
      const startedAt = Date.now();

      activeWorkersRef.current.set(activeId, { engine, sourceId, jobId: activeId });

      setJobs((prev) =>
        prev.map((j) =>
          j.id === activeId
            ? {
                ...j,
                status: 'running',
                progress: 1,
                stage: openSourcesRef.current.has(sourceId)
                  ? 'Source already open'
                  : 'Opening source file',
                step: 'reading',
                error: undefined,
                startedAt,
              }
            : j,
        ),
      );

      (async () => {
        try {
          // 1. Check output existence / clash behavior ('skip' | 'ask' | 'rename')
          const rawOutName = /\.(mp4|webm|mov)$/i.test(nextJob.cutInput.outputName)
            ? nextJob.cutInput.outputName
            : `${nextJob.cutInput.outputName}.mp4`;

          const clashChoice = await resolveOutputClashBehavior(
            engine,
            rawOutName,
            nextJob.batchId,
          );

          if (clashChoice === 'skip') {
            const finishedAt = Date.now();
            const skippedJob: QueueJob = {
              ...nextJob,
              status: 'skipped',
              progress: 100,
              stage: 'Skipped (file exists)',
              detail: `${rawOutName} already exists — skipped per policy.`,
              startedAt,
              finishedAt,
            };
            setJobs((prev) => prev.map((j) => (j.id === activeId ? skippedJob : j)));
            await saveJobRecord(toPersistedJobRecord(skippedJob));
            return;
          }

          // 2. Preflight disk check in Electron (includes merge temp files)
          const bridge = window.clipperDesktop;
          if (bridge) {
            const totalDurationSec = nextJob.cutInput.parts
              ? nextJob.cutInput.parts.reduce((sum, p) => sum + Math.max(0.1, p.end - p.start), 0)
              : nextJob.cutInput.segments.reduce((sum, s) => sum + Math.max(0.1, s.end - s.start), 0);
            const estBytes = Math.max(2 * 1024 * 1024, Math.round(625_000 * totalDurationSec));
            const isMergeOrMulti =
              (nextJob.cutInput.parts?.length ?? 0) > 1 || nextJob.cutInput.segments.length > 1;
            const diskCheck = await bridge.ffmpeg.checkDiskSpace(
              effectiveDesktopOutputDir,
              estBytes,
              isMergeOrMulti,
            );
            if (!diskCheck.ok) {
              throw new CutEngineError(
                diskCheck.reason || 'Insufficient free disk space for export and temporary files.',
                'DISK_WRITE_ERROR',
              );
            }
          }

          // 3. Open source stream(s) metadata if needed
          const sourcesToEnsure: Array<{ id: string; ref: File | string }> = [
            { id: sourceId, ref: nextJob.cutInput.sourceFile ?? nextJob.cutInput.sourcePath },
          ];
          if (nextJob.cutInput.parts) {
            for (const p of nextJob.cutInput.parts) {
              if (!sourcesToEnsure.some((s) => s.id === p.sourceId)) {
                sourcesToEnsure.push({
                  id: p.sourceId,
                  ref: p.sourceFile ?? p.sourcePath,
                });
              }
            }
          }
          for (const entry of sourcesToEnsure) {
            if (!openSourcesRef.current.has(entry.id)) {
              await engine.openSource(entry.id, entry.ref);
              openSourcesRef.current.add(entry.id);
              syncOpenSourceIds();
            }
          }

          // 4. Execute cut (ElectronEngine handles exact/fast, GPU/CPU fallback, HDR, VFR, merge)
          const preparedInput: CutJobInput = {
            ...nextJob.cutInput,
            outputDir: effectiveDesktopOutputDir || nextJob.cutInput.outputDir,
            clashBehavior: clashChoice,
            hardwareAcceleration: settings.hardwareAcceleration,
          };

          const result = await engine.cut(preparedInput, (info) => {
            setJobs((prev) =>
              prev.map((j) =>
                j.id === activeId && j.status === 'running'
                  ? {
                      ...j,
                      progress: info.progress,
                      stage: info.stage,
                      detail: info.detail,
                      step: info.step ?? j.step,
                      encoderUsed: info.encoderUsed ?? j.encoderUsed,
                    }
                  : j,
              ),
            );
          });

          let thumbnailDataUrl: string | undefined;
          if (bridge && result.outputPath) {
            thumbnailDataUrl = await bridge.ffmpeg
              .generateThumbnail(result.outputPath, result.durationSeconds, false)
              .catch(() => undefined);
          } else if (result.blob) {
            thumbnailDataUrl = await generateVideoThumbnail(result.blob);
          }

          const newClipId = nextLocalId('clip');
          let clipRecord: SavedClipRecord = {
            id: newClipId,
            groupId: newClipId,
            versionKind: 'clean',
            name: result.fileName.replace(/\.[^.]+$/, ''),
            fileName: result.fileName,
            filePath: result.outputPath || undefined,
            sourceName: nextJob.sourceName,
            durationSeconds: result.durationSeconds,
            layout: nextJob.cutInput.layout,
            mode: nextJob.cutInput.mode,
            sizeBytes: result.sizeBytes,
            width: result.width,
            height: result.height,
            createdAt: Date.now(),
            blob: result.blob,
            thumbnailDataUrl,
            missing: false,
          };

          if (nextJob.cutInput.addCaptions && bridge && result.outputPath) {
            const copyRes = await bridge.captionEditor.copyCleanClip(
              result.outputPath,
              clipRecord.id,
            );
            const cleanCopyCreatedAt = Date.now();
            clipRecord = {
              ...clipRecord,
              captionProjectId: clipRecord.id,
              cleanCopyPath: copyRes.ok ? copyRes.cleanCopyPath : undefined,
              cleanCopySizeBytes: copyRes.ok ? copyRes.sizeBytes : undefined,
              cleanCopyCreatedAt: copyRes.ok ? cleanCopyCreatedAt : undefined,
              cleanCopyDeleted: false,
              captionStatus: copyRes.ok ? 'pending' : 'failed',
              captionError: copyRes.ok ? undefined : copyRes.error || 'Could not keep clean copy.',
              captionPresetId: nextJob.cutInput.captionPresetId ?? null,
              brandPresetId: nextJob.cutInput.brandPresetId ?? null,
              captionTitle: nextJob.cutInput.metadata?.title,
            };
            await saveClipRecord(clipRecord);
            setClips((prev) => [clipRecord, ...prev]);

            if (copyRes.ok && copyRes.cleanCopyPath) {
              setJobs((prev) =>
                prev.map((j) =>
                  j.id === activeId
                    ? { ...j, stage: 'Adding captions…', progress: 92 }
                    : j,
                ),
              );
              clipRecord = await runCaptionPipelineForClip({
                clip: clipRecord,
                title: nextJob.cutInput.metadata?.title,
                captionPresetId: nextJob.cutInput.captionPresetId,
                brandPresetId: nextJob.cutInput.brandPresetId,
                cleanCopyPath: copyRes.cleanCopyPath,
                cleanCopySizeBytes: copyRes.sizeBytes,
                cleanCopyCreatedAt,
                onStage: (stage, pct) => {
                  setJobs((prev) =>
                    prev.map((j) =>
                      j.id === activeId
                        ? { ...j, stage, progress: Math.max(90, Math.min(99, pct)) }
                        : j,
                    ),
                  );
                },
              });
              if (clipRecord.captionStatus === 'failed') {
                setNotice(
                  `Saved clean clip ${clipRecord.fileName}, but captioning failed: ${clipRecord.captionError || 'Unknown error'} You can retry in Library.`,
                );
              }
            } else {
              setNotice(
                `Saved clean clip ${clipRecord.fileName}, but could not create clean copy for captioning.`,
              );
            }
            setFinishedCreateClip(clipRecord);
          } else {
            await saveClipRecord(clipRecord);
            setClips((prev) => [clipRecord, ...prev]);
            setFinishedCreateClip(clipRecord);
          }

          let savedMethod: 'folder' | 'download' | 'disk' = result.outputPath ? 'disk' : 'disk';
          if (!result.outputPath && settings.autoSaveOutput && outputDirHandle && result.blob) {
            const saved = await saveClipToOutput(
              result.blob,
              result.fileName,
              outputDirHandle,
              clashChoice,
            );
            savedMethod = saved.method;
          }

          if (settings.notifyOnFinish) {
            notifyJobComplete(result.fileName);
          }

          const finishedAt = Date.now();
          const doneJob: QueueJob = {
            ...nextJob,
            status: 'done',
            progress: 100,
            stage: 'Complete',
            step: 'saving',
            encoderUsed: result.encoderUsed,
            retriedOnCpu: result.retriedOnCpu,
            result,
            savedClipId: clipRecord.id,
            savedMethod,
            startedAt,
            finishedAt,
          };

          setJobs((prev) => prev.map((j) => (j.id === activeId ? doneJob : j)));
          await saveJobRecord(toPersistedJobRecord(doneJob));
        } catch (err) {
          const isCancelled = err instanceof CutEngineError && err.code === 'CANCELLED';
          const message =
            err instanceof Error
              ? err.message
              : 'Clip cut failed. Retry this job or switch row to Exact mode.';
          const logPath = !isCancelled ? extractFailureLogPath(message) : undefined;

          const latestVersion = jobsRef.current.find((j) => j.id === activeId) ?? nextJob;
          const retriesUsed = latestVersion.retryCount ?? 0;

          if (!isCancelled && retriesUsed < settings.autoRetryFailed) {
            const nextRetry = retriesUsed + 1;
            const retryJob: QueueJob = {
              ...latestVersion,
              status: 'queued',
              progress: 0,
              stage: `Auto-retrying (${nextRetry}/${settings.autoRetryFailed})`,
              step: undefined,
              detail: message,
              error: undefined,
              logPath,
              retryCount: nextRetry,
            };
            setJobs((prev) => prev.map((j) => (j.id === activeId ? retryJob : j)));
            await saveJobRecord(toPersistedJobRecord(retryJob));
          } else {
            const finishedAt = Date.now();
            const terminalJob: QueueJob = {
              ...latestVersion,
              status: isCancelled ? 'cancelled' : 'failed',
              stage: isCancelled ? 'Cancelled' : 'Failed',
              error: isCancelled ? undefined : message,
              logPath,
              startedAt,
              finishedAt,
            };

            setJobs((prev) => prev.map((j) => (j.id === activeId ? terminalJob : j)));
            await saveJobRecord(toPersistedJobRecord(terminalJob));
          }
        } finally {
          activeWorkersRef.current.delete(activeId);

          // Close source handles when no queued or running jobs remain referencing them
          const candidateCloseIds = new Set<string>([sourceId]);
          if (nextJob.cutInput.parts) {
            for (const p of nextJob.cutInput.parts) candidateCloseIds.add(p.sourceId);
          }

          for (const cid of candidateCloseIds) {
            const stillHasSourceJobs = jobsRef.current.some(
              (j) =>
                j.id !== activeId &&
                (j.status === 'queued' || j.status === 'running') &&
                (j.sourceId === cid || Boolean(j.cutInput.parts?.some((p) => p.sourceId === cid))),
            );
            if (!stillHasSourceJobs && openSourcesRef.current.has(cid)) {
              openSourcesRef.current.delete(cid);
              syncOpenSourceIds();
              await engine.closeSource(cid).catch(() => {});
            }
          }

          setQueueTick((t) => t + 1);
        }
      })();
    }
  }, [
    effectiveDesktopOutputDir,
    jobs,
    queueTick,
    outputDirHandle,
    resolveOutputClashBehavior,
    settings.autoRetryFailed,
    settings.autoSaveOutput,
    settings.hardwareAcceleration,
    settings.notifyOnFinish,
    settings.queueConcurrency,
    runCaptionPipelineForClip,
    syncOpenSourceIds,
  ]);

  const handleCancelJob = useCallback(async (jobId: string) => {
    const runningWorker = activeWorkersRef.current.get(jobId);
    if (runningWorker) {
      await runningWorker.engine.cancel(jobId);
    }
    const target = jobsRef.current.find((j) => j.id === jobId);
    const finishedAt = Date.now();
    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId && (j.status === 'running' || j.status === 'queued')
          ? { ...j, status: 'cancelled', stage: 'Cancelled', finishedAt }
          : j,
      ),
    );
    if (target && target.status === 'queued') {
      await saveJobRecord(
        toPersistedJobRecord({
          ...target,
          status: 'cancelled',
          stage: 'Cancelled',
          finishedAt,
        }),
      );
    }
  }, []);

  const handleCancelAllPending = useCallback(async () => {
    for (const worker of activeWorkersRef.current.values()) {
      await worker.engine.cancel(worker.jobId);
    }
    const finishedAt = Date.now();
    const updatedQueued: QueueJob[] = [];
    setJobs((prev) =>
      prev.map((j) => {
        if (j.status === 'running' || j.status === 'queued') {
          const next = { ...j, status: 'cancelled' as const, stage: 'Cancelled', finishedAt };
          if (j.status === 'queued') updatedQueued.push(next);
          return next;
        }
        return j;
      }),
    );
    if (updatedQueued.length > 0) {
      await saveManyJobRecords(updatedQueued.map(toPersistedJobRecord));
    }
  }, []);

  const handleRetryJob = useCallback(async (jobId: string) => {
    const target = jobsRef.current.find((j) => j.id === jobId);
    if (!target) return;
    const retried: QueueJob = {
      ...target,
      status: 'queued',
      progress: 0,
      stage: 'Waiting in queue (retry)',
      step: undefined,
      detail: undefined,
      error: undefined,
      logPath: undefined,
      result: undefined,
      finishedAt: undefined,
    };
    setJobs((prev) => prev.map((j) => (j.id === jobId ? retried : j)));
    await saveJobRecord(toPersistedJobRecord(retried));
  }, []);

  const handleRetryAllFailed = useCallback(async () => {
    const failed = jobsRef.current.filter((j) => j.status === 'failed');
    if (failed.length === 0) return;
    const failedSet = new Set(failed.map((f) => f.id));
    const retriedList: QueueJob[] = [];
    setJobs((prev) =>
      prev.map((j) => {
        if (!failedSet.has(j.id)) return j;
        const next: QueueJob = {
          ...j,
          status: 'queued',
          progress: 0,
          stage: 'Waiting in queue (retry)',
          step: undefined,
          detail: undefined,
          error: undefined,
          logPath: undefined,
          result: undefined,
          finishedAt: undefined,
        };
        retriedList.push(next);
        return next;
      }),
    );
    await saveManyJobRecords(retriedList.map(toPersistedJobRecord));
  }, []);

  const handleRemoveJob = useCallback(async (jobId: string) => {
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
    await deleteJobRecord(jobId);
  }, []);

  const handleClearFinished = useCallback(async () => {
    setJobs((prev) => prev.filter((j) => j.status !== 'done'));
    await clearJobRecordsByFilter((j) => j.status === 'done');
  }, []);

  const handleClearFailed = useCallback(async () => {
    setJobs((prev) =>
      prev.filter((j) => j.status !== 'failed' && j.status !== 'cancelled' && j.status !== 'skipped'),
    );
    await clearJobRecordsByFilter(
      (j) => j.status === 'failed' || j.status === 'cancelled' || j.status === 'skipped',
    );
  }, []);

  const handleClearAllHistory = useCallback(async () => {
    setJobs((prev) => prev.filter((j) => j.status === 'queued' || j.status === 'running'));
    await clearJobRecordsByFilter((j) => j.status !== 'queued' && j.status !== 'running');
  }, []);

  const handleRevealClip = useCallback(async (filePath: string) => {
    if (!window.clipperDesktop) return;
    await window.clipperDesktop.files.revealInFolder(filePath);
  }, []);

  const handleOpenLog = useCallback(async (logPath: string) => {
    if (!window.clipperDesktop) return;
    await window.clipperDesktop.files.openPath(logPath);
  }, []);

  const handleSaveClip = useCallback(
    async (clip: Pick<SavedClipRecord, 'blob' | 'fileName' | 'filePath'>) => {
      if (clip.filePath && window.clipperDesktop) {
        await window.clipperDesktop.files.revealInFolder(clip.filePath);
        return;
      }
      if (!clip.blob) {
        setNotice('Video file is only stored on disk.');
        return;
      }
      const res = await saveClipToOutput(clip.blob, clip.fileName, outputDirHandle, 'rename');
      setNotice(
        res.method === 'folder'
          ? `Saved ${res.savedName} to output folder.`
          : `Downloaded ${res.savedName}.`,
      );
    },
    [outputDirHandle],
  );

  const handleRenameClip = useCallback(
    async (id: string, newName: string) => {
      const target = clips.find((c) => c.id === id);
      if (!target) return;

      const dotIdx = target.fileName.lastIndexOf('.');
      const ext = dotIdx !== -1 ? target.fileName.slice(dotIdx) : '.mp4';
      const safeBase =
        newName
          .replace(/\.[^.]+$/, '')
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
          .trim() || target.name;
      let nextFileName = `${safeBase}${ext}`;
      let nextFilePath = target.filePath;

      if (target.filePath && window.clipperDesktop) {
        const res = await window.clipperDesktop.files.renameFile(target.filePath, safeBase);
        if (!res.ok) {
          setNotice(res.error || 'Could not rename clip file on disk.');
          return;
        }
        nextFilePath = res.newPath ?? target.filePath;
        nextFileName = res.fileName ?? nextFileName;
      } else if (outputDirHandle) {
        await renameFileInOutputDirectory(outputDirHandle, target.fileName, nextFileName);
      }

      const updated: SavedClipRecord = {
        ...target,
        name: safeBase,
        fileName: nextFileName,
        filePath: nextFilePath,
      };
      await saveClipRecord(updated);
      setClips((prev) => prev.map((c) => (c.id === id ? updated : c)));
      setNotice(`Renamed clip to ${nextFileName}.`);
    },
    [clips, outputDirHandle],
  );

  const handleDeleteClips = useCallback(
    async (ids: string[]) => {
      const idSet = new Set(ids);
      const targets = clips.filter((c) => idSet.has(c.id));
      const remaining = clips.filter((c) => !idSet.has(c.id));
      const deletedCleanPaths = new Set<string>();
      const deletedProjectIds = new Set<string>();

      for (const clip of targets) {
        await deleteClipRecord(clip.id);
        if (window.clipperDesktop) {
          // Keep the saved clean copy on disk if ANY remaining clip (e.g. a captioned version) still needs it!
          if (clip.cleanCopyPath) {
            const key = normalizePathKey(clip.cleanCopyPath);
            if (!deletedCleanPaths.has(key) && shouldDeleteCleanCopy(remaining, clip.cleanCopyPath)) {
              deletedCleanPaths.add(key);
              await window.clipperDesktop.captionEditor
                .deleteCleanCopy(clip.cleanCopyPath)
                .catch(() => {});
            }
          }
          const projId = clip.captionProjectId ?? (clip.cleanCopyPath ? clip.id : undefined);
          if (projId && !deletedProjectIds.has(projId) && shouldDeleteCaptionProject(remaining, projId)) {
            deletedProjectIds.add(projId);
            await window.clipperDesktop.captionEditor
              .deleteProject(projId)
              .catch(() => {});
          }
        }
        if (clip.filePath && window.clipperDesktop) {
          await window.clipperDesktop.files.deleteFile(clip.filePath);
        } else if (outputDirHandle) {
          await deleteFileInOutputDirectory(outputDirHandle, clip.fileName);
        }
      }
      setClips(remaining);
      setSelectedCaptionClip((curr) => (curr && idSet.has(curr.id) ? null : curr));
      setFinishedCreateClip((curr) => (curr && idSet.has(curr.id) ? null : curr));
      setNotice(`Deleted ${targets.length} ${targets.length === 1 ? 'version' : 'versions'}.`);
    },
    [clips, outputDirHandle],
  );

  const activeQueueCount = jobs.filter(
    (j) => j.status === 'queued' || j.status === 'running',
  ).length;

  return (
    <div className="flex min-h-screen flex-row bg-[var(--bg-page)] text-[var(--text-primary)]">
      <SidebarNav
        activePage={activePage}
        onNavigate={(page) => {
          if (page === 'audio') setAudioPageVisited(true);
          if (page === 'captions') setCaptionsPageVisited(true);
          setActivePage(page);
        }}
        onNewClip={handleNewClip}
        clipCount={clips.length}
        activeQueueCount={activeQueueCount}
        theme={settings.theme}
        onToggleTheme={handleToggleTheme}
      />

      <div className="min-w-0 flex-1 pb-12">
        {notice && (
          <div role="status" aria-live="polite" className="mx-auto mt-4 max-w-[1280px] px-6">
            <div className="flex items-center justify-between gap-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 text-sm text-[var(--text-primary)] shadow-[var(--shadow-card)]">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="rounded-full px-3 py-1 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)]"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <main>
          {activePage === 'library' && (
            <LibraryPage
              clips={clips}
              jobs={jobs}
              loading={clipsLoading}
              defaultView={settings.libraryDefaultView}
              defaultSort={settings.libraryDefaultSort}
              thumbnailSize={settings.thumbnailSize}
              confirmBeforeDelete={settings.confirmBeforeDelete}
              outputDirName={outputDirName}
              scanningFolder={scanningFolder}
              onRescanFolder={async () => {
                const count = await rescanOutputFolder();
                setNotice(`Scanned folder: ${count} video files checked.`);
              }}
              onPlayClip={(clip) =>
                setModalClip({
                  title: clip.name,
                  fileName: clip.fileName,
                  blob: clip.blob,
                  filePath: clip.filePath,
                  durationSeconds: clip.durationSeconds,
                  layout: clip.layout === 'original' ? 'Original' : clip.layout,
                  sizeBytes: clip.sizeBytes,
                })
              }
              onSaveClip={(clip) => handleSaveClip(clip)}
              onRevealClip={handleRevealClip}
              onAddCaptions={(clip) => {
                setSelectedCaptionClip(clip);
                setCaptionsPageVisited(true);
                setActivePage('captions');
              }}
              onRenameClip={handleRenameClip}
              onDeleteClips={handleDeleteClips}
              onDeleteCleanCopies={handleDeleteCleanCopies}
              onRetryCaptions={handleRetryCaptions}
              onGoToCreate={() => setActivePage('create')}
              onGoToQueue={() => setActivePage('queue')}
            />
          )}

          {activePage === 'create' && (
            <CreatePage
              sources={sources}
              selectedSourceIds={selectedSourceIds}
              focusedSourceId={focusedSourceId}
              includeSubfolders={includeSubfolders}
              probingProgress={probingProgress}
              onToggleIncludeSubfolders={setIncludeSubfolders}
              onAddFiles={handleAddFiles}
              onAddFolder={handleAddFolder}
              onRescanSavedVideos={handleRescanSavedVideos}
              onDropFiles={handleDropFiles}
              onToggleSelectSource={handleToggleSelectSource}
              onSelectAllFiltered={handleSelectAllFiltered}
              onClearSelection={handleClearSelection}
              onFocusSource={setFocusedSourceId}
              onRemoveSources={handleRemoveSources}
              onEnsureProxy={handleEnsureProxy}
              onCancelProxy={handleCancelProxy}
              settings={settings}
              outputDirName={outputDirName}
              existingOutputNames={[
                ...clips.map((c) => c.name),
                ...jobs
                  .filter((j) => j.status === 'queued' || j.status === 'running' || j.status === 'done')
                  .map((j) => j.cutInput.outputName),
              ]}
              onQueueJobs={handleQueueJobs}
              cuts={cuts}
              onChangeCuts={setCuts}
              joinedClips={joinedClips}
              onChangeJoinedClips={setJoinedClips}
              outputCombineMode={outputCombineMode}
              onChangeOutputCombineMode={setOutputCombineMode}
              mergedReelName={mergedReelName}
              onChangeMergedReelName={setMergedReelName}
              finishedClip={finishedCreateClip}
              onDismissFinishedClip={() => setFinishedCreateClip(null)}
            />
          )}

          {(audioPageVisited || activePage === 'audio') && (
            <div className={activePage === 'audio' ? '' : 'hidden'}>
              <AudioPage
                defaultOutputDir={effectiveDesktopOutputDir}
                onRevealPath={handleRevealClip}
              />
            </div>
          )}

          {(captionsPageVisited || activePage === 'captions') && (
            <div className={activePage === 'captions' ? '' : 'hidden'}>
              <CaptionsPage
                clips={clips}
                selectedClip={selectedCaptionClip}
                defaultOutputDir={effectiveDesktopOutputDir}
                onSelectClip={setSelectedCaptionClip}
                onRevealPath={handleRevealClip}
                onClipExported={async (
                  result: CaptionEditorExportResult,
                  sourceName: string,
                  meta?: {
                    groupId?: string;
                    captionProjectId?: string;
                    cleanCopyPath?: string;
                    cleanCopySizeBytes?: number;
                    cleanCopyCreatedAt?: number;
                    cleanCopyDeleted?: boolean;
                    captionPresetId?: string | null;
                    brandPresetId?: string | null;
                    versionKind?: 'captioned' | 'clean';
                    hasCaptionsOrTitles?: boolean;
                  },
                ) => {
                  if (!result.ok || !result.fileName || !result.outputPath) return;
                  let thumbnailDataUrl: string | undefined;
                  if (window.clipperDesktop) {
                    thumbnailDataUrl = await window.clipperDesktop.ffmpeg
                      .generateThumbnail(result.outputPath, result.durationSeconds ?? 0, false)
                      .catch(() => undefined);
                  }
                  const newId = nextLocalId('clip');
                  const groupId = meta?.groupId ?? newId;
                  const versionKind: 'clean' | 'captioned' =
                    meta?.versionKind ?? (meta?.hasCaptionsOrTitles === false ? 'clean' : 'captioned');
                  const versionNumber =
                    versionKind === 'captioned'
                      ? getNextCaptionVersionNumber(clips, groupId)
                      : undefined;
                  const clipRecord: SavedClipRecord = {
                    id: newId,
                    groupId,
                    versionKind,
                    versionNumber,
                    name: result.fileName.replace(/\.[^.]+$/, ''),
                    fileName: result.fileName,
                    filePath: result.outputPath,
                    sourceName,
                    durationSeconds: result.durationSeconds ?? 0,
                    layout: 'original',
                    mode: 'exact',
                    sizeBytes: result.sizeBytes ?? 0,
                    width: result.width ?? 0,
                    height: result.height ?? 0,
                    createdAt: Date.now(),
                    thumbnailDataUrl,
                    missing: false,
                    captionProjectId: meta?.captionProjectId,
                    cleanCopyPath: meta?.cleanCopyPath,
                    cleanCopySizeBytes: meta?.cleanCopySizeBytes,
                    cleanCopyCreatedAt: meta?.cleanCopyCreatedAt,
                    cleanCopyDeleted: meta?.cleanCopyDeleted,
                    captionStatus: versionKind === 'captioned' ? 'captioned' : undefined,
                    captionPresetId: meta?.captionPresetId,
                    brandPresetId: meta?.brandPresetId,
                  };
                  await saveClipRecord(clipRecord);
                  setClips((prev) => [clipRecord, ...prev]);
                  setNotice(`Saved ${result.fileName} and added it to Library.`);
                }}
                onClipReplaced={handleClipReplaced}
              />
            </div>
          )}

          {activePage === 'queue' && (
            <QueuePage
              jobs={jobs}
              savedClips={clips}
              openSourceIds={openSourceIds}
              onCancelJob={handleCancelJob}
              onCancelAllPending={handleCancelAllPending}
              onRetryJob={handleRetryJob}
              onRetryAllFailed={handleRetryAllFailed}
              onRemoveJob={handleRemoveJob}
              onClearFinished={handleClearFinished}
              onClearFailed={handleClearFailed}
              onClearAllHistory={handleClearAllHistory}
              onPlayClip={(clip) =>
                setModalClip({
                  title: clip.name,
                  fileName: clip.fileName,
                  blob: clip.blob,
                  filePath: clip.filePath,
                  durationSeconds: clip.durationSeconds,
                  layout: clip.layout === 'original' ? 'Original' : clip.layout,
                  sizeBytes: clip.sizeBytes,
                })
              }
              onPlayJobResult={(job) => {
                if (!job.result) return;
                setModalClip({
                  title: job.cutInput.outputName,
                  fileName: job.result.fileName,
                  blob: job.result.blob,
                  filePath: job.result.outputPath,
                  durationSeconds: job.result.durationSeconds,
                  layout: job.cutInput.layout === 'original' ? 'Original' : job.cutInput.layout,
                  sizeBytes: job.result.sizeBytes,
                });
              }}
              onSaveClip={(clip) => handleSaveClip(clip)}
              onRevealClip={handleRevealClip}
              onOpenLog={handleOpenLog}
              onGoToCreate={() => setActivePage('create')}
              onGoToLibrary={() => setActivePage('library')}
            />
          )}

          {activePage === 'settings' && (
            <SettingsPage
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              outputDirHandle={outputDirHandle}
              outputDirPath={effectiveDesktopOutputDir}
              outputDirPermission={outputDirPermission}
              outputDirMessage={outputDirMessage}
              onPickOutputFolder={handlePickOutputFolder}
              onPickSavedVideosFolder={handlePickSavedVideosFolder}
              onRequestOutputPermission={handleRequestOutputPermission}
              onClearOutputFolder={handleClearOutputFolder}
              onRegenerateThumbnails={handleRegenerateThumbnails}
              onRescanFolder={rescanOutputFolder}
              onClearAppCache={handleClearAppCache}
              engineName={engineRef.current.name}
              encoderInfo={encoderInfo}
              onRefreshEncoders={handleRefreshEncoders}
              onGetCleanCopiesStats={handleGetCleanCopiesStats}
              onDeleteAllCleanCopies={handleDeleteAllCleanCopies}
            />
          )}
        </main>
      </div>

      {/* Existing File Prompt Modal when nameClashBehavior === 'ask' */}
      {clashPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Output file already exists"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
        >
          <div className="w-full max-w-md rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-2xl space-y-4">
            <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
              Output file already exists
            </h2>
            <p className="text-sm text-[var(--text-secondary)]">
              <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                {clashPrompt.fileName}
              </span>{' '}
              already exists in the output directory. Skip cutting this clip or keep both files
              with auto-numbering?
            </p>

            {clashPrompt.batchId && (
              <label className="flex cursor-pointer items-center gap-2.5 rounded-2xl bg-[var(--bg-input)] px-3.5 py-2.5 text-xs font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={clashPrompt.applyToBatch}
                  onChange={(e) =>
                    setClashPrompt((curr) =>
                      curr ? { ...curr, applyToBatch: e.target.checked } : null,
                    )
                  }
                  className="h-4 w-4 rounded accent-[#F26B35]"
                />
                <span>Apply this choice to remaining existing files in batch</span>
              </label>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const { resolve, applyToBatch } = clashPrompt;
                  setClashPrompt(null);
                  resolve('skip', applyToBatch);
                }}
                className="min-h-[40px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
              >
                Skip
              </button>
              <button
                type="button"
                onClick={() => {
                  const { resolve, applyToBatch } = clashPrompt;
                  setClashPrompt(null);
                  resolve('rename', applyToBatch);
                }}
                className="min-h-[40px] rounded-full bg-[var(--btn-primary-bg)] px-4 py-2 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
              >
                Keep both (Auto-rename)
              </button>
            </div>
          </div>
        </div>
      )}

      {modalClip && (
        <VideoModal
          title={modalClip.title}
          fileName={modalClip.fileName}
          blob={modalClip.blob}
          filePath={modalClip.filePath}
          durationSeconds={modalClip.durationSeconds}
          layout={modalClip.layout}
          sizeBytes={modalClip.sizeBytes}
          onClose={() => setModalClip(null)}
          onDownload={() =>
            handleSaveClip({
              blob: modalClip.blob,
              fileName: modalClip.fileName,
              filePath: modalClip.filePath,
            })
          }
        />
      )}
    </div>
  );
}
