import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  BookmarkPlus,
  Check,
  Download,
  Edit3,
  FileText,
  Film,
  FolderOpen,
  Grid,
  ImagePlus,
  Italic,
  Layers,
  Merge,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Sparkles,
  Subtitles,
  Trash2,
  Type,
  Upload,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import {
  ChangeEvent,
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  cuesToSrt,
  estimateTextOverlayBoundsPercent,
  generateAssScript,
  parseSrtToCues,
  regroupCuesByWordsPerCaption,
  synthesizeWordTimings,
} from '../captions/assGenerator';
import {
  computeLogoHalfExtentsPercent,
  computeWatermarkHalfExtentsPercent,
  DEFAULT_BRANDING,
  loadUserBrandPresets,
  saveUserBrandPresets,
  snapBrandPosition,
} from '../captions/branding';
import {
  applyPositionsToAll,
  applyStyleToAll,
  cloneBranding,
  cloneClip,
  cloneTitles,
  countCustomTargets,
  createBulkClip,
  createEmptyBulkBatch,
  diffBrandingChanges,
  getAdjacentClipId,
  getNextReviewClipId,
  loadBulkBatch,
  saveBulkBatch,
} from '../captions/bulk';
import { ensureBundledCaptionFontsLoaded } from '../captions/fontLoader';
import {
  BUILT_IN_CAPTION_PRESETS,
  createTitleOverlay,
  DEFAULT_CAPTION_STYLE,
  DEFAULT_TITLE_STYLE,
  loadUserCaptionPresets,
  saveUserCaptionPresets,
} from '../captions/presets';
import {
  BaseTextStyle,
  BrandCorner,
  BrandingConfig,
  BrandPreset,
  BulkBatchState,
  BulkCaptionClip,
  CAPTION_FONTS,
  CaptionAlignment,
  CaptionAnimation,
  CaptionCue,
  CaptionEditorExportResult,
  CaptionEditorProgressEvent,
  CaptionFontFamily,
  CaptionPreset,
  CaptionProject,
  CaptionStyle,
  TitleAnimation,
  TitleOverlay,
} from '../captions/types';
import { BrandingTab } from '../components/captions/BrandingTab';
import { BulkLibraryPickerModal } from '../components/captions/BulkLibraryPickerModal';
import { BulkQueuePanel } from '../components/captions/BulkQueuePanel';
import { JassubOverlay } from '../components/captions/JassubOverlay';
import { RangeSlider } from '../components/RangeSlider';
import Select from '../components/Select';
import { SavedClipRecord } from '../utils/storage';
import {
  getClipGroupId,
  getClipVersionKind,
  getNextNumberedCaptionBaseName,
} from '../utils/libraryGroups';
import { formatShortTime } from '../utils/time';

export interface CaptionExportLinkMeta {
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
}

interface CaptionsPageProps {
  clips: SavedClipRecord[];
  selectedClip: SavedClipRecord | null;
  defaultOutputDir: string;
  onSelectClip: (clip: SavedClipRecord | null) => void;
  onClipExported: (
    result: CaptionEditorExportResult,
    sourceName: string,
    meta?: CaptionExportLinkMeta,
  ) => Promise<void>;
  onClipReplaced?: (clipId: string, result: CaptionEditorExportResult) => Promise<void>;
  onRevealPath?: (filePath: string) => Promise<void> | void;
}

type InspectorTab = 'style' | 'transcript' | 'titles' | 'branding';

const BRAND_LOGO_DRAG_TARGET = '__brand_logo__';
const BRAND_WATERMARK_DRAG_TARGET = '__brand_watermark__';

interface ActiveDragState {
  target: 'caption' | string; // 'caption', brand target, or title overlay id
  rectLeft: number;
  rectTop: number;
  rectWidth: number;
  rectHeight: number;
  offsetXPct: number;
  offsetYPct: number;
}

let cachedMeasureCtx: CanvasRenderingContext2D | null = null;
function measureAssLineWidthPx(line: string, fontPx: number, style: BaseTextStyle): number {
  const fallback = line.length * fontPx * (style.uppercase ? 0.62 : 0.52);
  if (typeof document === 'undefined') return fallback;
  if (!cachedMeasureCtx) {
    cachedMeasureCtx = document.createElement('canvas').getContext('2d');
  }
  if (!cachedMeasureCtx) return fallback;
  const weight = style.bold ? '700' : '400';
  const slant = style.italic ? 'italic' : 'normal';
  cachedMeasureCtx.font = `${slant} ${weight} ${fontPx}px "${style.fontFamily}", sans-serif`;
  return cachedMeasureCtx.measureText(line).width;
}

const CAPTION_ANIMATION_OPTIONS: Array<{ value: CaptionAnimation; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'fade', label: 'Fade' },
  { value: 'pop', label: 'Pop' },
  { value: 'slide-up', label: 'Slide Up' },
  { value: 'bounce', label: 'Bounce' },
  { value: 'word-highlight', label: 'Word Highlight' },
  { value: 'karaoke', label: 'Karaoke' },
  { value: 'word-by-word', label: 'Word-by-Word' },
];

const TITLE_ANIMATION_OPTIONS: Array<{ value: TitleAnimation; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'fade', label: 'Fade' },
  { value: 'pop', label: 'Pop' },
  { value: 'slide-up', label: 'Slide Up' },
  { value: 'bounce', label: 'Bounce' },
];

const SNAP_THRESHOLD_PCT = 1.8;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function snapPercent(raw: number): { value: number; snapped: boolean } {
  if (Math.abs(raw - 50) <= SNAP_THRESHOLD_PCT) {
    return { value: 50, snapped: true };
  }
  return { value: Math.round(raw * 10) / 10, snapped: false };
}

function basenameFromPath(fullPath: string): string {
  const parts = fullPath.split(/[/\\]/);
  return parts[parts.length - 1] || fullPath;
}

function stemFromName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '') || 'video';
}

const SAMPLE_DURATION_SECONDS = 15;
const SAMPLE_WIDTH = 1080;
const SAMPLE_HEIGHT = 1920;

function createSampleData(): { cues: CaptionCue[]; titles: TitleOverlay[] } {
  const lines: Array<{ id: string; start: number; end: number; words: Array<[string, number, number]> }> = [
    {
      id: 'sample_1',
      start: 0.2,
      end: 2.8,
      words: [
        ['Welcome', 0.2, 0.72],
        ['to', 0.72, 0.94],
        ['the', 0.94, 1.18],
        ['2025', 1.18, 1.75],
        ['caption', 1.75, 2.25],
        ['test!', 2.25, 2.8],
      ],
    },
    {
      id: 'sample_2',
      start: 2.95,
      end: 6.45,
      words: [
        ['This', 2.95, 3.18],
        ['is', 3.18, 3.33],
        ['a', 3.33, 3.45],
        ['much', 3.45, 3.72],
        ['longer', 3.72, 4.06],
        ['line', 4.06, 4.3],
        ['to', 4.3, 4.44],
        ['check', 4.44, 4.72],
        ['wrapping,', 4.72, 5.12],
        ['spacing,', 5.12, 5.52],
        ['and', 5.52, 5.68],
        ['9:16', 5.68, 6.08],
        ['alignment.', 6.08, 6.45],
      ],
    },
    {
      id: 'sample_3',
      start: 6.65,
      end: 9.35,
      words: [
        ['Try', 6.65, 6.95],
        ['all', 6.95, 7.22],
        ['6', 7.22, 7.48],
        ['fonts,', 7.48, 7.92],
        ['5', 7.92, 8.18],
        ['presets,', 8.18, 8.68],
        ['and', 8.68, 8.9],
        ['colors?', 8.9, 9.35],
      ],
    },
    {
      id: 'sample_4',
      start: 9.55,
      end: 12.25,
      words: [
        ['Drag', 9.55, 9.9],
        ['captions', 9.9, 10.42],
        ['to', 10.42, 10.58],
        ['snap', 10.58, 10.92],
        ['to', 10.92, 11.08],
        ['50%', 11.08, 11.55],
        ['center—fast!', 11.55, 12.25],
      ],
    },
    {
      id: 'sample_5',
      start: 12.45,
      end: 14.9,
      words: [
        ['100%', 12.45, 12.98],
        ['offline', 12.98, 13.45],
        ['preview:', 13.45, 13.95],
        ['zero', 13.95, 14.28],
        ['video', 14.28, 14.58],
        ['needed.', 14.58, 14.9],
      ],
    },
  ];

  const cues: CaptionCue[] = lines.map((line) => ({
    id: line.id,
    start: line.start,
    end: line.end,
    text: line.words.map(([w]) => w).join(' '),
    words: line.words.map(([text, start, end]) => ({ text, start, end })),
  }));

  const titles: TitleOverlay[] = [
    {
      id: 'sample_title_1',
      text: 'Caption Test',
      wholeClip: true,
      start: 0,
      end: SAMPLE_DURATION_SECONDS,
      style: {
        ...DEFAULT_TITLE_STYLE,
        posX: 50,
        posY: 16,
      },
    },
  ];

  return { cues, titles };
}

