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
  CAPTION_FONTS,
  CaptionAlignment,
  CaptionAnimation,
  CaptionCue,
  CaptionEditorExportResult,
  CaptionEditorProgressEvent,
  CaptionFontFamily,
  CaptionPreset,
  CaptionStyle,
  TitleAnimation,
  TitleOverlay,
} from '../captions/types';
import { BrandingTab } from '../components/captions/BrandingTab';
import { JassubOverlay } from '../components/captions/JassubOverlay';
import { RangeSlider } from '../components/RangeSlider';
import Select from '../components/Select';
import { SavedClipRecord } from '../utils/storage';
import { formatShortTime } from '../utils/time';

interface CaptionsPageProps {
  clips: SavedClipRecord[];
  selectedClip: SavedClipRecord | null;
  defaultOutputDir: string;
  onSelectClip: (clip: SavedClipRecord | null) => void;
  onClipExported: (result: CaptionEditorExportResult, sourceName: string) => Promise<void>;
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

  // Load bundled OFL fonts via relative FontFace API and load user & brand presets
  useEffect(() => {
    void ensureBundledCaptionFontsLoaded();
    void loadUserCaptionPresets().then((loaded) => {
      setUserPresets(loaded);
    });
    void loadUserBrandPresets().then((loaded) => {
      setBrandPresets(loaded);
    });
  }, []);

  // Resolve active video source details
  const activeSource = useMemo(() => {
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
      if (selectedClip.filePath && window.clipperDesktop) {
        return {
          key: selectedClip.filePath,
          filePath: selectedClip.filePath,
          fileName: selectedClip.fileName,
          mediaUrl: window.clipperDesktop.files.getMediaUrl(selectedClip.filePath),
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
        };
      }
    }
    return null;
  }, [localFile, selectedClip]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  // Clear local override & sample mode whenever a Library clip is explicitly chosen
  useEffect(() => {
    if (selectedClip) {
      setIsSampleMode(false);
      setIsPlaying(false);
      setCurrentTime(0);
      setLocalFile(null);
      setCues([]);
      setTitles([]);
      setSelectedTitleId(null);
      if (selectedClip.width && selectedClip.height) {
        setVideoDims({ width: selectedClip.width, height: selectedClip.height });
      }
      if (selectedClip.durationSeconds > 0) {
        setDuration(selectedClip.durationSeconds);
      }
    }
  }, [selectedClip]);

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

  // Check for cached transcript when source or language changes
  useEffect(() => {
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
  }, [activeSource?.filePath, language]);

  // Subscribe to Electron progress events for transcribe & export
  useEffect(() => {
    const bridge = window.clipperDesktop?.captionEditor;
    if (!bridge) return;
    return bridge.onProgress((evt: CaptionEditorProgressEvent) => {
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
  }, []);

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
      }),
    [cues, titles, style, branding.watermark, videoDims.width, videoDims.height, duration],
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

  const handleExportVideo = async () => {
    if (isSampleMode || !activeSource?.filePath) {
      setBanner({
        tone: 'error',
        text: isSampleMode
          ? 'Video export is disabled in sample mode. Open a real video first.'
          : 'Video export requires a local file on disk inside the desktop app.',
      });
      return;
    }
    const hasActiveLogo = Boolean(branding.logo.enabled && branding.logo.logoPath);
    const hasActiveWatermark = Boolean(
      branding.watermark.enabled && branding.watermark.text.trim().length > 0,
    );
    const hasCaptionsOrTitles = cues.length > 0 || titles.some((t) => t.text.trim().length > 0);
    if (!hasCaptionsOrTitles && !hasActiveLogo && !hasActiveWatermark) {
      setBanner({
        tone: 'error',
        text: 'Add captions, a title, or branding (logo/watermark) before exporting.',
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

    const jobId = `cap_exp_${Date.now()}`;
    setBanner(null);
    setActiveJob({
      jobId,
      kind: 'export',
      progress: 2,
      stage: hasCaptionsOrTitles
        ? 'Preparing burned caption export…'
        : 'Preparing branded video export…',
    });

    try {
      const outputBaseName = `${stemFromName(activeSource.fileName)}_${
        hasCaptionsOrTitles ? 'captioned' : 'branded'
      }`;
      const res = await bridge.exportVideo({
        jobId,
        inputPath: activeSource.filePath,
        outputDir: defaultOutputDir,
        assContent,
        outputBaseName,
        logoOverlay: hasActiveLogo ? { ...branding.logo, logoDataUrl: undefined } : undefined,
      });
      if (res.cancelled) {
        setBanner({ tone: 'info', text: 'Export cancelled.' });
        return;
      }
      if (!res.ok) {
        setBanner({ tone: 'error', text: res.error || 'Caption export failed.' });
        return;
      }
      await onClipExported(res, activeSource.fileName);
      setBanner({
        tone: 'ok',
        text: `Saved ${res.fileName} and added it to Library${res.encoderUsed ? ` (${res.encoderUsed})` : ''}.`,
        revealPath: res.outputPath,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Caption export failed.',
      });
    } finally {
      setActiveJob((curr) => (curr?.jobId === jobId ? null : curr));
    }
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
        return;
      }

      const sx = snapPercent(rawX);
      const sy = snapPercent(rawY);
      setSnapGuideX(sx.snapped);
      setSnapGuideY(sy.snapped);
      setSnapCorner(null);

      if (dragState.target === 'caption') {
        setStyle((prev) => ({ ...prev, posX: sx.value, posY: sy.value }));
      } else {
        setTitles((prev) =>
          prev.map((t) =>
            t.id === dragState.target
              ? { ...t, style: { ...t.style, posX: sx.value, posY: sy.value } }
              : t,
          ),
        );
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
  };

  // Brand preset actions
  const applyBrandPreset = (preset: BrandPreset) => {
    setBranding({
      logo: { ...preset.branding.logo },
      watermark: { ...preset.branding.watermark },
    });
    setActiveBrandPresetId(preset.id);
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

      {/* Header & Top Action Bar */}
      <div className="flex flex-col gap-4 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[var(--text-muted)]">Offline subtitle studio</p>
          <h1 className="font-display mt-0.5 text-2xl font-bold text-[var(--text-primary)]">
            Captions
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Clip Picker */}
          {clips.length > 0 && (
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

          <Select
            value={language}
            onChange={(e) => setLanguage(e.target.value as 'auto' | 'en')}
            aria-label="Transcription language"
            className="min-h-[40px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
          >
            <option value="auto">Auto language</option>
            <option value="en">English</option>
          </Select>

          <button
            type="button"
            disabled={!activeSource || isSampleMode || Boolean(activeJob)}
            onClick={() => handleTranscribe(false)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-45"
          >
            <Subtitles className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
            <span>{fromCache ? 'Load cached' : 'Transcribe'}</span>
          </button>

          {fromCache && (
            <button
              type="button"
              disabled={Boolean(activeJob)}
              onClick={() => handleTranscribe(true)}
              title="Re-run whisper transcription"
              className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-45"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            onClick={handleImportSrt}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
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

          <button
            type="button"
            disabled={!activeSource || isSampleMode || Boolean(activeJob)}
            onClick={handleExportVideo}
            title={isSampleMode ? 'Video export is disabled in sample mode' : undefined}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
          >
            <Film className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
            <span>Export video</span>
          </button>
        </div>
      </div>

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
                Choose a clip to caption
              </h2>
              <p className="mt-1.5 max-w-md text-sm text-[var(--text-secondary)]">
                Open a video file from your computer, or click &ldquo;Add captions&rdquo; on any clip in Library.
              </p>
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
                  {activeCaptionBounds && (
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
                  {visibleTitlesForHandles.map((t, idx) => {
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
                  {isLogoHandleVisible && (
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
                  {isWatermarkHandleVisible && (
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

          <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-5">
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
                onChangeBranding={setBranding}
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
    </section>
  );
}