export function CaptionsPage({
  clips,
  selectedClip,
  defaultOutputDir,
  onSelectClip,
  onClipExported,
  onClipReplaced,
  onRevealPath,
}: CaptionsPageProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const localVideoInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  const [localFile, setLocalFile] = useState<{
    filePath?: string;
    fileName: string;
    objectUrl?: string;
    duration?: number;
    width?: number;
    height?: number;
  } | null>(null);

  const [isSampleMode, setIsSampleMode] = useState(false);
  const [videoDims, setVideoDims] = useState<{ width: number; height: number }>({
    width: 1920,
    height: 1080,
  });
  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const sampleTimerRef = useRef<{ lastTs: number; time: number } | null>(null);

  const [cues, setCues] = useState<CaptionCue[]>([]);
  const [titles, setTitles] = useState<TitleOverlay[]>([]);
  const [selectedTitleId, setSelectedTitleId] = useState<string | null>(null);
  const [style, setStyle] = useState<CaptionStyle>(DEFAULT_CAPTION_STYLE);
  const [activePresetId, setActivePresetId] = useState<string>('builtin_clean');
  const [userPresets, setUserPresets] = useState<CaptionPreset[]>([]);
  const [savingPresetName, setSavingPresetName] = useState<string | null>(null);
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);
  const [renamePresetText, setRenamePresetText] = useState('');

  const [branding, setBranding] = useState<BrandingConfig>(DEFAULT_BRANDING);
  const brandingRef = useRef<BrandingConfig>(branding);
  brandingRef.current = branding;
  const [brandPresets, setBrandPresets] = useState<BrandPreset[]>([]);
  const [activeBrandPresetId, setActiveBrandPresetId] = useState<string | null>(null);

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('style');
  const [language, setLanguage] = useState<'auto' | 'en'>('auto');
  const [fromCache, setFromCache] = useState(false);
  const [showSafeGuides, setShowSafeGuides] = useState(false);

  const [linkedProject, setLinkedProject] = useState<CaptionProject | null>(null);
  const [linkedProjectLoading, setLinkedProjectLoading] = useState(false);
  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const [titlesEnabled, setTitlesEnabled] = useState(true);
  const [exportChoiceModalOpen, setExportChoiceModalOpen] = useState(false);
  const linkedProjectHydratedRef = useRef<string | null>(null);
  const linkedProjectSkipCachedRef = useRef<string | null>(null);
  const linkedProjectSaveTimerRef = useRef<number | null>(null);

  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const [snapGuideX, setSnapGuideX] = useState(false);
  const [snapGuideY, setSnapGuideY] = useState(false);
  const [snapCorner, setSnapCorner] = useState<BrandCorner | null>(null);

  const [activeJob, setActiveJob] = useState<{
    jobId: string;
    kind: 'transcribe' | 'export';
    progress: number;
    stage: string;
  } | null>(null);

  const [banner, setBanner] = useState<{
    tone: 'info' | 'ok' | 'error';
    text: string;
    revealPath?: string;
  } | null>(null);
  const [overlayError, setOverlayError] = useState<string | null>(null);

  const isDesktop = Boolean(window.clipperDesktop);

  // Bulk mode state & refs (persisted separately so single-video mode stays unchanged)
  const [editorMode, setEditorMode] = useState<'single' | 'bulk'>('single');
  const [bulkBatch, setBulkBatch] = useState<BulkBatchState>(createEmptyBulkBatch);
  const bulkBatchRef = useRef<BulkBatchState>(bulkBatch);
  bulkBatchRef.current = bulkBatch;
  const bulkHydratedRef = useRef(false);
  const bulkActiveClipIdRef = useRef<string | null>(null);
  const bulkSwitchingRef = useRef(false);
  const bulkSaveTimerRef = useRef<number | null>(null);
  const bulkFilesInputRef = useRef<HTMLInputElement | null>(null);

  const [bulkLibraryPickerOpen, setBulkLibraryPickerOpen] = useState(false);
  const [isBulkTranscribing, setIsBulkTranscribing] = useState(false);
  const bulkTranscribeRunningRef = useRef(false);
  const bulkTranscribeCancelRef = useRef(false);
  const bulkActiveTranscribeJobIdRef = useRef<string | null>(null);

  const [isBulkExporting, setIsBulkExporting] = useState(false);
  const bulkExportCancelRef = useRef(false);
  const bulkActiveExportJobIdRef = useRef<string | null>(null);
  const [bulkExportProgress, setBulkExportProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
    percent: number;
  } | null>(null);

  const [bulkUndo, setBulkUndo] = useState<{
    snapshot: BulkCaptionClip[];
    label: string;
  } | null>(null);
  const [pendingCustomConfirm, setPendingCustomConfirm] = useState<{
    kind: 'positions' | 'style';
    count: number;
  } | null>(null);

  const singleSnapshotRef = useRef<{
    cues: CaptionCue[];
    titles: TitleOverlay[];
    selectedTitleId: string | null;
    style: CaptionStyle;
    branding: BrandingConfig;
    videoDims: { width: number; height: number };
    duration: number;
    currentTime: number;
    fromCache: boolean;
    isSampleMode: boolean;
  } | null>(null);

  const scheduleBulkSave = useCallback((next: BulkBatchState, immediate = false) => {
    bulkBatchRef.current = next;
    if (bulkSaveTimerRef.current !== null) {
      window.clearTimeout(bulkSaveTimerRef.current);
      bulkSaveTimerRef.current = null;
    }
    if (immediate) {
      void saveBulkBatch(next);
      return;
    }
    bulkSaveTimerRef.current = window.setTimeout(() => {
      bulkSaveTimerRef.current = null;
      void saveBulkBatch(bulkBatchRef.current);
    }, 250);
  }, []);

  const updateBulkBatch = useCallback(
    (updater: (prev: BulkBatchState) => BulkBatchState, immediate = false) => {
      setBulkBatch((prev) => {
        const next = updater(prev);
        scheduleBulkSave(next, immediate);
        return next;
      });
    },
    [scheduleBulkSave],
  );

  const markActiveBulkCustom = useCallback(
    (flags: { positions?: boolean; style?: boolean }) => {
      if (editorMode !== 'bulk') return;
      const activeId = bulkActiveClipIdRef.current;
      if (!activeId) return;
      if (!flags.positions && !flags.style) return;
      updateBulkBatch((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => {
          if (c.id !== activeId) return c;
          const nextPos = flags.positions ? true : c.customPositions;
          const nextStyle = flags.style ? true : c.customStyle;
          if (nextPos === c.customPositions && nextStyle === c.customStyle) return c;
          return { ...c, customPositions: nextPos, customStyle: nextStyle };
        }),
      }));
    },
    [editorMode, updateBulkBatch],
  );

  // Load bundled OFL fonts via relative FontFace API, presets, and saved bulk batch
  useEffect(() => {
    void ensureBundledCaptionFontsLoaded();
    void loadUserCaptionPresets().then((loaded) => {
      setUserPresets(loaded);
    });
    void loadUserBrandPresets().then((loaded) => {
      setBrandPresets(loaded);
    });
    void loadBulkBatch().then((loaded) => {
      setBulkBatch(loaded);
      bulkBatchRef.current = loaded;
      bulkHydratedRef.current = true;
    });
    return () => {
      if (bulkSaveTimerRef.current !== null) {
        window.clearTimeout(bulkSaveTimerRef.current);
        void saveBulkBatch(bulkBatchRef.current);
      }
    };
  }, []);

  const activeBulkClip = useMemo(
    () =>
      editorMode === 'bulk'
        ? bulkBatch.clips.find((c) => c.id === bulkBatch.selectedClipId) ?? null
        : null,
    [editorMode, bulkBatch.clips, bulkBatch.selectedClipId],
  );

  const activeLinkedProject =
    editorMode === 'single' &&
    !localFile &&
    !isSampleMode &&
    selectedClip &&
    linkedProject?.clipId === selectedClip.id
      ? linkedProject
      : null;

  const isCleanCopyDeleted = Boolean(
    editorMode === 'single' &&
      !localFile &&
      !isSampleMode &&
      selectedClip &&
      (selectedClip.cleanCopyDeleted || activeLinkedProject?.cleanCopyDeleted),
  );

  const isEditingDisabled = isCleanCopyDeleted;

  // Resolve active video source details
  const activeSource = useMemo(() => {
    if (editorMode === 'bulk') {
      if (!activeBulkClip) return null;
      return {
        key: activeBulkClip.id,
        filePath: activeBulkClip.filePath,
        fileName: activeBulkClip.fileName,
        mediaUrl: window.clipperDesktop
          ? window.clipperDesktop.files.getMediaUrl(activeBulkClip.filePath)
          : '',
      };
    }
    if (localFile) {
      return {
        key: localFile.filePath || localFile.objectUrl || localFile.fileName,
        filePath: localFile.filePath,
        fileName: localFile.fileName,
        mediaUrl:
          localFile.filePath && window.clipperDesktop
            ? window.clipperDesktop.files.getMediaUrl(localFile.filePath)
            : localFile.objectUrl || '',
      };
    }
    if (selectedClip) {
      const preferredCleanPath =
        !selectedClip.cleanCopyDeleted && !activeLinkedProject?.cleanCopyDeleted
          ? activeLinkedProject?.cleanCopyPath || selectedClip.cleanCopyPath
          : undefined;
      if (preferredCleanPath && window.clipperDesktop) {
        return {
          key: `clean:${preferredCleanPath}`,
          filePath: preferredCleanPath,
          fileName: selectedClip.fileName,
          mediaUrl: window.clipperDesktop.files.getMediaUrl(preferredCleanPath),
          isCleanCopy: true,
        };
      }
      if (selectedClip.filePath && window.clipperDesktop) {
        return {
          key: selectedClip.filePath,
          filePath: selectedClip.filePath,
          fileName: selectedClip.fileName,
          mediaUrl: window.clipperDesktop.files.getMediaUrl(selectedClip.filePath),
          isCleanCopy: false,
        };
      }
      if (selectedClip.blob) {
        if (blobUrlRef.current) {
          URL.revokeObjectURL(blobUrlRef.current);
        }
        const url = URL.createObjectURL(selectedClip.blob);
        blobUrlRef.current = url;
        return {
          key: selectedClip.id,
          filePath: undefined,
          fileName: selectedClip.fileName,
          mediaUrl: url,
          isCleanCopy: false,
        };
      }
    }
    return null;
  }, [editorMode, activeBulkClip, localFile, selectedClip, activeLinkedProject]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
      if (linkedProjectSaveTimerRef.current !== null) {
        window.clearTimeout(linkedProjectSaveTimerRef.current);
      }
    };
  }, []);

  // Load linked caption project (if any) when a Library clip is explicitly chosen
  useEffect(() => {
    if (!selectedClip) {
      linkedProjectHydratedRef.current = null;
      linkedProjectSkipCachedRef.current = null;
      setLinkedProject(null);
      setLinkedProjectLoading(false);
      return;
    }

    const clipId = selectedClip.id;
    let cancelled = false;
    setEditorMode('single');
    setIsSampleMode(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setLocalFile(null);
    setCues([]);
    setTitles([]);
    setSelectedTitleId(null);
    setCaptionsEnabled(true);
    setTitlesEnabled(true);
    if (selectedClip.width && selectedClip.height) {
      setVideoDims({ width: selectedClip.width, height: selectedClip.height });
    }
    if (selectedClip.durationSeconds > 0) {
      setDuration(selectedClip.durationSeconds);
    }

    const bridge = window.clipperDesktop?.captionEditor;
    if (!bridge || (!selectedClip.captionProjectId && !selectedClip.cleanCopyPath && !selectedClip.cleanCopyDeleted)) {
      linkedProjectHydratedRef.current = null;
      linkedProjectSkipCachedRef.current = null;
      setLinkedProject(null);
      setLinkedProjectLoading(false);
      return;
    }

    linkedProjectSkipCachedRef.current = clipId;
    linkedProjectHydratedRef.current = null;
    setLinkedProjectLoading(true);
    const projectIdToLoad = selectedClip.captionProjectId || clipId;
    bridge
      .loadProject(projectIdToLoad)
      .then((proj) => {
        if (cancelled) return;
        if (proj) {
          setLinkedProject({
            ...proj,
            cleanCopyDeleted: Boolean(proj.cleanCopyDeleted || selectedClip.cleanCopyDeleted),
            cleanCopyPath: selectedClip.cleanCopyDeleted ? undefined : proj.cleanCopyPath,
          });
          setCues(proj.cues ?? []);
          setTitles(proj.titles ?? []);
          setSelectedTitleId(proj.titles?.[0]?.id ?? null);
          setStyle({ ...DEFAULT_CAPTION_STYLE, ...(proj.style ?? {}) });
          setBranding({
            logo: { ...DEFAULT_BRANDING.logo, ...(proj.branding?.logo ?? {}) },
            watermark: { ...DEFAULT_BRANDING.watermark, ...(proj.branding?.watermark ?? {}) },
          });
          setCaptionsEnabled(proj.captionsEnabled !== false);
          setTitlesEnabled(proj.titlesEnabled !== false);
          if (proj.width > 0 && proj.height > 0) {
            setVideoDims({ width: proj.width, height: proj.height });
          }
          if (proj.durationSeconds > 0) {
            setDuration(proj.durationSeconds);
          }
          setLanguage(proj.language === 'en' ? 'en' : 'auto');
          setFromCache(Boolean(proj.fromCache));
          setActivePresetId(proj.captionPresetId ?? 'builtin_clean');
          setActiveBrandPresetId(proj.brandPresetId ?? null);
          linkedProjectHydratedRef.current = clipId;
          setBanner({
            tone: 'info',
            text:
              proj.cleanCopyDeleted || selectedClip.cleanCopyDeleted
                ? 'Clean copy was deleted. Caption editing and re-export are disabled, but you can still export .srt.'
                : 'Loaded saved caption project from clean copy (no re-transcription needed).',
          });
        } else {
          linkedProjectSkipCachedRef.current = null;
          setLinkedProject(null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          linkedProjectSkipCachedRef.current = null;
          setLinkedProject(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLinkedProjectLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedClip?.id]);

  // Keep cleanCopyDeleted flag synchronized if Library deletes the clean copy while clip is open
  useEffect(() => {
    if (!selectedClip || !linkedProject || linkedProject.clipId !== selectedClip.id) return;
    if (selectedClip.cleanCopyDeleted && !linkedProject.cleanCopyDeleted) {
      setLinkedProject((prev) =>
        prev
          ? {
              ...prev,
              cleanCopyDeleted: true,
              cleanCopyPath: undefined,
              cleanCopySizeBytes: undefined,
            }
          : prev,
      );
    }
  }, [selectedClip?.id, selectedClip?.cleanCopyDeleted, linkedProject]);

  // Timer-driven playback for sample mode so animations & word timings play smoothly
  useEffect(() => {
    if (!isSampleMode || !isPlaying) {
      sampleTimerRef.current = null;
      return;
    }

    let rafId = 0;
    sampleTimerRef.current = { lastTs: performance.now(), time: currentTime };

    const tick = (now: number) => {
      const state = sampleTimerRef.current;
      if (!state) return;
      const dt = Math.max(0, (now - state.lastTs) / 1000);
      state.lastTs = now;
      const next = Math.min(SAMPLE_DURATION_SECONDS, state.time + dt);
      state.time = next;
      setCurrentTime(next);
      if (next >= SAMPLE_DURATION_SECONDS) {
        setIsPlaying(false);
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      sampleTimerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSampleMode, isPlaying]);

  // Check for cached transcript when source or language changes (single mode only, skip for linked caption projects)
  useEffect(() => {
    if (editorMode === 'bulk') return;
    if (
      !localFile &&
      !isSampleMode &&
      selectedClip &&
      (linkedProjectLoading ||
        linkedProjectSkipCachedRef.current === selectedClip.id ||
        linkedProject?.clipId === selectedClip.id)
    ) {
      return;
    }
    const filePath = activeSource?.filePath;
    if (!filePath || !window.clipperDesktop?.captionEditor) {
      setFromCache(false);
      return;
    }
    let cancelled = false;
    window.clipperDesktop.captionEditor
      .getCachedTranscript(filePath, language)
      .then((cached) => {
        if (cancelled) return;
        if (cached && cached.cues.length > 0) {
          setCues(cached.cues);
          setFromCache(true);
          setBanner({
            tone: 'info',
            text: `Loaded ${cached.cues.length} cached caption ${cached.cues.length === 1 ? 'line' : 'lines'} for ${cached.fileName}.`,
          });
        } else {
          setFromCache(false);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [
    editorMode,
    activeSource?.filePath,
    language,
    localFile,
    isSampleMode,
    selectedClip,
    linkedProject?.clipId,
    linkedProjectLoading,
  ]);

  // Debounce-save linked caption project edits while its clean copy is intact
  useEffect(() => {
    if (editorMode !== 'single' || localFile || isSampleMode || !selectedClip) return;
    if (!activeLinkedProject || activeLinkedProject.cleanCopyDeleted || selectedClip.cleanCopyDeleted) return;
    if (linkedProjectHydratedRef.current !== selectedClip.id) return;
    const bridge = window.clipperDesktop?.captionEditor;
    if (!bridge) return;

    if (linkedProjectSaveTimerRef.current !== null) {
      window.clearTimeout(linkedProjectSaveTimerRef.current);
    }
    linkedProjectSaveTimerRef.current = window.setTimeout(() => {
      const updatedProject: CaptionProject = {
        ...activeLinkedProject,
        cues,
        titles,
        style,
        branding,
        captionsEnabled,
        titlesEnabled,
        width: videoDims.width > 0 ? videoDims.width : activeLinkedProject.width,
        height: videoDims.height > 0 ? videoDims.height : activeLinkedProject.height,
        durationSeconds: duration > 0 ? duration : activeLinkedProject.durationSeconds,
        language,
        fromCache,
        captionPresetId: activePresetId,
        brandPresetId: activeBrandPresetId,
        updatedAt: Date.now(),
      };
      void bridge.saveProject(selectedClip.id, updatedProject).catch(() => {});
    }, 400);

    return () => {
      if (linkedProjectSaveTimerRef.current !== null) {
        window.clearTimeout(linkedProjectSaveTimerRef.current);
      }
    };
  }, [
    editorMode,
    localFile,
    isSampleMode,
    selectedClip,
    activeLinkedProject,
    cues,
    titles,
    style,
    branding,
    captionsEnabled,
    titlesEnabled,
    videoDims.width,
    videoDims.height,
    duration,
    language,
    fromCache,
    activePresetId,
    activeBrandPresetId,
  ]);

  // Persist per-clip editor changes into the active bulk clip so edits survive restarts
  useEffect(() => {
    if (editorMode !== 'bulk' || !bulkHydratedRef.current) return;
    const activeId = bulkActiveClipIdRef.current;
    if (!activeId || bulkSwitchingRef.current) {
      bulkSwitchingRef.current = false;
      return;
    }
    updateBulkBatch((prev) => ({
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== activeId) return c;
        return {
          ...c,
          cues,
          titles: cloneTitles(titles),
          style: { ...style },
          branding: cloneBranding(branding),
          width: videoDims.width > 0 ? videoDims.width : c.width,
          height: videoDims.height > 0 ? videoDims.height : c.height,
          durationSeconds: duration > 0 ? duration : c.durationSeconds,
          fromCache,
        };
      }),
    }));
  }, [editorMode, cues, titles, style, branding, videoDims.width, videoDims.height, duration, fromCache, updateBulkBatch]);

  // Subscribe to Electron progress events for transcribe & export
  useEffect(() => {
    const bridge = window.clipperDesktop?.captionEditor;
    if (!bridge) return;
    return bridge.onProgress((evt: CaptionEditorProgressEvent) => {
      // Route bulk transcription progress directly to the transcribing clip in the list
      if (evt.jobId === bulkActiveTranscribeJobIdRef.current) {
        updateBulkBatch((prev) => ({
          ...prev,
          clips: prev.clips.map((c) => {
            if (c.status !== 'transcribing') return c;
            return {
              ...c,
              progress: evt.progress,
              stage: evt.stage,
            };
          }),
        }));
        return;
      }
      // Route sequential bulk export progress to the batch progress bar
      if (evt.jobId === bulkActiveExportJobIdRef.current) {
        setBulkExportProgress((curr) =>
          curr ? { ...curr, percent: evt.progress } : curr,
        );
        return;
      }
      if (evt.status === 'running') {
        setActiveJob({
          jobId: evt.jobId,
          kind: evt.kind,
          progress: evt.progress,
          stage: evt.stage,
        });
      } else {
        setActiveJob((curr) => (curr?.jobId === evt.jobId ? null : curr));
      }
    });
  }, [updateBulkBatch]);

  // Single authoritative .ass generation for BOTH preview and export
  const assContent = useMemo(
    () =>
      generateAssScript({
        cues,
        titles,
        style,
        watermark: branding.watermark,
        videoWidth: videoDims.width,
        videoHeight: videoDims.height,
        durationSeconds: duration || 10,
        captionsEnabled,
        titlesEnabled,
      }),
    [
      cues,
      titles,
      style,
      branding.watermark,
      videoDims.width,
      videoDims.height,
      duration,
      captionsEnabled,
      titlesEnabled,
    ],
  );

  const allPresets = useMemo(
    () => [...BUILT_IN_CAPTION_PRESETS, ...userPresets],
    [userPresets],
  );

  const activeTitle = useMemo(
    () => titles.find((t) => t.id === selectedTitleId) ?? null,
    [titles, selectedTitleId],
  );

  const activeCueId = useMemo(() => {
    const hit = cues.find((c) => currentTime >= c.start && currentTime <= c.end);
    return hit?.id ?? null;
  }, [cues, currentTime]);

  const seekTo = useCallback((seconds: number) => {
    if (isSampleMode) {
      const clamped = clamp(seconds, 0, SAMPLE_DURATION_SECONDS);
      if (sampleTimerRef.current) {
        sampleTimerRef.current.time = clamped;
        sampleTimerRef.current.lastTs = performance.now();
      }
      setCurrentTime(clamped);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    const clamped = clamp(seconds, 0, Math.max(0, video.duration || duration || 0));
    video.currentTime = clamped;
    setCurrentTime(clamped);
  }, [duration, isSampleMode]);

  const togglePlay = useCallback(() => {
    if (isSampleMode) {
      if (isPlaying) {
        setIsPlaying(false);
      } else {
        if (currentTime >= SAMPLE_DURATION_SECONDS) {
          setCurrentTime(0);
        }
        setIsPlaying(true);
      }
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, [currentTime, isPlaying, isSampleMode]);

  const handleLoadSample = () => {
    const sample = createSampleData();
    onSelectClip(null);
    setLinkedProject(null);
    linkedProjectHydratedRef.current = null;
    linkedProjectSkipCachedRef.current = null;
    setCaptionsEnabled(true);
    setTitlesEnabled(true);
    setLocalFile(null);
    setFromCache(false);
    setOverlayError(null);
    setIsPlaying(false);
    setIsSampleMode(true);
    setVideoDims({ width: SAMPLE_WIDTH, height: SAMPLE_HEIGHT });
    setDuration(SAMPLE_DURATION_SECONDS);
    setCurrentTime(0.5);
    setCues(sample.cues);
    setTitles(sample.titles);
    setSelectedTitleId(sample.titles[0].id);
    setBanner({
      tone: 'info',
      text: 'Sample mode active (9:16 solid background). Video export is disabled until you load a real video.',
    });
  };

  const handleOpenLocalVideo = async () => {
    const bridge = window.clipperDesktop;
    if (bridge) {
      const paths = await bridge.dialogs.openFiles();
      if (paths.length === 0) return;
      const fp = paths[0];
      setIsSampleMode(false);
      setLinkedProject(null);
      linkedProjectHydratedRef.current = null;
      linkedProjectSkipCachedRef.current = null;
      setCaptionsEnabled(true);
      setTitlesEnabled(true);
      setIsPlaying(false);
      setCurrentTime(0);
      onSelectClip(null);
      setCues([]);
      setTitles([]);
      setSelectedTitleId(null);
      setFromCache(false);
      setLocalFile({
        filePath: fp,
        fileName: basenameFromPath(fp),
      });
      return;
    }
    localVideoInputRef.current?.click();
  };

  const handleLocalVideoFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
    }
    const url = URL.createObjectURL(file);
    blobUrlRef.current = url;
    const electronPath = window.clipperDesktop?.files.getPathForFile(file);
    setIsSampleMode(false);
    setLinkedProject(null);
    linkedProjectHydratedRef.current = null;
    linkedProjectSkipCachedRef.current = null;
    setCaptionsEnabled(true);
    setTitlesEnabled(true);
    setIsPlaying(false);
    setCurrentTime(0);
    onSelectClip(null);
    setCues([]);
    setTitles([]);
    setSelectedTitleId(null);
    setFromCache(false);
    setLocalFile({
      filePath: electronPath || undefined,
      fileName: file.name,
      objectUrl: url,
    });
  };

  const handleTranscribe = async (forceRetranscribe = false) => {
    if (!activeSource?.filePath) {
      setBanner({
        tone: 'error',
        text: 'Select a video file from disk to run offline Whisper transcription, or import an .srt file.',
      });
      return;
    }
    const bridge = window.clipperDesktop?.captionEditor;
    if (!bridge) {
      setBanner({
        tone: 'error',
        text: 'Offline transcription runs in the desktop app. You can import an .srt file in preview mode.',
      });
      return;
    }

    const jobId = `cap_tr_${Date.now()}`;
    setBanner(null);
    setActiveJob({
      jobId,
      kind: 'transcribe',
      progress: 2,
      stage: forceRetranscribe ? 'Starting fresh transcription…' : 'Checking transcript cache…',
    });

    try {
      const res = await bridge.transcribe({
        jobId,
        filePath: activeSource.filePath,
        language,
        forceRetranscribe,
      });
      if (res.cancelled) {
        setBanner({ tone: 'info', text: 'Transcription cancelled.' });
        return;
      }
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.error || 'Transcription failed.' });
        return;
      }
      setCues(res.cues);
      setFromCache(Boolean(res.fromCache));
      setInspectorTab('transcript');
      setBanner({
        tone: 'ok',
        text: res.fromCache
          ? `Loaded ${res.cues.length} cached caption lines.`
          : `Transcribed ${res.cues.length} caption lines with word timestamps.`,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Transcription failed.',
      });
    } finally {
      setActiveJob((curr) => (curr?.jobId === jobId ? null : curr));
    }
  };

  const handleCancelActiveJob = async () => {
    if (!activeJob || !window.clipperDesktop?.captionEditor) return;
    await window.clipperDesktop.captionEditor.cancel(activeJob.jobId);
  };

  const handleImportSrt = async () => {
    const bridge = window.clipperDesktop?.captionEditor;
    if (bridge) {
      const picked = await bridge.importSrt();
      if (!picked) return;
      if (picked.error) {
        setBanner({ tone: 'error', text: picked.error });
        return;
      }
      const parsed = parseSrtToCues(picked.content);
      if (parsed.length === 0) {
        setBanner({ tone: 'error', text: 'No valid subtitle lines found in that .srt file.' });
        return;
      }
      setCues(parsed);
      setFromCache(false);
      setInspectorTab('transcript');
      setBanner({
        tone: 'ok',
        text: `Imported ${parsed.length} caption lines from ${picked.fileName}.`,
      });
      return;
    }
    srtInputRef.current?.click();
  };

  const handleImportSrtFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const parsed = parseSrtToCues(text);
    if (parsed.length === 0) {
      setBanner({ tone: 'error', text: 'No valid subtitle lines found in that .srt file.' });
      return;
    }
    setCues(parsed);
    setFromCache(false);
    setInspectorTab('transcript');
    setBanner({
      tone: 'ok',
      text: `Imported ${parsed.length} caption lines from ${file.name}.`,
    });
  };

  const handleExportSrt = async () => {
    if (cues.length === 0) {
      setBanner({ tone: 'error', text: 'Add or transcribe captions before exporting .srt.' });
      return;
    }
    const srt = cuesToSrt(cues);
    const baseName = `${stemFromName(activeSource?.fileName || 'captions')}`;
    const bridge = window.clipperDesktop?.captionEditor;
    if (bridge) {
      const res = await bridge.saveSrt(defaultOutputDir, baseName, srt);
      if (res.cancelled) return;
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.error || 'Could not save .srt file.' });
        return;
      }
      setBanner({
        tone: 'ok',
        text: `Exported ${res.fileName || `${baseName}.srt`}.`,
        revealPath: res.filePath,
      });
      return;
    }

    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}.srt`;
    a.click();
    URL.revokeObjectURL(url);
    setBanner({ tone: 'ok', text: `Downloaded ${baseName}.srt.` });
  };

  const resolveExistingCaptionedTarget = (): SavedClipRecord | null => {
    if (!selectedClip) return null;
    if (getClipVersionKind(selectedClip) === 'captioned' && selectedClip.filePath) {
      return selectedClip;
    }
    const gid = getClipGroupId(selectedClip);
    const matches = clips
      .filter(
        (c) =>
          getClipGroupId(c) === gid &&
          getClipVersionKind(c) === 'captioned' &&
          Boolean(c.filePath) &&
          !c.missing,
      )
      .sort((a, b) => (b.versionNumber ?? 1) - (a.versionNumber ?? 1) || b.createdAt - a.createdAt);
    return matches[0] ?? null;
  };

  const runExportVideo = async (mode: 'new' | 'replace') => {
    setExportChoiceModalOpen(false);
    if (isSampleMode || isCleanCopyDeleted || !activeSource?.filePath) {
      setBanner({
        tone: 'error',
        text: isCleanCopyDeleted
          ? 'Clean copy was deleted. Re-export is disabled, though you can still export .srt.'
          : isSampleMode
            ? 'Video export is disabled in sample mode. Open a real video first.'
            : 'Video export requires a local file on disk inside the desktop app.',
      });
      return;
    }
    const hasActiveLogo = Boolean(branding.logo.enabled && branding.logo.logoPath);
    const hasActiveWatermark = Boolean(
      branding.watermark.enabled && branding.watermark.text.trim().length > 0,
    );
    const hasCaptionsOrTitles =
      (captionsEnabled && cues.length > 0) ||
      (titlesEnabled && titles.some((t) => t.text.trim().length > 0));
    if (!hasCaptionsOrTitles && !hasActiveLogo && !hasActiveWatermark && mode !== 'replace') {
      setBanner({
        tone: 'error',
        text: 'Turn on or add captions, a title, or branding (logo/watermark) before exporting.',
      });
      return;
    }
    const bridge = window.clipperDesktop?.captionEditor;
    if (!bridge) {
      setBanner({
        tone: 'error',
        text: 'Burned-in FFmpeg export runs in the desktop app.',
      });
      return;
    }

    const existingCaptionedTarget = mode === 'replace' ? resolveExistingCaptionedTarget() : null;
    const replaceTargetPath =
      mode === 'replace' && existingCaptionedTarget?.filePath
        ? existingCaptionedTarget.filePath
        : undefined;
    const jobId = `cap_exp_${Date.now()}`;
    setBanner(null);
    setActiveJob({
      jobId,
      kind: 'export',
      progress: 2,
      stage: replaceTargetPath
        ? 'Updating existing captioned file…'
        : hasCaptionsOrTitles
          ? 'Preparing burned caption export…'
          : 'Preparing branded video export…',
    });

    try {
      const existingFileNames = clips.map((c) => c.fileName);
      const outputBaseName = getNextNumberedCaptionBaseName(
        existingCaptionedTarget?.fileName ?? activeSource.fileName,
        existingFileNames,
        {
          suffix: hasCaptionsOrTitles ? 'captioned' : 'branded',
          forceNumbered: Boolean(mode === 'new' && resolveExistingCaptionedTarget()),
        },
      );
      const res = await bridge.exportVideo({
        jobId,
        inputPath: activeSource.filePath,
        outputDir: defaultOutputDir,
        assContent,
        outputBaseName,
        logoOverlay: hasActiveLogo ? { ...branding.logo, logoDataUrl: undefined } : undefined,
        replaceOutputPath: replaceTargetPath,
      });
      if (res.cancelled) {
        setBanner({ tone: 'info', text: 'Export cancelled.' });
        return;
      }
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.error || 'Caption export failed.' });
        return;
      }
      if (replaceTargetPath && existingCaptionedTarget && onClipReplaced) {
        await onClipReplaced(existingCaptionedTarget.id, res);
        if (activeLinkedProject) {
          const updatedProj: CaptionProject = {
            ...activeLinkedProject,
            cues,
            titles,
            style,
            branding,
            captionsEnabled,
            titlesEnabled,
            updatedAt: Date.now(),
          };
          await bridge.saveProject(activeLinkedProject.clipId, updatedProj).catch(() => {});
          setLinkedProject(updatedProj);
        }
        setBanner({
          tone: 'ok',
          text: `Updated ${existingCaptionedTarget.fileName}${res.encoderUsed ? ` (${res.encoderUsed})` : ''}.`,
          revealPath: res.outputPath ?? existingCaptionedTarget.filePath,
        });
      } else {
        const linkMeta: CaptionExportLinkMeta | undefined =
          editorMode === 'single' && !localFile && selectedClip
            ? {
                groupId: getClipGroupId(selectedClip),
                captionProjectId: activeLinkedProject?.clipId ?? selectedClip.captionProjectId,
                cleanCopyPath: activeLinkedProject?.cleanCopyPath ?? selectedClip.cleanCopyPath,
                cleanCopySizeBytes:
                  activeLinkedProject?.cleanCopySizeBytes ?? selectedClip.cleanCopySizeBytes,
                cleanCopyCreatedAt:
                  activeLinkedProject?.cleanCopyCreatedAt ?? selectedClip.cleanCopyCreatedAt,
                cleanCopyDeleted:
                  activeLinkedProject?.cleanCopyDeleted ?? selectedClip.cleanCopyDeleted,
                captionPresetId: activePresetId,
                brandPresetId: activeBrandPresetId,
                versionKind: hasCaptionsOrTitles ? 'captioned' : 'clean',
                hasCaptionsOrTitles,
              }
            : { hasCaptionsOrTitles };
        await onClipExported(res, activeSource.fileName, linkMeta);
        setBanner({
          tone: 'ok',
          text: `Saved ${res.fileName} and added it to Library${res.encoderUsed ? ` (${res.encoderUsed})` : ''}.`,
          revealPath: res.outputPath,
        });
      }
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Caption export failed.',
      });
    } finally {
      setActiveJob((curr) => (curr?.jobId === jobId ? null : curr));
    }
  };

  const handleExportVideo = async () => {
    if (isCleanCopyDeleted) {
      setBanner({
        tone: 'error',
        text: 'Clean copy was deleted. Re-export is disabled, though you can still export .srt.',
      });
      return;
    }
    if (isSampleMode || !activeSource?.filePath) {
      setBanner({
        tone: 'error',
        text: isSampleMode
          ? 'Video export is disabled in sample mode. Open a real video first.'
          : 'Video export requires a local file on disk inside the desktop app.',
      });
      return;
    }
    const existingCapTarget = resolveExistingCaptionedTarget();
    if (existingCapTarget && !isCleanCopyDeleted) {
      setExportChoiceModalOpen(true);
      return;
    }
    await runExportVideo('new');
  };

  // Dragging caption, title & branding areas directly on the video stage
  const startDrag = (target: 'caption' | string) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    const stage = stageRef.current;
    if (!stage) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = stage.getBoundingClientRect();
    const startXPct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
    const startYPct = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 100;
    let anchorX = startXPct;
    let anchorY = startYPct;
    if (target === 'caption') {
      anchorX = style.posX;
      anchorY = style.posY;
    } else if (target === BRAND_LOGO_DRAG_TARGET) {
      anchorX = brandingRef.current.logo.posX;
      anchorY = brandingRef.current.logo.posY;
    } else if (target === BRAND_WATERMARK_DRAG_TARGET) {
      anchorX = brandingRef.current.watermark.posX;
      anchorY = brandingRef.current.watermark.posY;
    } else {
      const hitTitle = titles.find((t) => t.id === target);
      if (hitTitle) {
        anchorX = hitTitle.style.posX;
        anchorY = hitTitle.style.posY;
      }
    }
    setDragState({
      target,
      rectLeft: rect.left,
      rectTop: rect.top,
      rectWidth: rect.width,
      rectHeight: rect.height,
      offsetXPct: startXPct - anchorX,
      offsetYPct: startYPct - anchorY,
    });
    if (target === BRAND_LOGO_DRAG_TARGET || target === BRAND_WATERMARK_DRAG_TARGET) {
      setInspectorTab('branding');
    } else if (target !== 'caption') {
      setSelectedTitleId(target);
      setInspectorTab('titles');
    }
  };

  useEffect(() => {
    if (!dragState) return;
    const handleMove = (e: PointerEvent) => {
      const isBrandTarget =
        dragState.target === BRAND_LOGO_DRAG_TARGET ||
        dragState.target === BRAND_WATERMARK_DRAG_TARGET;
      const minPct = isBrandTarget ? 2 : 5;
      const maxPct = isBrandTarget ? 98 : 95;
      const pointerX = ((e.clientX - dragState.rectLeft) / Math.max(1, dragState.rectWidth)) * 100;
      const pointerY = ((e.clientY - dragState.rectTop) / Math.max(1, dragState.rectHeight)) * 100;
      const rawX = clamp(pointerX - dragState.offsetXPct, minPct, maxPct);
      const rawY = clamp(pointerY - dragState.offsetYPct, minPct, maxPct);

      if (dragState.target === BRAND_LOGO_DRAG_TARGET) {
        const logo = brandingRef.current.logo;
        const { halfW, halfH } = computeLogoHalfExtentsPercent({
          sizePercent: logo.sizePercent,
          aspectRatio: logo.aspectRatio,
          videoWidth: videoDims.width,
          videoHeight: videoDims.height,
        });
        const snapped = snapBrandPosition({
          rawX,
          rawY,
          halfW,
          halfH,
          marginPercent: logo.marginPercent,
        });
        setSnapGuideX(snapped.snappedCenterX);
        setSnapGuideY(snapped.snappedCenterY);
        setSnapCorner(snapped.snappedCorner);
        setBranding((prev) => ({
          ...prev,
          logo: { ...prev.logo, posX: snapped.posX, posY: snapped.posY },
        }));
        markActiveBulkCustom({ positions: true });
        return;
      }

      if (dragState.target === BRAND_WATERMARK_DRAG_TARGET) {
        const wm = brandingRef.current.watermark;
        const { halfW, halfH } = computeWatermarkHalfExtentsPercent({
          sizePercent: wm.sizePercent,
          text: wm.text,
          videoWidth: videoDims.width,
          videoHeight: videoDims.height,
        });
        const snapped = snapBrandPosition({
          rawX,
          rawY,
          halfW,
          halfH,
          marginPercent: wm.marginPercent,
        });
        setSnapGuideX(snapped.snappedCenterX);
        setSnapGuideY(snapped.snappedCenterY);
        setSnapCorner(snapped.snappedCorner);
        setBranding((prev) => ({
          ...prev,
          watermark: { ...prev.watermark, posX: snapped.posX, posY: snapped.posY },
        }));
        markActiveBulkCustom({ positions: true });
        return;
      }

      const sx = snapPercent(rawX);
      const sy = snapPercent(rawY);
      setSnapGuideX(sx.snapped);
      setSnapGuideY(sy.snapped);
      setSnapCorner(null);

      if (dragState.target === 'caption') {
        setStyle((prev) => ({ ...prev, posX: sx.value, posY: sy.value }));
        markActiveBulkCustom({ positions: true });
      } else {
        setTitles((prev) =>
          prev.map((t) =>
            t.id === dragState.target
              ? { ...t, style: { ...t.style, posX: sx.value, posY: sy.value } }
              : t,
          ),
        );
        markActiveBulkCustom({ positions: true });
      }
    };
    const handleUp = () => {
      setDragState(null);
      setSnapGuideX(false);
      setSnapGuideY(false);
      setSnapCorner(null);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragState, videoDims.width, videoDims.height]);

  // Preset actions
  const applyPreset = (preset: CaptionPreset) => {
    setStyle({ ...preset.style });
    setActivePresetId(preset.id);
    markActiveBulkCustom({
      style: true,
      positions: preset.style.posX !== style.posX || preset.style.posY !== style.posY,
    });
  };

  const confirmSavePreset = async () => {
    const name = (savingPresetName || '').trim();
    if (!name) return;
    const newPreset: CaptionPreset = {
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      builtIn: false,
      style: { ...style },
    };
    const next = [...userPresets, newPreset];
    setUserPresets(next);
    setActivePresetId(newPreset.id);
    setSavingPresetName(null);
    await saveUserCaptionPresets(next);
  };

  const commitRenamePreset = async (id: string) => {
    const trimmed = renamePresetText.trim();
    setRenamingPresetId(null);
    if (!trimmed) return;
    const next = userPresets.map((p) => (p.id === id ? { ...p, name: trimmed } : p));
    setUserPresets(next);
    await saveUserCaptionPresets(next);
  };

  const deleteUserPreset = async (id: string) => {
    const next = userPresets.filter((p) => p.id !== id);
    setUserPresets(next);
    if (activePresetId === id) setActivePresetId('builtin_clean');
    await saveUserCaptionPresets(next);
  };

  const patchStyle = (partial: Partial<CaptionStyle>) => {
    setStyle((prev) => ({ ...prev, ...partial }));
    const touchesPos = 'posX' in partial || 'posY' in partial;
    const touchesStyle = Object.keys(partial).some((k) => k !== 'posX' && k !== 'posY');
    markActiveBulkCustom({ positions: touchesPos, style: touchesStyle });
  };

  // Brand preset & edit actions
  const handleBrandingChange = (next: BrandingConfig) => {
    const diff = diffBrandingChanges(brandingRef.current, next);
    setBranding(next);
    if (diff.positionsChanged || diff.styleChanged) {
      markActiveBulkCustom({
        positions: diff.positionsChanged,
        style: diff.styleChanged,
      });
    }
  };

  const applyBrandPreset = (preset: BrandPreset) => {
    const next: BrandingConfig = {
      logo: { ...preset.branding.logo },
      watermark: { ...preset.branding.watermark },
    };
    const diff = diffBrandingChanges(brandingRef.current, next);
    setBranding(next);
    setActiveBrandPresetId(preset.id);
    markActiveBulkCustom({
      positions: diff.positionsChanged,
      style: diff.styleChanged,
    });
  };

  const handleSaveBrandPreset = async (name: string) => {
    const newPreset: BrandPreset = {
      id: `brand_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      branding: {
        logo: { ...branding.logo },
        watermark: { ...branding.watermark },
      },
    };
    const next = [...brandPresets, newPreset];
    setBrandPresets(next);
    setActiveBrandPresetId(newPreset.id);
    await saveUserBrandPresets(next);
    setBanner({ tone: 'ok', text: `Saved brand preset "${name}".` });
  };

  const handleRenameBrandPreset = async (id: string, name: string) => {
    const next = brandPresets.map((p) => (p.id === id ? { ...p, name } : p));
    setBrandPresets(next);
    await saveUserBrandPresets(next);
  };

  const handleDeleteBrandPreset = async (id: string) => {
    const next = brandPresets.filter((p) => p.id !== id);
    setBrandPresets(next);
    if (activeBrandPresetId === id) setActiveBrandPresetId(null);
    await saveUserBrandPresets(next);
  };

  // Transcript editing operations
  const updateCueText = (id: string, nextText: string) => {
    setCues((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        return {
          ...c,
          text: nextText,
          words: synthesizeWordTimings(nextText, c.start, c.end),
        };
      }),
    );
  };

  const updateCueTime = (id: string, field: 'start' | 'end', value: number) => {
    if (!Number.isFinite(value)) return;
    setCues((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const start = field === 'start' ? Math.max(0, value) : c.start;
        const end = field === 'end' ? Math.max(start + 0.1, value) : Math.max(start + 0.1, c.end);
        return {
          ...c,
          start,
          end,
          words: synthesizeWordTimings(c.text, start, end),
        };
      }),
    );
  };

  const splitCue = (id: string) => {
    setCues((prev) => {
      const idx = prev.findIndex((c) => c.id === id);
      if (idx === -1) return prev;
      const cue = prev[idx];
      const words = cue.text.trim().split(/\s+/).filter(Boolean);
      const midTime = (cue.start + cue.end) / 2;
      if (words.length < 2) {
        return prev;
      }
      const midWord = Math.ceil(words.length / 2);
      const leftText = words.slice(0, midWord).join(' ');
      const rightText = words.slice(midWord).join(' ');
      const leftCue: CaptionCue = {
        id: `${cue.id}_a_${Date.now()}`,
        start: cue.start,
        end: midTime,
        text: leftText,
        words: synthesizeWordTimings(leftText, cue.start, midTime),
      };
      const rightCue: CaptionCue = {
        id: `${cue.id}_b_${Date.now()}`,
        start: midTime,
        end: cue.end,
        text: rightText,
        words: synthesizeWordTimings(rightText, midTime, cue.end),
      };
      return [...prev.slice(0, idx), leftCue, rightCue, ...prev.slice(idx + 1)];
    });
  };

  const mergeWithNext = (id: string) => {
    setCues((prev) => {
      const idx = prev.findIndex((c) => c.id === id);
      if (idx === -1 || idx >= prev.length - 1) return prev;
      const a = prev[idx];
      const b = prev[idx + 1];
      const combinedText = `${a.text.trim()} ${b.text.trim()}`.trim();
      const merged: CaptionCue = {
        id: a.id,
        start: a.start,
        end: Math.max(a.start + 0.1, b.end),
        text: combinedText,
        words: [
          ...(a.words ?? synthesizeWordTimings(a.text, a.start, a.end)),
          ...(b.words ?? synthesizeWordTimings(b.text, b.start, b.end)),
        ],
      };
      return [...prev.slice(0, idx), merged, ...prev.slice(idx + 2)];
    });
  };

  const deleteCue = (id: string) => {
    setCues((prev) => prev.filter((c) => c.id !== id));
  };

  const addCue = () => {
    const start = Math.max(0, Number(currentTime.toFixed(2)));
    const end = duration > 0 ? Math.min(duration, start + 2.5) : start + 2.5;
    const newCue: CaptionCue = {
      id: `cue_new_${Date.now()}`,
      start,
      end: Math.max(start + 0.5, end),
      text: 'New caption line',
      words: synthesizeWordTimings('New caption line', start, Math.max(start + 0.5, end)),
    };
    setCues((prev) => [...prev, newCue].sort((a, b) => a.start - b.start));
  };

  // Title overlay operations
  const addTitle = () => {
    const created = createTitleOverlay(duration || 10, titles.length + 1);
    setTitles((prev) => [...prev, created]);
    setSelectedTitleId(created.id);
    setInspectorTab('titles');
  };

  const updateTitle = (id: string, patch: Partial<TitleOverlay>) => {
    setTitles((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };

  const updateTitleStyle = (id: string, patch: Partial<TitleOverlay['style']>) => {
    setTitles((prev) =>
      prev.map((t) => (t.id === id ? { ...t, style: { ...t.style, ...patch } } : t)),
    );
    const touchesPos = 'posX' in patch || 'posY' in patch;
    const touchesStyle = Object.keys(patch).some((k) => k !== 'posX' && k !== 'posY');
    markActiveBulkCustom({ positions: touchesPos, style: touchesStyle });
  };

  const deleteTitle = (id: string) => {
    setTitles((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (selectedTitleId === id) {
        setSelectedTitleId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  // ==================== BULK MODE ACTIONS ====================
  const loadClipIntoEditor = useCallback((clip: BulkCaptionClip | null) => {
    bulkSwitchingRef.current = true;
    bulkActiveClipIdRef.current = clip?.id ?? null;
    setIsPlaying(false);
    setCurrentTime(0);
    setOverlayError(null);
    if (!clip) {
      setCues([]);
      setTitles([]);
      setSelectedTitleId(null);
      setFromCache(false);
      return;
    }
    setCues(clip.cues);
    setTitles(cloneTitles(clip.titles));
    setSelectedTitleId(clip.titles[0]?.id ?? null);
    setStyle({ ...clip.style });
    setBranding(cloneBranding(clip.branding));
    setVideoDims({
      width: clip.width > 0 ? clip.width : 1920,
      height: clip.height > 0 ? clip.height : 1080,
    });
    setDuration(clip.durationSeconds > 0 ? clip.durationSeconds : 0);
    setFromCache(Boolean(clip.fromCache));
  }, []);

  const flushEditorToBulkClip = useCallback((): BulkBatchState => {
    const prev = bulkBatchRef.current;
    const activeId = bulkActiveClipIdRef.current;
    if (!activeId) return prev;
    const next: BulkBatchState = {
      ...prev,
      clips: prev.clips.map((c) => {
        if (c.id !== activeId) return c;
        return {
          ...c,
          cues,
          titles: cloneTitles(titles),
          style: { ...style },
          branding: cloneBranding(branding),
          width: videoDims.width > 0 ? videoDims.width : c.width,
          height: videoDims.height > 0 ? videoDims.height : c.height,
          durationSeconds: duration > 0 ? duration : c.durationSeconds,
          fromCache,
        };
      }),
    };
    setBulkBatch(next);
    scheduleBulkSave(next, true);
    return next;
  }, [cues, titles, style, branding, videoDims.width, videoDims.height, duration, fromCache, scheduleBulkSave]);

  const switchEditorMode = (nextMode: 'single' | 'bulk') => {
    if (nextMode === editorMode) return;
    setBanner(null);
    setPendingCustomConfirm(null);
    if (nextMode === 'bulk') {
      singleSnapshotRef.current = {
        cues,
        titles: cloneTitles(titles),
        selectedTitleId,
        style: { ...style },
        branding: cloneBranding(branding),
        videoDims: { ...videoDims },
        duration,
        currentTime,
        fromCache,
        isSampleMode,
      };
      setIsSampleMode(false);
      setIsPlaying(false);
      setEditorMode('bulk');
      const batch = bulkBatchRef.current;
      const target =
        batch.clips.find((c) => c.id === batch.selectedClipId) ?? batch.clips[0] ?? null;
      if (target && batch.selectedClipId !== target.id) {
        updateBulkBatch((prev) => ({ ...prev, selectedClipId: target.id }), true);
      }
      loadClipIntoEditor(target);
      return;
    }

    // Leaving bulk mode: persist current edits without stopping background transcription
    flushEditorToBulkClip();
    bulkActiveClipIdRef.current = null;
    setEditorMode('single');
    const snap = singleSnapshotRef.current;
    if (snap) {
      setCues(snap.cues);
      setTitles(cloneTitles(snap.titles));
      setSelectedTitleId(snap.selectedTitleId);
      setStyle({ ...snap.style });
      setBranding(cloneBranding(snap.branding));
      setVideoDims(snap.videoDims);
      setDuration(snap.duration);
      setCurrentTime(snap.currentTime);
      setFromCache(snap.fromCache);
      setIsSampleMode(snap.isSampleMode);
    }
  };

  const selectBulkClip = useCallback(
    (clipId: string) => {
      const flushed = flushEditorToBulkClip();
      const target = flushed.clips.find((c) => c.id === clipId) ?? null;
      if (!target) return;
      updateBulkBatch((prev) => ({ ...prev, selectedClipId: clipId }), true);
      loadClipIntoEditor(target);
    },
    [flushEditorToBulkClip, updateBulkBatch, loadClipIntoEditor],
  );

  const resolveBulkDefaults = () => {
    const batch = bulkBatchRef.current;
    const capPreset = batch.defaultCaptionPresetId
      ? allPresets.find((p) => p.id === batch.defaultCaptionPresetId)
      : null;
    const brPreset = batch.defaultBrandPresetId
      ? brandPresets.find((p) => p.id === batch.defaultBrandPresetId)
      : null;
    return {
      defaultStyle: capPreset ? { ...capPreset.style } : { ...DEFAULT_CAPTION_STYLE },
      defaultBranding: brPreset ? cloneBranding(brPreset.branding) : cloneBranding(DEFAULT_BRANDING),
    };
  };

  const appendBulkVideoEntries = async (
    entries: Array<{
      filePath: string;
      fileName: string;
      width?: number;
      height?: number;
      durationSeconds?: number;
    }>,
  ) => {
    if (entries.length === 0) return;
    const { defaultStyle, defaultBranding } = resolveBulkDefaults();
    const existing = new Set(bulkBatchRef.current.clips.map((c) => c.filePath));
    const added: BulkCaptionClip[] = [];
    for (const item of entries) {
      if (!item.filePath || existing.has(item.filePath)) continue;
      existing.add(item.filePath);
      added.push(
        createBulkClip({
          filePath: item.filePath,
          fileName: item.fileName,
          width: item.width,
          height: item.height,
          durationSeconds: item.durationSeconds,
          style: defaultStyle,
          branding: defaultBranding,
        }),
      );
    }
    if (added.length === 0) {
      setBanner({ tone: 'info', text: 'All selected videos are already in the batch.' });
      return;
    }

    const hadSelected = Boolean(bulkBatchRef.current.selectedClipId);
    const nextSelectedId = hadSelected ? bulkBatchRef.current.selectedClipId : added[0].id;
    updateBulkBatch(
      (prev) => ({
        ...prev,
        selectedClipId: nextSelectedId,
        clips: [...prev.clips, ...added],
      }),
      true,
    );
    if (!hadSelected) {
      loadClipIntoEditor(added[0]);
    }
    setBanner({
      tone: 'ok',
      text: `Added ${added.length} ${added.length === 1 ? 'video' : 'videos'} to bulk batch.`,
    });
  };

  const handleBulkAddFromLibrary = async (selected: SavedClipRecord[]) => {
    setBulkLibraryPickerOpen(false);
    await appendBulkVideoEntries(
      selected
        .filter((c) => Boolean(c.filePath))
        .map((c) => ({
          filePath: c.filePath!,
          fileName: c.fileName,
          width: c.width,
          height: c.height,
          durationSeconds: c.durationSeconds,
        })),
    );
  };

  const handleBulkAddFiles = async () => {
    const bridge = window.clipperDesktop;
    if (bridge) {
      const paths = await bridge.dialogs.openFiles();
      await appendBulkVideoEntries(
        paths.map((fp) => ({ filePath: fp, fileName: basenameFromPath(fp) })),
      );
      return;
    }
    bulkFilesInputRef.current?.click();
  };

  const handleBulkFilesInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    const entries = files
      .map((f) => ({
        filePath: window.clipperDesktop?.files.getPathForFile(f) || f.name,
        fileName: f.name,
      }));
    await appendBulkVideoEntries(entries);
  };

  const handleBulkAddFolder = async () => {
    const bridge = window.clipperDesktop;
    if (!bridge) {
      setBanner({
        tone: 'error',
        text: 'Adding a folder requires the desktop app. Use "Add files" or "From Library".',
      });
      return;
    }
    const folder = await bridge.dialogs.openFolder();
    if (!folder) return;
    const scanned = await bridge.files.scanFolder(folder, false);
    if (scanned.length === 0) {
      setBanner({ tone: 'info', text: 'No video files found in that folder.' });
      return;
    }
    await appendBulkVideoEntries(
      scanned.map((s) => ({ filePath: s.filePath, fileName: s.fileName })),
    );
  };

  const handleBulkRemoveClip = async (clipId: string) => {
    if (
      bulkActiveTranscribeJobIdRef.current &&
      bulkBatchRef.current.clips.find((c) => c.id === clipId)?.status === 'transcribing'
    ) {
      await window.clipperDesktop?.captionEditor?.cancel(bulkActiveTranscribeJobIdRef.current);
    }
    const prevClips = bulkBatchRef.current.clips;
    const remaining = prevClips.filter((c) => c.id !== clipId);
    const removingActive = bulkBatchRef.current.selectedClipId === clipId;
    const nextSelected = removingActive ? remaining[0]?.id ?? null : bulkBatchRef.current.selectedClipId;
    updateBulkBatch(
      (prev) => ({
        ...prev,
        selectedClipId: nextSelected,
        clips: prev.clips.filter((c) => c.id !== clipId),
      }),
      true,
    );
    if (removingActive) {
      loadClipIntoEditor(remaining[0] ?? null);
    }
  };

  const handleBulkRetryClip = (clipId: string) => {
    updateBulkBatch(
      (prev) => ({
        ...prev,
        clips: prev.clips.map((c) =>
          c.id === clipId
            ? { ...c, status: 'waiting', progress: 0, stage: undefined, error: undefined }
            : c,
        ),
      }),
      true,
    );
  };

  const runBulkTranscribeQueue = async () => {
    const bridge = window.clipperDesktop?.captionEditor;
    if (!bridge) {
      setBanner({
        tone: 'error',
        text: 'Offline Whisper transcription runs in the desktop app.',
      });
      return;
    }
    if (bulkTranscribeRunningRef.current) return;

    bulkTranscribeRunningRef.current = true;
    bulkTranscribeCancelRef.current = false;
    setIsBulkTranscribing(true);
    setBanner(null);

    try {
      while (!bulkTranscribeCancelRef.current) {
        const nextClip = bulkBatchRef.current.clips.find((c) => c.status === 'waiting');
        if (!nextClip) break;

        const jobId = `cap_bulk_tr_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        bulkActiveTranscribeJobIdRef.current = jobId;

        updateBulkBatch(
          (prev) => ({
            ...prev,
            clips: prev.clips.map((c) =>
              c.id === nextClip.id
                ? { ...c, status: 'transcribing', progress: 2, stage: 'Starting…', error: undefined }
                : c,
            ),
          }),
          true,
        );

        try {
          const res = await bridge.transcribe({
            jobId,
            filePath: nextClip.filePath,
            language: bulkBatchRef.current.language,
          });

          if (res.cancelled || bulkTranscribeCancelRef.current) {
            updateBulkBatch(
              (prev) => ({
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === nextClip.id
                    ? { ...c, status: 'waiting', progress: 0, stage: undefined }
                    : c,
                ),
              }),
              true,
            );
            break;
          }

          if (!res.ok) {
            updateBulkBatch(
              (prev) => ({
                ...prev,
                clips: prev.clips.map((c) =>
                  c.id === nextClip.id
                    ? {
                        ...c,
                        status: 'failed',
                        progress: 0,
                        stage: undefined,
                        error: res.error || 'Transcription failed.',
                      }
                    : c,
                ),
              }),
              true,
            );
            continue;
          }

          updateBulkBatch(
            (prev) => ({
              ...prev,
              clips: prev.clips.map((c) =>
                c.id === nextClip.id
                  ? {
                      ...c,
                      status: 'ready',
                      progress: 100,
                      stage: undefined,
                      error: undefined,
                      cues: res.cues,
                      fromCache: Boolean(res.fromCache),
                    }
                  : c,
              ),
            }),
            true,
          );

          // If user happens to be viewing this exact clip, update live editor cues immediately
          if (bulkActiveClipIdRef.current === nextClip.id) {
            setCues(res.cues);
            setFromCache(Boolean(res.fromCache));
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Transcription failed.';
          updateBulkBatch(
            (prev) => ({
              ...prev,
              clips: prev.clips.map((c) =>
                c.id === nextClip.id
                  ? { ...c, status: 'failed', progress: 0, stage: undefined, error: msg }
                  : c,
              ),
            }),
            true,
          );
        } finally {
          bulkActiveTranscribeJobIdRef.current = null;
        }
      }
    } finally {
      bulkTranscribeRunningRef.current = false;
      bulkActiveTranscribeJobIdRef.current = null;
      setIsBulkTranscribing(false);
    }
  };

  const handleCancelBulkTranscribe = async () => {
    bulkTranscribeCancelRef.current = true;
    if (bulkActiveTranscribeJobIdRef.current) {
      await window.clipperDesktop?.captionEditor?.cancel(bulkActiveTranscribeJobIdRef.current);
    }
  };

  const handleBulkPrevious = () => {
    const prevId = getAdjacentClipId(bulkBatchRef.current.clips, bulkBatchRef.current.selectedClipId, -1);
    if (prevId) selectBulkClip(prevId);
  };

  const handleBulkNext = () => {
    const nextId = getAdjacentClipId(bulkBatchRef.current.clips, bulkBatchRef.current.selectedClipId, 1);
    if (nextId) selectBulkClip(nextId);
  };

  const handleBulkApproveAndNext = () => {
    const activeId = bulkBatchRef.current.selectedClipId;
    if (!activeId) return;
    const flushed = flushEditorToBulkClip();
    const updatedClips = flushed.clips.map((c) =>
      c.id === activeId ? { ...c, status: 'approved' as const } : c,
    );
    const nextId = getNextReviewClipId(updatedClips, activeId);
    const nextBatch: BulkBatchState = {
      ...flushed,
      selectedClipId: nextId ?? activeId,
      clips: updatedClips,
    };
    setBulkBatch(nextBatch);
    scheduleBulkSave(nextBatch, true);

    if (nextId && nextId !== activeId) {
      const nextClip = updatedClips.find((c) => c.id === nextId) ?? null;
      loadClipIntoEditor(nextClip);
    } else {
      const approvedCount = updatedClips.filter((c) => c.status === 'approved').length;
      setBanner({
        tone: 'ok',
        text: `Approved (${approvedCount} of ${updatedClips.length} approved).`,
      });
    }
  };

  const executeApplyToAll = (kind: 'positions' | 'style', includeCustom: boolean) => {
    const flushed = flushEditorToBulkClip();
    const activeId = flushed.selectedClipId;
    if (!activeId) return;
    const res =
      kind === 'positions'
        ? applyPositionsToAll(flushed.clips, activeId, includeCustom)
        : applyStyleToAll(flushed.clips, activeId, includeCustom);

    setBulkUndo({
      snapshot: res.snapshot,
      label: kind === 'positions' ? 'Apply positions to all' : 'Apply style to all',
    });
    const nextBatch: BulkBatchState = {
      ...flushed,
      clips: res.nextClips,
    };
    setBulkBatch(nextBatch);
    scheduleBulkSave(nextBatch, true);
    setPendingCustomConfirm(null);

    const skippedText = res.skippedCount > 0 ? ` (skipped ${res.skippedCount} custom)` : '';
    setBanner({
      tone: 'ok',
      text: `Applied ${kind === 'positions' ? 'positions' : 'style'} to ${res.updatedCount} ${
        res.updatedCount === 1 ? 'clip' : 'clips'
      }${skippedText}.`,
    });
  };

  const requestApplyToAll = (kind: 'positions' | 'style') => {
    const flushed = flushEditorToBulkClip();
    const activeId = flushed.selectedClipId;
    if (!activeId || flushed.clips.length < 2) return;
    const customCount = countCustomTargets(flushed.clips, activeId, kind);
    if (customCount > 0) {
      setPendingCustomConfirm({ kind, count: customCount });
      return;
    }
    executeApplyToAll(kind, false);
  };

  const handleResolveCustomConfirm = (action: 'skip' | 'overwrite' | 'cancel') => {
    if (!pendingCustomConfirm) return;
    const { kind } = pendingCustomConfirm;
    setPendingCustomConfirm(null);
    if (action === 'cancel') return;
    executeApplyToAll(kind, action === 'overwrite');
  };

  const handleUndoBulkApply = () => {
    if (!bulkUndo) return;
    const restoredClips = bulkUndo.snapshot.map(cloneClip);
    const activeId = bulkBatchRef.current.selectedClipId;
    const nextBatch: BulkBatchState = {
      ...bulkBatchRef.current,
      clips: restoredClips,
    };
    setBulkBatch(nextBatch);
    scheduleBulkSave(nextBatch, true);
    const activeClip = activeId ? restoredClips.find((c) => c.id === activeId) ?? null : null;
    if (activeClip) {
      loadClipIntoEditor(activeClip);
    }
    setBanner({ tone: 'info', text: `Undid: ${bulkUndo.label}.` });
    setBulkUndo(null);
  };

  const handleBulkExportApproved = async () => {
    const bridge = window.clipperDesktop?.captionEditor;
    if (!bridge) {
      setBanner({
        tone: 'error',
        text: 'Sequential FFmpeg export runs in the desktop app.',
      });
      return;
    }
    const flushed = flushEditorToBulkClip();
    const approved = flushed.clips.filter((c) => c.status === 'approved');
    if (approved.length === 0) {
      setBanner({ tone: 'error', text: 'Approve at least one clip before exporting.' });
      return;
    }

    bulkExportCancelRef.current = false;
    setIsBulkExporting(true);
    setBanner(null);

    let exportedCount = 0;
    let failedCount = 0;

    try {
      for (let i = 0; i < approved.length; i++) {
        if (bulkExportCancelRef.current) break;
        const clip = approved[i];
        const jobId = `cap_bulk_exp_${Date.now()}_${i}`;
        bulkActiveExportJobIdRef.current = jobId;
        setBulkExportProgress({
          current: i + 1,
          total: approved.length,
          fileName: clip.fileName,
          percent: 2,
        });

        let w = clip.width;
        let h = clip.height;
        let dur = clip.durationSeconds;
        if ((w <= 0 || h <= 0 || dur <= 0) && window.clipperDesktop?.ffmpeg?.probe) {
          try {
            const probed = await window.clipperDesktop.ffmpeg.probe(clip.filePath);
            if (probed.width > 0 && probed.height > 0) {
              w = probed.width;
              h = probed.height;
            }
            if (probed.duration > 0) {
              dur = probed.duration;
            }
          } catch {
            // Fall back to defaults below
          }
        }
        w = w > 0 ? w : 1920;
        h = h > 0 ? h : 1080;
        dur = dur > 0 ? dur : 10;

        const hasCaptionsOrTitles =
          clip.cues.length > 0 || clip.titles.some((t) => t.text.trim().length > 0);
        const hasActiveLogo = Boolean(clip.branding.logo.enabled && clip.branding.logo.logoPath);
        const hasActiveWatermark = Boolean(
          clip.branding.watermark.enabled && clip.branding.watermark.text.trim().length > 0,
        );
        if (!hasCaptionsOrTitles && !hasActiveLogo && !hasActiveWatermark) {
          failedCount += 1;
          updateBulkBatch(
            (prev) => ({
              ...prev,
              clips: prev.clips.map((c) =>
                c.id === clip.id
                  ? { ...c, exportError: 'No captions, titles, or branding to export.' }
                  : c,
              ),
            }),
            true,
          );
          continue;
        }

        const assForClip = generateAssScript({
          cues: clip.cues,
          titles: clip.titles,
          style: clip.style,
          watermark: clip.branding.watermark,
          videoWidth: w,
          videoHeight: h,
          durationSeconds: dur,
        });

        const outputBaseName = `${stemFromName(clip.fileName)}_${
          hasCaptionsOrTitles ? 'captioned' : 'branded'
        }`;

        const res = await bridge.exportVideo({
          jobId,
          inputPath: clip.filePath,
          outputDir: defaultOutputDir,
          assContent: assForClip,
          outputBaseName,
          logoOverlay: hasActiveLogo ? { ...clip.branding.logo, logoDataUrl: undefined } : undefined,
        });

        if (res.cancelled || bulkExportCancelRef.current) {
          break;
        }

        if (res.ok) {
          exportedCount += 1;
          await onClipExported(res, clip.fileName);
          updateBulkBatch(
            (prev) => ({
              ...prev,
              clips: prev.clips.map((c) =>
                c.id === clip.id
                  ? { ...c, exportedPath: res.outputPath, exportError: undefined, width: w, height: h, durationSeconds: dur }
                  : c,
              ),
            }),
            true,
          );
        } else {
          failedCount += 1;
          updateBulkBatch(
            (prev) => ({
              ...prev,
              clips: prev.clips.map((c) =>
                c.id === clip.id ? { ...c, exportError: res.error || 'Export failed.' } : c,
              ),
            }),
            true,
          );
        }
      }

      if (bulkExportCancelRef.current) {
        setBanner({
          tone: 'info',
          text: `Batch export cancelled. Exported ${exportedCount} of ${approved.length} approved clips.`,
        });
      } else {
        setBanner({
          tone: failedCount > 0 && exportedCount === 0 ? 'error' : 'ok',
          text: `Exported ${exportedCount} of ${approved.length} approved ${
            approved.length === 1 ? 'clip' : 'clips'
          }${failedCount > 0 ? ` (${failedCount} failed)` : ''}.`,
        });
      }
    } finally {
      bulkActiveExportJobIdRef.current = null;
      setBulkExportProgress(null);
      setIsBulkExporting(false);
    }
  };

  const handleCancelBulkExport = async () => {
    bulkExportCancelRef.current = true;
    if (bulkActiveExportJobIdRef.current) {
      await window.clipperDesktop?.captionEditor?.cancel(bulkActiveExportJobIdRef.current);
    }
  };

  const lastCaptionBoundsRef = useRef<ReturnType<typeof estimateTextOverlayBoundsPercent> | null>(null);

  const activeCaptionText = useMemo(() => {
    const regrouped = regroupCuesByWordsPerCaption(cues, style.wordsPerCaption);
    const active = regrouped.find((c) => currentTime >= c.start && currentTime <= c.end);
    if (!active) return null;
    if (style.animation === 'word-by-word' && active.words && active.words.length > 0) {
      const activeWord =
        active.words.find((w) => currentTime >= w.start && currentTime <= w.end) ??
        active.words[active.words.length - 1];
      return activeWord?.text || active.text;
    }
    return active.text;
  }, [cues, style.wordsPerCaption, style.animation, currentTime]);

  const activeCaptionBounds = useMemo(() => {
    if (!activeCaptionText) {
      return dragState?.target === 'caption' ? lastCaptionBoundsRef.current : null;
    }
    const bounds = estimateTextOverlayBoundsPercent({
      text: activeCaptionText,
      style,
      videoWidth: videoDims.width,
      videoHeight: videoDims.height,
      lineWidthPercent: style.lineWidthPercent,
      measureLineWidthPx: measureAssLineWidthPx,
    });
    lastCaptionBoundsRef.current = bounds;
    return bounds;
  }, [activeCaptionText, style, videoDims.width, videoDims.height, dragState?.target]);

  const visibleTitlesForHandles = titles.filter(
    (t) =>
      t.text.trim().length > 0 &&
      (t.wholeClip ||
        (currentTime >= t.start && currentTime <= t.end) ||
        dragState?.target === t.id),
  );

  const logoPreviewUrl = useMemo(() => {
    if (!branding.logo.enabled) return null;
    if (branding.logo.logoDataUrl) return branding.logo.logoDataUrl;
    if (branding.logo.logoPath && window.clipperDesktop) {
      return window.clipperDesktop.files.getMediaUrl(branding.logo.logoPath);
    }
    return null;
  }, [branding.logo.enabled, branding.logo.logoDataUrl, branding.logo.logoPath]);

  const isLogoVisibleAtCurrentTime = Boolean(
    logoPreviewUrl &&
      (branding.logo.wholeClip ||
        (currentTime >= branding.logo.start && currentTime <= branding.logo.end)),
  );

  const isLogoHandleVisible = Boolean(
    logoPreviewUrl && (isLogoVisibleAtCurrentTime || inspectorTab === 'branding'),
  );

  const isWatermarkHandleVisible = Boolean(
    branding.watermark.enabled &&
      branding.watermark.text.trim().length > 0 &&
      (branding.watermark.wholeClip ||
        (currentTime >= branding.watermark.start && currentTime <= branding.watermark.end) ||
        inspectorTab === 'branding'),
  );

  const aspectRatioCss = `${videoDims.width} / ${videoDims.height}`;

  return (
    <section className="mx-auto max-w-[1440px] space-y-5 px-6 py-6">
      {/* Hidden browser fallbacks */}
      <input
        ref={localVideoInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={handleLocalVideoFileChange}
      />
      <input
        ref={srtInputRef}
        type="file"
        accept=".srt,text/plain"
        className="hidden"
        onChange={handleImportSrtFileChange}
      />
      <input
        ref={bulkFilesInputRef}
        type="file"
        accept="video/*"
        multiple
        className="hidden"
        onChange={handleBulkFilesInputChange}
      />

      {bulkLibraryPickerOpen && (
        <BulkLibraryPickerModal
          clips={clips}
          existingPaths={new Set(bulkBatch.clips.map((c) => c.filePath))}
          onAdd={handleBulkAddFromLibrary}
          onClose={() => setBulkLibraryPickerOpen(false)}
        />
      )}

      {/* Header & Top Action Bar */}
      <div className="flex flex-col gap-4 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-4 min-w-0">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[var(--text-muted)]">Offline subtitle studio</p>
            <h1 className="font-display mt-0.5 text-2xl font-bold text-[var(--text-primary)]">
              Captions
            </h1>
          </div>

          <div
            role="tablist"
            aria-label="Captions mode"
            className="inline-flex items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={editorMode === 'single'}
              onClick={() => switchEditorMode('single')}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${
                editorMode === 'single'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Subtitles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Single</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={editorMode === 'bulk'}
              onClick={() => switchEditorMode('bulk')}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${
                editorMode === 'bulk'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Bulk</span>
              {bulkBatch.clips.length > 0 && (
                <span className="font-mono-tabular opacity-80">({bulkBatch.clips.length})</span>
              )}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Clip Picker (Single mode only) */}
          {editorMode === 'single' && clips.length > 0 && (
            <Select
              value={selectedClip?.id ?? ''}
              aria-label="Choose clip from Library"
              onChange={(e) => {
                const hit = clips.find((c) => c.id === e.target.value) ?? null;
                onSelectClip(hit);
              }}
              className="min-h-[40px] max-w-[230px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)]"
            >
              <option value="">{localFile ? localFile.fileName : 'Select Library clip…'}</option>
              {clips
                .filter((c) => !c.missing)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fileName}
                  </option>
                ))}
            </Select>
          )}

          {editorMode === 'single' && (
            <>
              <button
                type="button"
                onClick={handleOpenLocalVideo}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open video</span>
              </button>

              <button
                type="button"
                disabled={Boolean(activeJob)}
                onClick={handleLoadSample}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition-colors disabled:opacity-45 ${
                  isSampleMode
                    ? 'border-[#F26B35] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
                <span>Load sample</span>
              </button>
            </>
          )}

          <Select
            value={editorMode === 'bulk' ? bulkBatch.language : language}
            onChange={(e) => {
              const lang = e.target.value as 'auto' | 'en';
              if (editorMode === 'bulk') {
                updateBulkBatch((prev) => ({ ...prev, language: lang }), true);
              } else {
                setLanguage(lang);
              }
            }}
            aria-label="Transcription language"
            className="min-h-[40px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
          >
            <option value="auto">Auto language</option>
            <option value="en">English</option>
          </Select>

          {editorMode === 'single' && (
            <>
              <button
                type="button"
                disabled={!activeSource || isSampleMode || isEditingDisabled || Boolean(activeJob)}
                onClick={() => handleTranscribe(false)}
                title={isCleanCopyDeleted ? 'Disabled because the clean copy was deleted' : undefined}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-45"
              >
                <Subtitles className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
                <span>{fromCache ? 'Load cached' : 'Transcribe'}</span>
              </button>

              {fromCache && (
                <button
                  type="button"
                  disabled={Boolean(activeJob) || isEditingDisabled}
                  onClick={() => handleTranscribe(true)}
                  title="Re-run whisper transcription"
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </>
          )}

          <button
            type="button"
            disabled={isEditingDisabled}
            onClick={handleImportSrt}
            title={isCleanCopyDeleted ? 'Disabled because the clean copy was deleted' : undefined}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import .srt</span>
          </button>

          <button
            type="button"
            disabled={cues.length === 0}
            onClick={handleExportSrt}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export .srt</span>
          </button>

          {editorMode === 'single' && (
            <button
              type="button"
              disabled={!activeSource || isSampleMode || isCleanCopyDeleted || Boolean(activeJob)}
              onClick={handleExportVideo}
              title={
                isCleanCopyDeleted
                  ? 'Re-export is disabled because the clean copy was deleted'
                  : isSampleMode
                    ? 'Video export is disabled in sample mode'
                    : undefined
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
            >
              <Film className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
              <span>Export video</span>
            </button>
          )}
        </div>
      </div>

      {/* Bulk Mode Queue & Batch Controls */}
      {editorMode === 'bulk' && (
        <BulkQueuePanel
          clips={bulkBatch.clips}
          selectedClipId={bulkBatch.selectedClipId}
          captionPresets={allPresets}
          brandPresets={brandPresets}
          defaultCaptionPresetId={bulkBatch.defaultCaptionPresetId}
          defaultBrandPresetId={bulkBatch.defaultBrandPresetId}
          isTranscribingQueue={isBulkTranscribing}
          isExportingBatch={isBulkExporting}
          exportProgress={bulkExportProgress}
          hasUndoApply={Boolean(bulkUndo)}
          undoLabel={bulkUndo?.label ?? null}
          canReveal={isDesktop}
          pendingCustomConfirm={pendingCustomConfirm}
          onSelectClip={selectBulkClip}
          onRemoveClip={handleBulkRemoveClip}
          onRetryClip={handleBulkRetryClip}
          onOpenLibraryPicker={() => setBulkLibraryPickerOpen(true)}
          onAddFiles={handleBulkAddFiles}
          onAddFolder={handleBulkAddFolder}
          onChangeDefaultCaptionPreset={(id) =>
            updateBulkBatch((prev) => ({ ...prev, defaultCaptionPresetId: id }), true)
          }
          onChangeDefaultBrandPreset={(id) =>
            updateBulkBatch((prev) => ({ ...prev, defaultBrandPresetId: id }), true)
          }
          onStartTranscribeQueue={runBulkTranscribeQueue}
          onCancelTranscribeQueue={handleCancelBulkTranscribe}
          onPrevious={handleBulkPrevious}
          onNext={handleBulkNext}
          onApproveAndNext={handleBulkApproveAndNext}
          onApplyPositionsToAll={() => requestApplyToAll('positions')}
          onApplyStyleToAll={() => requestApplyToAll('style')}
          onResolveCustomConfirm={handleResolveCustomConfirm}
          onUndoApply={handleUndoBulkApply}
          onExportApproved={handleBulkExportApproved}
          onCancelExportBatch={handleCancelBulkExport}
          onRevealPath={onRevealPath}
        />
      )}

      {/* Live Job Progress */}
      {activeJob && (
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 shadow-[var(--shadow-card)]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--text-primary)]">
              {activeJob.kind === 'transcribe' ? 'Transcribing audio' : 'Exporting captioned video'} ·{' '}
              <span className="font-normal text-[var(--text-secondary)]">{activeJob.stage}</span>
            </span>
            <div className="flex items-center gap-3">
              <span className="font-mono-tabular font-bold text-[#F26B35]">
                {Math.round(activeJob.progress)}%
              </span>
              <button
                type="button"
                onClick={handleCancelActiveJob}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-xs font-semibold text-[var(--status-err-text)] hover:bg-[var(--status-err-bg)]"
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancel</span>
              </button>
            </div>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full bg-[#F26B35] transition-[width] duration-150"
              style={{ width: `${Math.max(2, activeJob.progress)}%` }}
            />
          </div>
        </div>
      )}

      {/* Status Banner */}
      {banner && (
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 text-xs font-medium ${
            banner.tone === 'ok'
              ? 'border-[var(--status-ok-text)]/25 bg-[var(--status-ok-bg)] text-[var(--status-ok-text)]'
              : banner.tone === 'error'
                ? 'border-[var(--status-err-text)]/25 bg-[var(--status-err-bg)] text-[var(--status-err-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
          }`}
        >
          <span>{banner.text}</span>
          <div className="flex items-center gap-2">
            {banner.revealPath && onRevealPath && isDesktop && (
              <button
                type="button"
                onClick={() => onRevealPath(banner.revealPath!)}
                className="rounded-full border border-current/25 px-3 py-1 font-semibold hover:bg-black/5"
              >
                Show in folder
              </button>
            )}
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss message"
              className="rounded-full p-1 hover:bg-black/5"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Clean copy deleted explanation banner */}
      {isCleanCopyDeleted && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--status-err-text)]/25 bg-[var(--status-err-bg)] px-4 py-3 text-xs font-medium text-[var(--status-err-deep)]"
        >
          <span>
            The clean copy for this clip was deleted, so caption editing and video re-export are
            disabled. Your captioned video is untouched, and you can still export <strong>.srt</strong>.
          </span>
          <button
            type="button"
            disabled={cues.length === 0}
            onClick={handleExportSrt}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[var(--status-err-text)]/30 bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export .srt</span>
          </button>
        </div>
      )}

      {/* Main Editor Workspace: Video Stage + Right Inspector */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Left: Video Player + Live JASSUB Overlay */}
        <div className="flex flex-col gap-4 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)]">
          {!activeSource && !isSampleMode ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-input)] p-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--bg-card)] text-[#F26B35] shadow-xs">
                <Subtitles className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="font-display mt-4 text-lg font-bold text-[var(--text-primary)]">
                {editorMode === 'bulk' ? 'No bulk clip selected' : 'Choose a clip to caption'}
              </h2>
              <p className="mt-1.5 max-w-md text-sm text-[var(--text-secondary)]">
                {editorMode === 'bulk'
                  ? 'Add videos from Library, files, or a folder above, then select any clip in the list to preview and edit.'
                  : 'Open a video file from your computer, or click “Add captions” on any clip in Library.'}
              </p>
              {editorMode === 'single' && (
                <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleOpenLocalVideo}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                  >
                    <FolderOpen className="h-4 w-4" aria-hidden="true" />
                    <span>Open video</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadSample}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <Sparkles className="h-4 w-4 text-[#F26B35]" aria-hidden="true" />
                    <span>Load sample</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleImportSrt}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    <span>Import .srt</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="truncate font-semibold text-[var(--text-primary)]">
                    {isSampleMode ? 'Sample preview (9:16 solid background)' : activeSource!.fileName}
                  </span>
                  <span className="font-mono-tabular shrink-0 text-[var(--text-muted)]">
                    {videoDims.width}×{videoDims.height}
                  </span>
                  {isSampleMode && (
                    <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                      Sample
                    </span>
                  )}
                  {!isSampleMode && fromCache && (
                    <span className="rounded-full bg-[var(--status-ok-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-ok-text)]">
                      Cached
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={captionsEnabled}
                      disabled={isEditingDisabled}
                      onChange={(e) => setCaptionsEnabled(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#F26B35]"
                    />
                    <span>Show captions</span>
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={titlesEnabled}
                      disabled={isEditingDisabled}
                      onChange={(e) => setTitlesEnabled(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#F26B35]"
                    />
                    <span>Show title</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowSafeGuides((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                      showSafeGuides
                        ? 'border-[#F26B35] bg-[var(--accent-soft)] text-[var(--accent-text)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Grid className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Safe guides</span>
                  </button>
                </div>
              </div>

              {/* Aspect-Locked Video / Sample Stage */}
              <div className="flex w-full items-center justify-center rounded-2xl bg-[#0D0D0C] p-3">
                <div
                  ref={stageRef}
                  className={`relative max-h-[540px] w-full overflow-hidden rounded-lg ${
                    isSampleMode ? 'bg-[#1D1F24]' : 'bg-black'
                  }`}
                  style={{ aspectRatio: aspectRatioCss, maxWidth: videoDims.height > videoDims.width ? '340px' : '100%' }}
                >
                  {isSampleMode ? (
                    <div
                      onClick={togglePlay}
                      role="presentation"
                      className="h-full w-full cursor-pointer bg-[#1D1F24]"
                    />
                  ) : (
                    <video
                      ref={videoRef}
                      src={activeSource!.mediaUrl}
                      muted={isMuted}
                      playsInline
                      onClick={togglePlay}
                      onLoadedMetadata={(e) => {
                        const v = e.currentTarget;
                        if (v.videoWidth > 0 && v.videoHeight > 0) {
                          setVideoDims({ width: v.videoWidth, height: v.videoHeight });
                        }
                        if (Number.isFinite(v.duration) && v.duration > 0) {
                          setDuration(v.duration);
                        }
                      }}
                      onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onEnded={() => setIsPlaying(false)}
                      className="h-full w-full cursor-pointer object-contain"
                    />
                  )}

                  {/* Brand Logo Overlay (matches FFmpeg order: video -> logo -> ASS) */}
                  {isLogoVisibleAtCurrentTime && logoPreviewUrl && (
                    <img
                      src={logoPreviewUrl}
                      alt=""
                      draggable={false}
                      className="pointer-events-none absolute select-none"
                      style={{
                        left: `${branding.logo.posX}%`,
                        top: `${branding.logo.posY}%`,
                        width: `${branding.logo.sizePercent}%`,
                        opacity: clamp(branding.logo.opacity, 0, 100) / 100,
                        transform: 'translate(-50%, -50%)',
                      }}
                    />
                  )}

                  {/* Live ASS Overlay rendered by locally bundled JASSUB */}
                  <JassubOverlay
                    videoRef={videoRef}
                    assContent={assContent}
                    videoKey={isSampleMode ? '__sample_9x16__' : activeSource!.key}
                    manualTime={isSampleMode ? currentTime : undefined}
                    manualWidth={isSampleMode ? SAMPLE_WIDTH : undefined}
                    manualHeight={isSampleMode ? SAMPLE_HEIGHT : undefined}
                    onError={setOverlayError}
                  />

                  {/* Safe-area guides */}
                  {showSafeGuides && (
                    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                      <div className="absolute inset-[5%] border border-dashed border-white/45" />
                      <div className="absolute inset-[10%] border border-dashed border-[#F26B35]/65" />
                      <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/25" />
                      <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-white/25" />
                    </div>
                  )}

                  {/* Active Centre Snap Guides while dragging */}
                  {snapGuideX && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[#F26B35] shadow-[0_0_6px_#F26B35]"
                    />
                  )}
                  {snapGuideY && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[#F26B35] shadow-[0_0_6px_#F26B35]"
                    />
                  )}
                  {snapCorner && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute border border-dashed border-[#F26B35]/85"
                      style={{
                        inset: `${clamp(
                          dragState?.target === BRAND_WATERMARK_DRAG_TARGET
                            ? branding.watermark.marginPercent
                            : branding.logo.marginPercent,
                          0,
                          25,
                        )}%`,
                      }}
                    />
                  )}

                  {/* Transparent draggable hit box over rendered caption text */}
                  {captionsEnabled && !isEditingDisabled && activeCaptionBounds && (
                    <button
                      type="button"
                      onPointerDown={startDrag('caption')}
                      aria-label="Drag to reposition captions"
                      style={{
                        left: `${style.posX}%`,
                        top: `${style.posY}%`,
                        width: `${activeCaptionBounds.widthPercent}%`,
                        height: `${activeCaptionBounds.heightPercent}%`,
                        transform: activeCaptionBounds.transform,
                      }}
                      className={`absolute cursor-move rounded border bg-transparent focus:outline-none ${
                        dragState?.target === 'caption'
                          ? 'border-dashed border-[#F26B35]'
                          : 'border-transparent hover:border-dashed hover:border-white/75 focus-visible:border-dashed focus-visible:border-white/75'
                      }`}
                    />
                  )}

                  {/* Transparent draggable hit boxes over rendered title overlays */}
                  {titlesEnabled && !isEditingDisabled && visibleTitlesForHandles.map((t, idx) => {
                    const bounds = estimateTextOverlayBoundsPercent({
                      text: t.text,
                      style: t.style,
                      videoWidth: videoDims.width,
                      videoHeight: videoDims.height,
                      isTitle: true,
                      measureLineWidthPx: measureAssLineWidthPx,
                    });
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onPointerDown={startDrag(t.id)}
                        aria-label={`Drag title ${idx + 1}`}
                        style={{
                          left: `${t.style.posX}%`,
                          top: `${t.style.posY}%`,
                          width: `${bounds.widthPercent}%`,
                          height: `${bounds.heightPercent}%`,
                          transform: bounds.transform,
                        }}
                        className={`absolute cursor-move rounded border bg-transparent focus:outline-none ${
                          dragState?.target === t.id
                            ? 'border-dashed border-[#F26B35]'
                            : 'border-transparent hover:border-dashed hover:border-white/75 focus-visible:border-dashed focus-visible:border-white/75'
                        }`}
                      />
                    );
                  })}

                  {/* Draggable Brand Logo Handle */}
                  {!isEditingDisabled && isLogoHandleVisible && (
                    <button
                      type="button"
                      onPointerDown={startDrag(BRAND_LOGO_DRAG_TARGET)}
                      aria-label="Drag to reposition logo"
                      title="Drag to move logo (snaps to corners and centre)"
                      style={{
                        left: `${branding.logo.posX}%`,
                        top: `${branding.logo.posY}%`,
                        transform: 'translate(-50%, -50%)',
                      }}
                      className={`absolute flex cursor-grab items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold backdrop-blur-sm transition-opacity active:cursor-grabbing ${
                        dragState?.target === BRAND_LOGO_DRAG_TARGET || inspectorTab === 'branding'
                          ? 'border-[#F26B35] bg-[#141414]/90 text-[#F26B35] opacity-100'
                          : 'border-white/35 bg-[#141414]/55 text-white/90 opacity-60 hover:opacity-100'
                      }`}
                    >
                      <ImagePlus className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>Logo</span>
                    </button>
                  )}

                  {/* Draggable Text Watermark Handle */}
                  {!isEditingDisabled && isWatermarkHandleVisible && (
                    <button
                      type="button"
                      onPointerDown={startDrag(BRAND_WATERMARK_DRAG_TARGET)}
                      aria-label="Drag to reposition text watermark"
                      title="Drag to move watermark (snaps to corners and centre)"
                      style={{
                        left: `${branding.watermark.posX}%`,
                        top: `${branding.watermark.posY}%`,
                        transform: 'translate(-50%, -50%)',
                      }}
                      className={`absolute flex cursor-grab items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold backdrop-blur-sm transition-opacity active:cursor-grabbing ${
                        dragState?.target === BRAND_WATERMARK_DRAG_TARGET ||
                        inspectorTab === 'branding'
                          ? 'border-[#F26B35] bg-[#141414]/90 text-[#F26B35] opacity-100'
                          : 'border-white/35 bg-[#141414]/55 text-white/90 opacity-60 hover:opacity-100'
                      }`}
                    >
                      <Type className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>Watermark</span>
                    </button>
                  )}
                </div>
              </div>

              {overlayError && (
                <p className="text-xs text-[var(--status-err-text)]">
                  Preview renderer notice: {overlayError}
                </p>
              )}

              {/* Transport Bar */}
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Play className="ml-0.5 h-4 w-4" aria-hidden="true" />
                  )}
                </button>

                <span className="font-mono-tabular w-12 shrink-0 text-right text-xs font-semibold text-[var(--text-primary)]">
                  {formatShortTime(currentTime)}
                </span>

                <div className="min-w-0 flex-1">
                  <RangeSlider
                    min={0}
                    max={Math.max(0.1, duration || 1)}
                    step={0.05}
                    value={Math.min(currentTime, duration || 1)}
                    onChange={seekTo}
                    ariaLabel="Seek playback"
                    size="sm"
                    dotCount={16}
                  />
                </div>

                <span className="font-mono-tabular w-12 shrink-0 text-xs text-[var(--text-muted)]">
                  {formatShortTime(duration)}
                </span>

                <button
                  type="button"
                  disabled={isSampleMode}
                  onClick={() => setIsMuted((m) => !m)}
                  aria-label={isMuted ? 'Unmute' : 'Mute'}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
                >
                  {isMuted ? (
                    <VolumeX className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </>
          )}
        </div>

        {/* Right: Inspector Panel (Style / Transcript / Titles) */}
        <aside className="flex max-h-[780px] flex-col overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-card)]">
          {/* Tabs */}
          <div className="grid shrink-0 grid-cols-4 gap-1 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-soft)] p-2">
            {(
              [
                { id: 'style', label: 'Style', icon: Sparkles },
                { id: 'transcript', label: `Lines (${cues.length})`, icon: FileText },
                { id: 'titles', label: `Titles (${titles.length})`, icon: Type },
                { id: 'branding', label: 'Branding', icon: ImagePlus },
              ] as Array<{ id: InspectorTab; label: string; icon: typeof Sparkles }>
            ).map((tab) => {
              const Icon = tab.icon;
              const active = inspectorTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInspectorTab(tab.id)}
                  className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-full px-1.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div
            aria-disabled={isEditingDisabled || undefined}
            className={`min-h-0 flex-1 overflow-y-auto p-4 space-y-5 ${
              isEditingDisabled ? 'pointer-events-none opacity-55' : ''
            }`}
          >
            {/* TAB 1: STYLE & PRESETS */}
            {inspectorTab === 'style' && (
              <>
                {/* Presets */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[var(--text-primary)]">Presets</span>
                    <button
                      type="button"
                      onClick={() => setSavingPresetName('')}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
                      <span>Save preset</span>
                    </button>
                  </div>

                  {savingPresetName !== null && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        autoFocus
                        value={savingPresetName}
                        onChange={(e) => setSavingPresetName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') confirmSavePreset();
                          if (e.key === 'Escape') setSavingPresetName(null);
                        }}
                        placeholder="Preset name…"
                        className="min-h-[34px] flex-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
                      />
                      <button
                        type="button"
                        onClick={confirmSavePreset}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]"
                        aria-label="Confirm save preset"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setSavingPresetName(null)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] text-[var(--text-secondary)]"
                        aria-label="Cancel save preset"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-1.5">
                    {allPresets.map((preset) => {
                      const active = activePresetId === preset.id;
                      const isRenaming = renamingPresetId === preset.id;
                      return (
                        <div
                          key={preset.id}
                          className={`group flex items-center justify-between gap-1 rounded-xl border px-2.5 py-1.5 transition-colors ${
                            active
                              ? 'border-[#F26B35] bg-[var(--accent-soft)]'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-input)] hover:bg-[var(--bg-subtle)]'
                          }`}
                        >
                          {isRenaming ? (
                            <input
                              type="text"
                              autoFocus
                              value={renamePresetText}
                              onChange={(e) => setRenamePresetText(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRenamePreset(preset.id);
                                if (e.key === 'Escape') setRenamingPresetId(null);
                              }}
                              onBlur={() => commitRenamePreset(preset.id)}
                              className="w-full bg-transparent text-xs font-semibold text-[var(--text-primary)] outline-none"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => applyPreset(preset)}
                              className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-[var(--text-primary)]"
                            >
                              {preset.name}
                            </button>
                          )}

                          {!preset.builtIn && !isRenaming && (
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingPresetId(preset.id);
                                  setRenamePresetText(preset.name);
                                }}
                                aria-label={`Rename ${preset.name}`}
                                className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              >
                                <Edit3 className="h-3 w-3" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteUserPreset(preset.id)}
                                aria-label={`Delete ${preset.name}`}
                                className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--status-err-text)]"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Typography */}
                <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-[var(--text-primary)]">Font</label>
                    <Select
                      value={style.fontFamily}
                      onChange={(e) => patchStyle({ fontFamily: e.target.value as CaptionFontFamily })}
                      className="min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                    >
                      {CAPTION_FONTS.map((f) => (
                        <option key={f.family} value={f.family} style={{ fontFamily: f.family }}>
                          {f.label}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--text-secondary)]">Size</span>
                      <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                        {style.fontSize}px
                      </span>
                    </div>
                    <RangeSlider
                      min={24}
                      max={120}
                      step={2}
                      value={style.fontSize}
                      onChange={(v) => patchStyle({ fontSize: v })}
                      ariaLabel="Caption font size"
                      size="sm"
                      dotCount={12}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => patchStyle({ bold: !style.bold })}
                      aria-pressed={style.bold}
                      className={`inline-flex h-9 items-center gap-1 rounded-xl border px-3 text-xs font-semibold ${
                        style.bold
                          ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <Bold className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => patchStyle({ italic: !style.italic })}
                      aria-pressed={style.italic}
                      className={`inline-flex h-9 items-center gap-1 rounded-xl border px-3 text-xs font-semibold ${
                        style.italic
                          ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <Italic className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => patchStyle({ uppercase: !style.uppercase })}
                      aria-pressed={style.uppercase}
                      className={`inline-flex h-9 items-center rounded-xl border px-3 text-xs font-bold ${
                        style.uppercase
                          ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                      }`}
                    >
                      AA
                    </button>

                    <div className="ml-auto flex items-center gap-1">
                      {(
                        [
                          { id: 'left', icon: AlignLeft },
                          { id: 'center', icon: AlignCenter },
                          { id: 'right', icon: AlignRight },
                        ] as Array<{ id: CaptionAlignment; icon: typeof AlignCenter }>
                      ).map((al) => {
                        const Icon = al.icon;
                        const active = style.alignment === al.id;
                        return (
                          <button
                            key={al.id}
                            type="button"
                            onClick={() => patchStyle({ alignment: al.id })}
                            aria-label={`Align ${al.id}`}
                            aria-pressed={active}
                            className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border ${
                              active
                                ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                                : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Colours, Outline, Shadow, Background Box */}
                <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1 text-xs">
                      <span className="font-semibold text-[var(--text-secondary)]">Text</span>
                      <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1.5">
                        <input
                          type="color"
                          value={style.textColor}
                          onChange={(e) => patchStyle({ textColor: e.target.value })}
                          className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                        />
                        <span className="font-mono-tabular truncate text-[10px] text-[var(--text-muted)]">
                          {style.textColor}
                        </span>
                      </div>
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="font-semibold text-[var(--text-secondary)]">Highlight</span>
                      <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1.5">
                        <input
                          type="color"
                          value={style.highlightColor}
                          onChange={(e) => patchStyle({ highlightColor: e.target.value })}
                          className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                        />
                        <span className="font-mono-tabular truncate text-[10px] text-[var(--text-muted)]">
                          {style.highlightColor}
                        </span>
                      </div>
                    </label>
                    <label className="space-y-1 text-xs">
                      <span className="font-semibold text-[var(--text-secondary)]">Outline</span>
                      <div className="flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1.5">
                        <input
                          type="color"
                          value={style.outlineColor}
                          onChange={(e) => patchStyle({ outlineColor: e.target.value })}
                          className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                        />
                        <span className="font-mono-tabular truncate text-[10px] text-[var(--text-muted)]">
                          {style.outlineColor}
                        </span>
                      </div>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[var(--text-secondary)]">Outline</span>
                        <span className="font-mono-tabular text-[var(--text-primary)]">{style.outlineWidth}</span>
                      </div>
                      <RangeSlider
                        min={0}
                        max={12}
                        step={0.5}
                        value={style.outlineWidth}
                        onChange={(v) => patchStyle({ outlineWidth: v })}
                        ariaLabel="Outline width"
                        size="sm"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[var(--text-secondary)]">Shadow</span>
                        <span className="font-mono-tabular text-[var(--text-primary)]">{style.shadowDepth}</span>
                      </div>
                      <RangeSlider
                        min={0}
                        max={10}
                        step={0.5}
                        value={style.shadowDepth}
                        onChange={(v) => patchStyle({ shadowDepth: v })}
                        ariaLabel="Shadow depth"
                        size="sm"
                      />
                    </div>
                  </div>

                  {/* Background Box */}
                  <div className="space-y-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
                    <label className="flex cursor-pointer items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
                      <span>Background box</span>
                      <input
                        type="checkbox"
                        checked={style.bgBoxEnabled}
                        onChange={(e) => patchStyle({ bgBoxEnabled: e.target.checked })}
                        className="h-4 w-4 accent-[#F26B35]"
                      />
                    </label>
                    {style.bgBoxEnabled && (
                      <div className="grid grid-cols-[auto_1fr] items-center gap-3 pt-1">
                        <input
                          type="color"
                          value={style.bgBoxColor}
                          onChange={(e) => patchStyle({ bgBoxColor: e.target.value })}
                          aria-label="Background box colour"
                          className="h-7 w-9 cursor-pointer rounded border border-[var(--border-hairline)] bg-transparent p-0"
                        />
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-[var(--text-secondary)]">Opacity</span>
                            <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                              {style.bgBoxOpacity}%
                            </span>
                          </div>
                          <RangeSlider
                            min={10}
                            max={100}
                            step={5}
                            value={style.bgBoxOpacity}
                            onChange={(v) => patchStyle({ bgBoxOpacity: v })}
                            ariaLabel="Background box opacity"
                            size="sm"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Layout & Animation */}
                <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[var(--text-secondary)]">Words / line</span>
                        <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                          {style.wordsPerCaption}
                        </span>
                      </div>
                      <RangeSlider
                        min={1}
                        max={8}
                        step={1}
                        value={style.wordsPerCaption}
                        onChange={(v) => patchStyle({ wordsPerCaption: v })}
                        ariaLabel="Words per caption"
                        size="sm"
                        dotCount={8}
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[var(--text-secondary)]">Line width</span>
                        <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                          {style.lineWidthPercent}%
                        </span>
                      </div>
                      <RangeSlider
                        min={30}
                        max={96}
                        step={2}
                        value={style.lineWidthPercent}
                        onChange={(v) => patchStyle({ lineWidthPercent: v })}
                        ariaLabel="Caption line width percentage"
                        size="sm"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-[var(--text-primary)]">Animation</label>
                    <Select
                      value={style.animation}
                      onChange={(e) => patchStyle({ animation: e.target.value as CaptionAnimation })}
                      aria-label="Caption animation"
                      className="min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                    >
                      {CAPTION_ANIMATION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-semibold text-[var(--text-secondary)]">Animation speed</span>
                      <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                        {style.animationSpeed.toFixed(2)}×
                      </span>
                    </div>
                    <RangeSlider
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={style.animationSpeed}
                      onChange={(v) => patchStyle({ animationSpeed: Number(v.toFixed(2)) })}
                      ariaLabel="Caption animation speed"
                      size="sm"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-1 text-xs text-[var(--text-muted)]">
                    <span className="font-mono-tabular">
                      Position: {style.posX.toFixed(1)}%, {style.posY.toFixed(1)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => patchStyle({ posX: 50, posY: 82 })}
                      className="font-semibold text-[var(--accent-text)] hover:underline"
                    >
                      Reset centre
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: TRANSCRIPT */}
            {inspectorTab === 'transcript' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[var(--text-primary)]">Transcript lines</span>
                  <button
                    type="button"
                    onClick={addCue}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add line</span>
                  </button>
                </div>

                {cues.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-input)] p-6 text-center text-xs text-[var(--text-secondary)]">
                    No captions yet. Run Transcribe, import an .srt file, or add lines manually.
                  </div>
                ) : (
                  cues.map((cue, idx) => {
                    const isActive = cue.id === activeCueId;
                    return (
                      <div
                        key={cue.id}
                        className={`space-y-2 rounded-2xl border p-3 transition-colors ${
                          isActive
                            ? 'border-[#F26B35] bg-[var(--accent-soft)]/50'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-input)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => seekTo(cue.start)}
                            className="font-mono-tabular inline-flex items-center gap-1 rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-primary)] hover:text-[#F26B35]"
                            title="Seek to line"
                          >
                            <Play className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>{formatShortTime(cue.start)}</span>
                          </button>

                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              step={0.1}
                              min={0}
                              value={Number(cue.start.toFixed(2))}
                              onChange={(e) => updateCueTime(cue.id, 'start', parseFloat(e.target.value))}
                              aria-label={`Line ${idx + 1} start seconds`}
                              className="font-mono-tabular w-16 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]"
                            />
                            <span className="text-[10px] text-[var(--text-muted)]">–</span>
                            <input
                              type="number"
                              step={0.1}
                              min={0.1}
                              value={Number(cue.end.toFixed(2))}
                              onChange={(e) => updateCueTime(cue.id, 'end', parseFloat(e.target.value))}
                              aria-label={`Line ${idx + 1} end seconds`}
                              className="font-mono-tabular w-16 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]"
                            />
                          </div>
                        </div>

                        <textarea
                          rows={2}
                          value={cue.text}
                          onChange={(e) => updateCueText(cue.id, e.target.value)}
                          onFocus={() => seekTo(cue.start)}
                          aria-label={`Line ${idx + 1} text`}
                          className="w-full resize-none rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
                        />

                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => splitCue(cue.id)}
                            disabled={cue.text.trim().split(/\s+/).length < 2}
                            title="Split line"
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
                          >
                            <Scissors className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Split</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => mergeWithNext(cue.id)}
                            disabled={idx >= cues.length - 1}
                            title="Merge with next line"
                            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
                          >
                            <Merge className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Merge</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteCue(cue.id)}
                            title="Delete line"
                            aria-label={`Delete line ${idx + 1}`}
                            className="inline-flex items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] p-1 text-[var(--text-muted)] hover:text-[var(--status-err-text)]"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* TAB 3: TITLES */}
            {inspectorTab === 'titles' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[var(--text-primary)]">Title overlays</span>
                  <button
                    type="button"
                    onClick={addTitle}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--btn-primary-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add title</span>
                  </button>
                </div>

                {titles.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-input)] p-6 text-center text-xs text-[var(--text-secondary)]">
                    Add persistent or timed titles and drag them directly on the video preview.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {titles.map((t, idx) => (
                      <div
                        key={t.id}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                          selectedTitleId === t.id
                            ? 'border-[#F26B35] bg-[var(--accent-soft)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-input)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedTitleId(t.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                            T{idx + 1}: {t.text || '(empty)'}
                          </div>
                          <div className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                            {t.wholeClip
                              ? 'Whole clip'
                              : `${formatShortTime(t.start)} – ${formatShortTime(t.end)}`}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteTitle(t.id)}
                          aria-label={`Delete title ${idx + 1}`}
                          className="rounded-full p-1 text-[var(--text-muted)] hover:text-[var(--status-err-text)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {activeTitle && (
                  <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-[var(--text-primary)]">Text</label>
                      <textarea
                        rows={2}
                        value={activeTitle.text}
                        onChange={(e) => updateTitle(activeTitle.id, { text: e.target.value })}
                        className="w-full resize-none rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)]"
                      />
                    </div>

                    <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)]">
                      <span>Show for whole clip</span>
                      <input
                        type="checkbox"
                        checked={activeTitle.wholeClip}
                        onChange={(e) => updateTitle(activeTitle.id, { wholeClip: e.target.checked })}
                        className="h-4 w-4 accent-[#F26B35]"
                      />
                    </label>

                    {!activeTitle.wholeClip && (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="space-y-1 text-xs">
                          <span className="font-semibold text-[var(--text-secondary)]">Start (s)</span>
                          <input
                            type="number"
                            min={0}
                            step={0.1}
                            value={Number(activeTitle.start.toFixed(2))}
                            onChange={(e) =>
                              updateTitle(activeTitle.id, {
                                start: Math.max(0, parseFloat(e.target.value) || 0),
                              })
                            }
                            className="font-mono-tabular w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                          />
                        </label>
                        <label className="space-y-1 text-xs">
                          <span className="font-semibold text-[var(--text-secondary)]">End (s)</span>
                          <input
                            type="number"
                            min={0.1}
                            step={0.1}
                            value={Number(activeTitle.end.toFixed(2))}
                            onChange={(e) =>
                              updateTitle(activeTitle.id, {
                                end: Math.max(
                                  activeTitle.start + 0.1,
                                  parseFloat(e.target.value) || activeTitle.start + 1,
                                ),
                              })
                            }
                            className="font-mono-tabular w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                          />
                        </label>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[var(--text-primary)]">Font</label>
                      <Select
                        value={activeTitle.style.fontFamily}
                        onChange={(e) =>
                          updateTitleStyle(activeTitle.id, {
                            fontFamily: e.target.value as CaptionFontFamily,
                          })
                        }
                        className="min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                      >
                        {CAPTION_FONTS.map((f) => (
                          <option key={f.family} value={f.family}>
                            {f.label}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[var(--text-secondary)]">Size</span>
                        <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                          {activeTitle.style.fontSize}px
                        </span>
                      </div>
                      <RangeSlider
                        min={24}
                        max={140}
                        step={2}
                        value={activeTitle.style.fontSize}
                        onChange={(v) => updateTitleStyle(activeTitle.id, { fontSize: v })}
                        ariaLabel="Title font size"
                        size="sm"
                      />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateTitleStyle(activeTitle.id, { bold: !activeTitle.style.bold })}
                        className={`inline-flex h-8 items-center rounded-xl border px-3 text-xs font-semibold ${
                          activeTitle.style.bold
                            ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                        }`}
                      >
                        <Bold className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateTitleStyle(activeTitle.id, { italic: !activeTitle.style.italic })}
                        className={`inline-flex h-8 items-center rounded-xl border px-3 text-xs font-semibold ${
                          activeTitle.style.italic
                            ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                        }`}
                      >
                        <Italic className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateTitleStyle(activeTitle.id, { uppercase: !activeTitle.style.uppercase })
                        }
                        className={`inline-flex h-8 items-center rounded-xl border px-3 text-xs font-bold ${
                          activeTitle.style.uppercase
                            ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                        }`}
                      >
                        AA
                      </button>
                      <input
                        type="color"
                        value={activeTitle.style.textColor}
                        onChange={(e) => updateTitleStyle(activeTitle.id, { textColor: e.target.value })}
                        aria-label="Title text colour"
                        className="ml-auto h-8 w-9 cursor-pointer rounded border border-[var(--border-hairline)] bg-transparent p-0"
                      />
                      <input
                        type="color"
                        value={activeTitle.style.outlineColor}
                        onChange={(e) =>
                          updateTitleStyle(activeTitle.id, { outlineColor: e.target.value })
                        }
                        aria-label="Title outline colour"
                        className="h-8 w-9 cursor-pointer rounded border border-[var(--border-hairline)] bg-transparent p-0"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-[var(--text-primary)]">Animation</label>
                      <Select
                        value={activeTitle.style.animation}
                        onChange={(e) =>
                          updateTitleStyle(activeTitle.id, {
                            animation: e.target.value as TitleAnimation,
                          })
                        }
                        className="min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                      >
                        {TITLE_ANIMATION_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-semibold text-[var(--text-secondary)]">Speed</span>
                        <span className="font-mono-tabular text-[var(--text-primary)]">
                          {activeTitle.style.animationSpeed.toFixed(2)}×
                        </span>
                      </div>
                      <RangeSlider
                        min={0.5}
                        max={2.0}
                        step={0.05}
                        value={activeTitle.style.animationSpeed}
                        onChange={(v) =>
                          updateTitleStyle(activeTitle.id, { animationSpeed: Number(v.toFixed(2)) })
                        }
                        ariaLabel="Title animation speed"
                        size="sm"
                      />
                    </div>

                    <div className="space-y-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3">
                      <label className="flex cursor-pointer items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
                        <span>Background box</span>
                        <input
                          type="checkbox"
                          checked={activeTitle.style.bgBoxEnabled}
                          onChange={(e) =>
                            updateTitleStyle(activeTitle.id, { bgBoxEnabled: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#F26B35]"
                        />
                      </label>
                      {activeTitle.style.bgBoxEnabled && (
                        <div className="grid grid-cols-[auto_1fr] items-center gap-3 pt-1">
                          <input
                            type="color"
                            value={activeTitle.style.bgBoxColor}
                            onChange={(e) =>
                              updateTitleStyle(activeTitle.id, { bgBoxColor: e.target.value })
                            }
                            className="h-7 w-9 cursor-pointer rounded border border-[var(--border-hairline)] bg-transparent p-0"
                          />
                          <RangeSlider
                            min={10}
                            max={100}
                            step={5}
                            value={activeTitle.style.bgBoxOpacity}
                            onChange={(v) => updateTitleStyle(activeTitle.id, { bgBoxOpacity: v })}
                            ariaLabel="Title background box opacity"
                            size="sm"
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                      <span className="font-mono-tabular">
                        Position: {activeTitle.style.posX.toFixed(1)}%, {activeTitle.style.posY.toFixed(1)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => updateTitleStyle(activeTitle.id, { posX: 50 })}
                        className="font-semibold text-[var(--accent-text)] hover:underline"
                      >
                        Centre X
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: BRANDING */}
            {inspectorTab === 'branding' && (
              <BrandingTab
                branding={branding}
                brandPresets={brandPresets}
                activeBrandPresetId={activeBrandPresetId}
                videoWidth={videoDims.width}
                videoHeight={videoDims.height}
                onChangeBranding={handleBrandingChange}
                onApplyPreset={applyBrandPreset}
                onSavePreset={handleSaveBrandPreset}
                onRenamePreset={handleRenameBrandPreset}
                onDeletePreset={handleDeleteBrandPreset}
                onNotify={(tone, text) => setBanner({ tone, text })}
              />
            )}
          </div>
        </aside>
      </div>

      {/* Re-export Modal: Update existing captioned version by default, Save as new optional & numbered */}
      {exportChoiceModalOpen && selectedClip && (() => {
        const target = resolveExistingCaptionedTarget() ?? selectedClip;
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Export captioned video"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          >
            <div className="w-full max-w-md rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-2xl space-y-4">
              <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">
                Re-export captioned video
              </h2>
              <p className="text-sm text-[var(--text-secondary)]">
                By default, this updates{' '}
                <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                  {target.fileName}
                </span>{' '}
                after export succeeds. You can also save as a new numbered version grouped with
                this clip.
              </p>
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setExportChoiceModalOpen(false)}
                  className="min-h-[40px] rounded-full border border-[var(--border-hairline)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void runExportVideo('new')}
                  className="min-h-[40px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  Save as new
                </button>
                <button
                  type="button"
                  autoFocus
                  onClick={() => void runExportVideo('replace')}
                  className="min-h-[40px] rounded-full bg-[var(--btn-primary-bg)] px-4 py-2 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                >
                  Update existing
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
}
