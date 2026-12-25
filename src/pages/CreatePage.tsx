import { Check, Keyboard, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadUserBrandPresets } from '../captions/branding';
import { BUILT_IN_CAPTION_PRESETS, loadUserCaptionPresets } from '../captions/presets';
import type { BrandPreset, CaptionPreset } from '../captions/types';
import { EvaluatedJoinedClipItem } from '../components/create/JoinClipsComposer';
import { GeneratedCutPayload } from '../components/create/SmartGeneratorsPanel';
import { EvaluatedCutItem, StepCuts } from '../components/create/StepCuts';
import {
  ApplyScope,
  CompiledOutputItem,
  EvaluatedOutputItem,
  StepOutput,
} from '../components/create/StepOutput';
import { QuickAddedEntry, StepSource } from '../components/create/StepSource';
import {
  buildVideoFilterGraph,
  CropAlign,
  CutJobInput,
  CutLayout,
  CutModeSetting,
  CutPartSpec,
  FitModeSetting,
  formatFitLabel,
  ResolutionPreset,
  resolveCutMode,
  resolveFitMode,
  VideoProbeResult,
} from '../engine';
import { SourceVideo } from '../types/app';
import { resolveTargetDimensions } from '../utils/configLoader';
import {
  deduplicateOutputNames,
  detectRangeOverlaps,
  inspectJoinedSpecs,
  validateJoinedClip,
} from '../utils/cutGenerators';
import {
  autoParseCutsInput,
  CutPartDraft,
  EditableCut,
  JoinedClipDraft,
  nextLocalId,
  SrtCue,
  TargetCutParseItem,
  validateEditableCut,
} from '../utils/cutsParser';
import { formatSelectionModeBadge, getSelectionMode } from '../utils/selectionMode';
import { matchInputToSources, SourceMatchResult } from '../utils/sourceMatcher';
import { AppSettings, formatFilenameFromPattern, SavedClipRecord } from '../utils/storage';
import { formatTimecode, parseTimestamp } from '../utils/time';

interface CreatePageProps {
  sources: SourceVideo[];
  selectedSourceIds: string[];
  focusedSourceId: string | null;
  includeSubfolders: boolean;
  probingProgress: { done: number; total: number } | null;
  onToggleIncludeSubfolders: (val: boolean) => void;
  onAddFiles: () => Promise<void>;
  onAddFolder: () => Promise<void>;
  onRescanSavedVideos: () => Promise<void>;
  onDropFiles: (files: File[]) => Promise<void>;
  onToggleSelectSource: (id: string) => void;
  onSelectAllFiltered: (ids: string[]) => void;
  onClearSelection: () => void;
  onFocusSource: (id: string) => void;
  onRemoveSources: (ids: string[]) => void;
  onEnsureProxy?: (sourceId: string) => Promise<void> | void;
  onCancelProxy?: (sourceId: string) => Promise<void> | void;
  settings: AppSettings;
  outputDirName: string | null;
  existingOutputNames?: string[];
  onQueueJobs: (jobs: CutJobInput[]) => void;
  cuts: EditableCut[];
  onChangeCuts: (updater: (prev: EditableCut[]) => EditableCut[]) => void;
  joinedClips: JoinedClipDraft[];
  onChangeJoinedClips: (updater: (prev: JoinedClipDraft[]) => JoinedClipDraft[]) => void;
  outputCombineMode: 'separate' | 'merge';
  onChangeOutputCombineMode: (mode: 'separate' | 'merge') => void;
  mergedReelName: string;
  onChangeMergedReelName: (name: string) => void;
  finishedClip: SavedClipRecord | null;
  onDismissFinishedClip: () => void;
}

interface UndoSnapshot {
  label: string;
  cuts: EditableCut[];
  joinedClips: JoinedClipDraft[];
  outputCombineMode: 'separate' | 'merge';
  mergedReelName: string;
}

const MAX_UNDO_HISTORY = 30;

const EXAMPLE_BATCH_JSON = `[
  {
    "input": "demo.mp4",
    "start": "00:00:02.000",
    "end": "00:00:09.500",
    "output": "intro_hook",
    "frame_method": "auto"
  },
  {
    "input": "keynote_stage",
    "start": "00:00:05.000",
    "end": "00:00:18.000",
    "output": "keynote_reveal",
    "frame_method": "exact"
  },
  {
    "label": "podcast_opener",
    "start": "00:00:10",
    "end": "00:00:22"
  }
]`;

const EXAMPLE_JOIN_JSON = `{
  "label": "highlight",
  "merge": true,
  "parts": [
    { "source": "demo.mp4", "start": "00:00:02", "end": "00:00:10" },
    { "source": "keynote_stage.mp4", "start": "00:00:15", "end": "00:00:25" }
  ]
}`;

const EXAMPLE_LINES = `00:00:02 - 00:00:08 intro_hook
00:00:12.500 - 00:00:19.000 key_demo`;

const EXAMPLE_SRT = `1
00:00:01,500 --> 00:00:04,200
Welcome to the desktop batch walkthrough.

2
00:00:04,500 --> 00:00:08,800
Auto cut mode keeps Fast copy whenever frames match.

3
00:00:09,100 --> 00:00:13,000
Ambiguous matches pause cleanly for one-click selection.`;

type WizardStep = 1 | 2 | 3;

function buildSourceProbe(src: SourceVideo): VideoProbeResult {
  return {
    fileName: src.name,
    filePath: src.relativePath,
    sizeBytes: src.sizeBytes,
    mimeType: src.name.endsWith('.webm') ? 'video/webm' : 'video/mp4',
    duration: src.duration ?? 120,
    width: src.width ?? 1920,
    height: src.height ?? 1080,
    codedWidth: src.width ?? 1920,
    codedHeight: src.height ?? 1080,
    fps: src.fps ?? 30,
    isVfr: src.isVfr,
    isHdr: src.isHdr,
    hasAudio: src.hasAudio ?? true,
    codec: src.codec ?? 'h264',
    pixelFormat: src.pixelFormat ?? 'yuv420p',
    rotation: src.rotation ?? 0,
    audioCodec: src.audioCodec ?? 'aac',
    audioSampleRate: src.audioSampleRate ?? 48000,
    audioChannels: src.audioChannels ?? 2,
    browserPlayable: src.browserPlayable !== false,
    readable: src.status !== 'unreadable',
  };
}

/**
 * Matches a hint against the pool, and explicitly checks `allSources` when two or more
 * indexed videos share the same filename so ambiguous references ask the user instead of guessing.
 */
function resolveHintAcrossSources(
  hint: string | undefined,
  pool: SourceVideo[],
  allSources: SourceVideo[],
): SourceMatchResult {
  const cleanHint = (hint ?? '').trim();
  if (!cleanHint) {
    return { status: 'none', candidates: [], reason: 'No input filename specified.' };
  }

  const hasDirSep = cleanHint.includes('/') || cleanHint.includes('\\');
  const baseLower = (cleanHint.split(/[/\\]/).pop() || cleanHint).toLowerCase();
  if (!hasDirSep && allSources.length > 1) {
    const duplicateNamed = allSources.filter((s) => s.name.toLowerCase() === baseLower);
    if (duplicateNamed.length > 1) {
      return {
        status: 'ambiguous',
        candidates: duplicateNamed.slice(0, 8),
        reason: `${duplicateNamed.length} files share filename "${baseLower}". Choose which one this refers to.`,
      };
    }
  }

  const poolResult = matchInputToSources(cleanHint, pool);
  if (poolResult.status !== 'missing') return poolResult;
  if (pool.length !== allSources.length) {
    return matchInputToSources(cleanHint, allSources);
  }
  return poolResult;
}

function cloneCuts(list: EditableCut[]): EditableCut[] {
  return list.map((c) => ({
    ...c,
    segments: c.segments.map((s) => ({ ...s })),
    metadata: c.metadata ? { ...c.metadata } : undefined,
  }));
}

function cloneJoinedClips(list: JoinedClipDraft[]): JoinedClipDraft[] {
  return list.map((jc) => ({
    ...jc,
    parts: jc.parts.map((p) => ({ ...p })),
    metadata: jc.metadata ? { ...jc.metadata } : undefined,
  }));
}

export function CreatePage({
  sources,
  selectedSourceIds,
  focusedSourceId,
  includeSubfolders,
  probingProgress,
  onToggleIncludeSubfolders,
  onAddFiles,
  onAddFolder,
  onRescanSavedVideos,
  onDropFiles,
  onToggleSelectSource,
  onSelectAllFiltered,
  onClearSelection,
  onFocusSource,
  onRemoveSources,
  onEnsureProxy,
  onCancelProxy,
  settings,
  outputDirName,
  existingOutputNames = [],
  onQueueJobs,
  cuts,
  onChangeCuts,
  joinedClips,
  onChangeJoinedClips,
  outputCombineMode,
  onChangeOutputCombineMode,
  mergedReelName,
  onChangeMergedReelName,
  finishedClip,
  onDismissFinishedClip,
}: CreatePageProps) {
  const [activeStep, setActiveStep] = useState<WizardStep>(1);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playerDuration, setPlayerDuration] = useState(0);
  const [showShortcuts, setShowShortcuts] = useState(false);

  // Undo history stack for deletes and reorders
  const [undoStack, setUndoStack] = useState<UndoSnapshot[]>([]);

  // Step 1 quick-cut activity list
  const [quickEntries, setQuickEntries] = useState<QuickAddedEntry[]>([]);

  // Step 2 manual draft & smart paste state
  const [draftStart, setDraftStart] = useState<number>(0);
  const [draftEnd, setDraftEnd] = useState<number>(6);
  const [draftName, setDraftName] = useState<string>('');
  const [draftError, setDraftError] = useState<string | null>(null);

  const [pasteText, setPasteText] = useState('');
  const [selectedSrtIds, setSelectedSrtIds] = useState<string[]>([]);
  const [lastSrtAnchorIdx, setLastSrtAnchorIdx] = useState<number | null>(null);
  const [srtCutName, setSrtCutName] = useState('');

  const [selectedCutIds, setSelectedCutIds] = useState<string[]>([]);
  const [activeCutId, setActiveCutId] = useState<string | null>(null);

  // Step 3 Output settings (Resolution always starts at 'highest'; Fit defaults from Settings)
  const [applyScope, setApplyScope] = useState<ApplyScope>('all');
  const [batchLayout, setBatchLayout] = useState<CutLayout>(settings.defaultLayout);
  const [batchFitMode, setBatchFitMode] = useState<FitModeSetting>(settings.defaultFitMode);
  const [batchCropAlign, setBatchCropAlign] = useState<CropAlign>('center');
  const [batchLetterboxColor, setBatchLetterboxColor] = useState<string>('#000000');
  const [batchResolution, setBatchResolution] = useState<ResolutionPreset>('highest');
  const [batchCustomWidth, setBatchCustomWidth] = useState<number>(1080);
  const [batchCustomHeight, setBatchCustomHeight] = useState<number>(1920);
  const [batchMode, setBatchMode] = useState<CutModeSetting>(settings.defaultMode);
  const [addCaptions, setAddCaptions] = useState<boolean>(false);
  const [captionPresets, setCaptionPresets] = useState<CaptionPreset[]>(BUILT_IN_CAPTION_PRESETS);
  const [selectedCaptionPresetId, setSelectedCaptionPresetId] = useState<string>(
    BUILT_IN_CAPTION_PRESETS[0].id,
  );
  const [brandPresets, setBrandPresets] = useState<BrandPreset[]>([]);
  const [selectedBrandPresetId, setSelectedBrandPresetId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([loadUserCaptionPresets(), loadUserBrandPresets()])
      .then(([userCap, userBrand]) => {
        if (!active) return;
        setCaptionPresets([...BUILT_IN_CAPTION_PRESETS, ...userCap]);
        setBrandPresets(userBrand);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const sourceMap = useMemo(() => {
    const map = new Map<string, SourceVideo>();
    for (const s of sources) map.set(s.id, s);
    return map;
  }, [sources]);

  const selectedSources = useMemo(
    () =>
      selectedSourceIds
        .map((id) => sourceMap.get(id))
        .filter((s): s is SourceVideo => Boolean(s)),
    [selectedSourceIds, sourceMap],
  );

  const selectionMode = getSelectionMode(selectedSources.length, settings.bulkThreshold);
  const selectionBadge = formatSelectionModeBadge(
    selectedSources.length,
    settings.bulkThreshold,
  );

  const usedSourceIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of cuts) {
      if (c.sourceVideoId) set.add(c.sourceVideoId);
    }
    for (const jc of joinedClips) {
      for (const p of jc.parts) {
        if (p.sourceVideoId) set.add(p.sourceVideoId);
      }
    }
    return set;
  }, [cuts, joinedClips]);

  const focusedSource = useMemo(() => {
    if (focusedSourceId) {
      const inSelected = selectedSources.find((s) => s.id === focusedSourceId);
      if (inSelected) return inSelected;
      const inAll = sourceMap.get(focusedSourceId);
      if (inAll) return inAll;
    }
    if (selectedSources.length > 0) return selectedSources[0];
    return sources[0] ?? null;
  }, [focusedSourceId, selectedSources, sourceMap, sources]);

  const effectiveDuration = useMemo(() => {
    if (playerDuration > 0) return playerDuration;
    return focusedSource?.duration ?? 0;
  }, [playerDuration, focusedSource]);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    const dur = focusedSource?.duration ?? 0;
    setPlayerDuration(dur);
    setDraftStart(0);
    setDraftEnd(dur > 0 ? Math.min(10, Math.max(1, Number((dur / 3).toFixed(2)))) : 6);
    setDraftError(null);
  }, [focusedSource?.id, focusedSource?.duration]);

  const matchingSourcePool = useMemo(
    () => (selectedSources.length > 0 ? selectedSources : sources),
    [selectedSources, sources],
  );

  const pushUndoSnapshot = useCallback(
    (label: string) => {
      const snap: UndoSnapshot = {
        label,
        cuts: cloneCuts(cuts),
        joinedClips: cloneJoinedClips(joinedClips),
        outputCombineMode,
        mergedReelName,
      };
      setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), snap]);
    },
    [cuts, joinedClips, outputCombineMode, mergedReelName],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      onChangeCuts(() => last.cuts);
      onChangeJoinedClips(() => last.joinedClips);
      onChangeOutputCombineMode(last.outputCombineMode);
      onChangeMergedReelName(last.mergedReelName);
      setSelectedCutIds([]);
      return prev.slice(0, -1);
    });
  }, [
    onChangeCuts,
    onChangeJoinedClips,
    onChangeMergedReelName,
    onChangeOutputCombineMode,
  ]);

  // Auto-reconcile missing cuts if newly imported or selected sources match cleanly
  useEffect(() => {
    if (matchingSourcePool.length === 0 || cuts.length === 0) return;
    let anyChanged = false;
    const next = cuts.map((c) => {
      if (c.matchStatus === 'missing' && c.inputHint) {
        const res = resolveHintAcrossSources(c.inputHint, matchingSourcePool, sources);
        if (res.status === 'matched' && res.matchedSource) {
          anyChanged = true;
          return {
            ...c,
            sourceVideoId: res.matchedSource.id,
            matchStatus: 'matched' as const,
            matchReason: res.reason,
          };
        }
        if (res.status === 'ambiguous') {
          anyChanged = true;
          return {
            ...c,
            matchStatus: 'ambiguous' as const,
            matchReason: res.reason,
          };
        }
      }
      return c;
    });
    if (anyChanged) {
      onChangeCuts(() => next);
    }
  }, [matchingSourcePool, sources, cuts, onChangeCuts]);

  // Auto-reconcile missing parts inside JoinedClips
  useEffect(() => {
    if (matchingSourcePool.length === 0 || joinedClips.length === 0) return;
    let anyChanged = false;
    const next = joinedClips.map((jc) => {
      let partsChanged = false;
      const nextParts = jc.parts.map((p) => {
        if (p.matchStatus === 'missing' && p.sourceHint) {
          const res = resolveHintAcrossSources(p.sourceHint, matchingSourcePool, sources);
          if (res.status === 'matched' && res.matchedSource) {
            partsChanged = true;
            return {
              ...p,
              sourceVideoId: res.matchedSource.id,
              matchStatus: 'matched' as const,
              matchReason: res.reason,
            };
          }
          if (res.status === 'ambiguous') {
            partsChanged = true;
            return {
              ...p,
              matchStatus: 'ambiguous' as const,
              matchReason: res.reason,
            };
          }
        }
        return p;
      });
      if (!partsChanged) return jc;
      anyChanged = true;
      return { ...jc, parts: nextParts };
    });
    if (anyChanged) {
      onChangeJoinedClips(() => next);
    }
  }, [matchingSourcePool, sources, joinedClips, onChangeJoinedClips]);

  const parsedInput = useMemo(
    () =>
      autoParseCutsInput(pasteText, {
        mode: batchMode,
        layout: batchLayout,
        fitMode: batchFitMode,
        cropAlign: batchCropAlign,
        letterboxColor: batchLetterboxColor,
        resolutionPreset: batchResolution,
        customWidth: batchCustomWidth,
        customHeight: batchCustomHeight,
      }),
    [
      pasteText,
      batchMode,
      batchLayout,
      batchFitMode,
      batchCropAlign,
      batchLetterboxColor,
      batchResolution,
      batchCustomWidth,
      batchCustomHeight,
    ],
  );

  useEffect(() => {
    setSelectedSrtIds([]);
    setLastSrtAnchorIdx(null);
    setSrtCutName('');
  }, [pasteText]);

  const seekTo = useCallback(
    (seconds: number) => {
      const el = videoRef.current;
      const max = effectiveDuration > 0 ? effectiveDuration : Number.MAX_SAFE_INTEGER;
      const clamped = Math.max(0, Math.min(max, seconds));
      setCurrentTime(clamped);
      if (el) {
        try {
          el.currentTime = clamped;
        } catch {
          // ignore
        }
      }
    },
    [effectiveDuration],
  );

  const nudgePlayhead = useCallback(
    (delta: number) => {
      const base = videoRef.current ? videoRef.current.currentTime : currentTime;
      seekTo(base + delta);
    },
    [currentTime, seekTo],
  );

  const togglePlayPause = useCallback(() => {
    if (!focusedSource || focusedSource.status === 'unreadable') return;
    const el = videoRef.current;
    const hasPlayableUrl = Boolean(
      focusedSource.proxyUrl ||
        (focusedSource.objectUrl && focusedSource.browserPlayable !== false),
    );
    if (el && hasPlayableUrl) {
      if (el.paused) {
        el.play().catch(() => setIsPlaying(false));
      } else {
        el.pause();
      }
    }
  }, [focusedSource]);

  const handleSetStartHere = useCallback(() => {
    const t = Number((videoRef.current?.currentTime ?? currentTime).toFixed(3));
    setDraftStart(t);
    if (draftEnd <= t && effectiveDuration > t) {
      setDraftEnd(Number(Math.min(effectiveDuration, t + 5).toFixed(3)));
    }
    setDraftError(null);
  }, [currentTime, draftEnd, effectiveDuration]);

  const handleSetEndHere = useCallback(() => {
    const t = Number((videoRef.current?.currentTime ?? currentTime).toFixed(3));
    setDraftEnd(t);
    setDraftError(null);
  }, [currentTime]);

  const handleSetDraftRange = useCallback((start: number, end: number) => {
    setDraftStart(start);
    setDraftEnd(end);
    setDraftError(null);
  }, []);

  const createCutForSource = useCallback(
    (src: SourceVideo, start: number, end: number, name: string): EditableCut => {
      const index = cuts.length + 1;
      return {
        id: nextLocalId('cut'),
        name: name.trim() || `cut_${index}`,
        sourceVideoId: src.id,
        matchStatus: 'manual',
        segments: [
          {
            id: nextLocalId('seg'),
            startText: formatTimecode(start, true),
            endText: formatTimecode(end, true),
          },
        ],
        mode: batchMode,
        layout: batchLayout,
        fitMode: batchFitMode,
        cropAlign: batchCropAlign,
        letterboxColor: batchLetterboxColor,
        resolutionPreset: batchResolution,
        customWidth: batchCustomWidth,
        customHeight: batchCustomHeight,
      };
    },
    [
      cuts.length,
      batchMode,
      batchLayout,
      batchFitMode,
      batchCropAlign,
      batchLetterboxColor,
      batchResolution,
      batchCustomWidth,
      batchCustomHeight,
    ],
  );

  const handleAddManualCut = useCallback(() => {
    if (!focusedSource) {
      setDraftError('Select a source video first.');
      return;
    }
    if (focusedSource.status === 'unreadable') {
      setDraftError('This source file is unreadable.');
      return;
    }
    if (draftEnd <= draftStart) {
      setDraftError('End time must be after start time.');
      return;
    }
    if (effectiveDuration > 0 && draftEnd > effectiveDuration + 0.1) {
      setDraftError('End time is past the video duration.');
      return;
    }

    const newCut = createCutForSource(focusedSource, draftStart, draftEnd, draftName);
    onChangeCuts((prev) => [...prev, newCut]);
    setActiveCutId(newCut.id);
    setDraftName('');
    setDraftError(null);
  }, [
    focusedSource,
    draftEnd,
    draftStart,
    effectiveDuration,
    createCutForSource,
    draftName,
    onChangeCuts,
  ]);

  // Step 1 Quick Cut handlers
  const handleQuickAddToCuts = useCallback(
    (src: SourceVideo, start: number, end: number, name: string) => {
      const cut = createCutForSource(src, start, end, name);
      onChangeCuts((prev) => [...prev, cut]);
      setActiveCutId(cut.id);
      setQuickEntries((prev) => [
        {
          id: cut.id,
          clipName: cut.name,
          sourceName: src.name,
          startSeconds: start,
          endSeconds: end,
          destination: 'cuts',
        },
        ...prev,
      ]);
    },
    [createCutForSource, onChangeCuts],
  );

  const handleQuickCutNow = useCallback(
    (src: SourceVideo, start: number, end: number, name: string) => {
      const sw = src.width ?? 1920;
      const sh = src.height ?? 1080;
      const cleanClipName = name.trim() || `${src.name.replace(/\.[^.]+$/, '')}_quick`;
      const rawFormattedName = formatFilenameFromPattern(settings.filenamePattern, {
        sourceName: src.name,
        clipName: cleanClipName,
        index: 1,
        layout: 'original',
        mode: 'fast',
        startSeconds: start,
      });
      const [formattedName] = deduplicateOutputNames([rawFormattedName], existingOutputNames);

      const job: CutJobInput = {
        id: nextLocalId('job'),
        sourceId: src.id,
        sourcePath: src.relativePath,
        sourceFile: src.file,
        sourceProbe: buildSourceProbe(src),
        outputName: formattedName,
        outputPath: outputDirName ? `${outputDirName}/${formattedName}.mp4` : `${formattedName}.mp4`,
        segments: [{ start, end }],
        mode: 'fast',
        requestedMode: 'fast',
        layout: 'original',
        fitMode: 'none',
        cropAlign: 'center',
        letterboxColor: '#000000',
        resolution: {
          preset: 'highest',
          width: sw,
          height: sh,
          upscaled: false,
        },
        filterGraph: null,
        videoOptions: {
          crf: settings.crf,
          preset: settings.encoderPreset,
          fps: settings.fps,
        },
        audioOptions: {
          mode: settings.audioMode,
          bitrate: settings.audioBitrate,
        },
      };

      setQuickEntries((prev) => [
        {
          id: job.id,
          clipName: formattedName,
          sourceName: src.name,
          startSeconds: start,
          endSeconds: end,
          destination: 'queue',
        },
        ...prev,
      ]);

      onQueueJobs([job]);
    },
    [existingOutputNames, onQueueJobs, outputDirName, settings],
  );

  const resolveJoinedClipDraft = useCallback(
    (rawClip: JoinedClipDraft, fallbackSource: SourceVideo | null): JoinedClipDraft => {
      const pool = matchingSourcePool;
      return {
        ...rawClip,
        parts: rawClip.parts.map((part) => {
          if (part.sourceHint) {
            const res = resolveHintAcrossSources(part.sourceHint, pool, sources);
            if (res.status === 'matched' && res.matchedSource) {
              return {
                ...part,
                sourceVideoId: res.matchedSource.id,
                matchStatus: 'matched',
                matchReason: res.reason,
              };
            }
            return {
              ...part,
              sourceVideoId: '',
              matchStatus: res.status,
              matchReason: res.reason,
            };
          }
          const fid = fallbackSource?.id ?? '';
          return {
            ...part,
            sourceVideoId: fid,
            matchStatus: fid ? 'manual' : 'missing',
            matchReason: fid ? undefined : 'Choose a source file.',
          };
        }),
      };
    },
    [matchingSourcePool, sources],
  );

  const routePastedItemsForSource = useCallback(
    (src: SourceVideo, items: TargetCutParseItem[]) => {
      const newCuts: EditableCut[] = [];
      const newJoined: JoinedClipDraft[] = [];

      items
        .filter((it) => !it.error && it.segments.length > 0)
        .forEach((it, idx) => {
          if (it.isMergedParts && it.mergedParts && it.mergedParts.length > 0) {
            const hasForeignOrFull = it.mergedParts.some(
              (mp) =>
                mp.fullVideo ||
                (mp.sourceHint && mp.sourceHint.toLowerCase() !== src.name.toLowerCase()),
            );
            const resolvedParts: CutPartDraft[] = it.mergedParts.map((mp) => {
              if (mp.sourceHint) {
                const res = resolveHintAcrossSources(mp.sourceHint, matchingSourcePool, sources);
                if (res.status === 'matched' && res.matchedSource) {
                  return {
                    id: nextLocalId('part'),
                    sourceVideoId: res.matchedSource.id,
                    sourceHint: mp.sourceHint,
                    matchStatus: 'matched',
                    matchReason: res.reason,
                    startText: mp.startText,
                    endText: mp.endText,
                    fullVideo: mp.fullVideo,
                  };
                }
                return {
                  id: nextLocalId('part'),
                  sourceVideoId: '',
                  sourceHint: mp.sourceHint,
                  matchStatus: res.status,
                  matchReason: res.reason,
                  startText: mp.startText,
                  endText: mp.endText,
                  fullVideo: mp.fullVideo,
                };
              }
              return {
                id: nextLocalId('part'),
                sourceVideoId: src.id,
                matchStatus: 'manual',
                startText: mp.startText,
                endText: mp.endText,
                fullVideo: mp.fullVideo,
              };
            });

            if (
              hasForeignOrFull ||
              resolvedParts.some((rp) => rp.sourceVideoId !== src.id || rp.matchStatus === 'ambiguous')
            ) {
              newJoined.push({
                id: nextLocalId('join'),
                name: it.name || `highlight_${joinedClips.length + newJoined.length + 1}`,
                parts: resolvedParts,
                mode: batchMode,
                layout: batchLayout,
                fitMode: batchFitMode,
                cropAlign: batchCropAlign,
                letterboxColor: batchLetterboxColor,
                resolutionPreset: batchResolution,
                customWidth: batchCustomWidth,
                customHeight: batchCustomHeight,
              });
              return;
            }
          }

          newCuts.push({
            id: nextLocalId('cut'),
            name: it.name || `cut_${cuts.length + idx + 1}`,
            sourceVideoId: src.id,
            matchStatus: 'manual',
            segments: it.segments.map((seg) => ({
              id: nextLocalId('seg'),
              startText: seg.startText,
              endText: seg.endText,
            })),
            mode: batchMode,
            layout: batchLayout,
            fitMode: batchFitMode,
            cropAlign: batchCropAlign,
            letterboxColor: batchLetterboxColor,
            resolutionPreset: batchResolution,
            customWidth: batchCustomWidth,
            customHeight: batchCustomHeight,
          });
        });

      return { newCuts, newJoined };
    },
    [
      batchCropAlign,
      batchCustomHeight,
      batchCustomWidth,
      batchFitMode,
      batchLayout,
      batchLetterboxColor,
      batchMode,
      batchResolution,
      cuts.length,
      joinedClips.length,
      matchingSourcePool,
      sources,
    ],
  );

  const handleQuickAddPastedToCuts = useCallback(
    (src: SourceVideo, items: TargetCutParseItem[]) => {
      const { newCuts, newJoined } = routePastedItemsForSource(src, items);
      if (newCuts.length > 0) {
        onChangeCuts((prev) => [...prev, ...newCuts]);
        setActiveCutId(newCuts[0].id);
        setQuickEntries((prev) => [
          ...newCuts.map((c) => {
            const firstSeg = c.segments[0];
            return {
              id: c.id,
              clipName: c.name,
              sourceName: src.name,
              startSeconds: firstSeg ? (parseTimestamp(firstSeg.startText) ?? 0) : 0,
              endSeconds: firstSeg ? (parseTimestamp(firstSeg.endText) ?? 0) : 0,
              destination: 'cuts' as const,
            };
          }),
          ...prev,
        ]);
      }
      if (newJoined.length > 0) {
        onChangeJoinedClips((prev) => [...prev, ...newJoined]);
      }
    },
    [onChangeCuts, onChangeJoinedClips, routePastedItemsForSource],
  );

  const handleQuickCutNowPasted = useCallback(
    (src: SourceVideo, items: TargetCutParseItem[]) => {
      const valid = items.filter((it) => !it.error && it.segments.length > 0);
      if (valid.length === 0) return;
      const sw = src.width ?? 1920;
      const sh = src.height ?? 1080;

      const rawNames = valid.map((it, idx) => {
        const cleanClipName = it.name || `${src.name.replace(/\.[^.]+$/, '')}_quick_${idx + 1}`;
        const firstStart = parseTimestamp(it.segments[0]?.startText ?? '') ?? it.startSeconds;
        return formatFilenameFromPattern(settings.filenamePattern, {
          sourceName: src.name,
          clipName: cleanClipName,
          index: idx + 1,
          layout: 'original',
          mode: 'fast',
          startSeconds: firstStart,
        });
      });
      const uniqueNames = deduplicateOutputNames(rawNames, existingOutputNames);

      const jobs: CutJobInput[] = valid.map((it, idx) => {
        const parsedSegs = it.segments
          .map((s) => ({
            start: parseTimestamp(s.startText) ?? 0,
            end: parseTimestamp(s.endText) ?? 0,
          }))
          .filter((s) => s.end > s.start);
        const finalSegs =
          parsedSegs.length > 0 ? parsedSegs : [{ start: it.startSeconds, end: it.endSeconds }];

        const formattedName = uniqueNames[idx];
        return {
          id: nextLocalId('job'),
          sourceId: src.id,
          sourcePath: src.relativePath,
          sourceFile: src.file,
          sourceProbe: buildSourceProbe(src),
          outputName: formattedName,
          outputPath: outputDirName ? `${outputDirName}/${formattedName}.mp4` : `${formattedName}.mp4`,
          segments: finalSegs,
          mode: 'fast',
          requestedMode: 'fast',
          layout: 'original',
          fitMode: 'none',
          cropAlign: 'center',
          letterboxColor: '#000000',
          resolution: {
            preset: 'highest',
            width: sw,
            height: sh,
            upscaled: false,
          },
          filterGraph: null,
          videoOptions: {
            crf: settings.crf,
            preset: settings.encoderPreset,
            fps: settings.fps,
          },
          audioOptions: {
            mode: settings.audioMode,
            bitrate: settings.audioBitrate,
          },
        };
      });

      setQuickEntries((prev) => [
        ...jobs.map((job) => ({
          id: job.id,
          clipName: job.outputName,
          sourceName: src.name,
          startSeconds: job.segments[0]?.start ?? 0,
          endSeconds: job.segments[0]?.end ?? 0,
          destination: 'queue' as const,
        })),
        ...prev,
      ]);

      onQueueJobs(jobs);
    },
    [existingOutputNames, onQueueJobs, outputDirName, settings],
  );

  // Step 2 inline row Quick Add & Type/Paste batch add
  const handleStep2QuickAddRowCut = useCallback(
    (src: SourceVideo, start: number, end: number, name: string) => {
      const cut = createCutForSource(src, start, end, name);
      onChangeCuts((prev) => [...prev, cut]);
      setActiveCutId(cut.id);
    },
    [createCutForSource, onChangeCuts],
  );

  const handleAddPastedItemsToSource = useCallback(
    (src: SourceVideo, items: TargetCutParseItem[]) => {
      const { newCuts, newJoined } = routePastedItemsForSource(src, items);
      if (newCuts.length > 0) {
        onChangeCuts((prev) => [...prev, ...newCuts]);
        setActiveCutId(newCuts[0].id);
      }
      if (newJoined.length > 0) {
        onChangeJoinedClips((prev) => [...prev, ...newJoined]);
      }
    },
    [onChangeCuts, onChangeJoinedClips, routePastedItemsForSource],
  );

  // Smart generators callback (Remove section multi-range & Split)
  const handleAddGeneratedCuts = useCallback(
    (payloads: GeneratedCutPayload[]) => {
      if (payloads.length === 0) return;
      const generated: EditableCut[] = payloads.map((p) => ({
        id: nextLocalId('cut'),
        name: p.name,
        sourceVideoId: p.source.id,
        matchStatus: 'manual',
        segments: p.segments.map((seg) => ({
          id: nextLocalId('seg'),
          startText: formatTimecode(seg.start, true),
          endText: formatTimecode(seg.end, true),
        })),
        mode: batchMode,
        layout: batchLayout,
        fitMode: batchFitMode,
        cropAlign: batchCropAlign,
        letterboxColor: batchLetterboxColor,
        resolutionPreset: batchResolution,
        customWidth: batchCustomWidth,
        customHeight: batchCustomHeight,
      }));
      onChangeCuts((prev) => [...prev, ...generated]);
      setActiveCutId(generated[0].id);
    },
    [
      batchCropAlign,
      batchCustomHeight,
      batchCustomWidth,
      batchFitMode,
      batchLayout,
      batchLetterboxColor,
      batchMode,
      batchResolution,
      onChangeCuts,
    ],
  );

  // Keyboard shortcuts active during Step 2 (plus ? anywhere and Ctrl/Cmd+Z undo)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      const isEditingText =
        tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable;

      if (e.key === 'Escape') {
        if (isEditingText && target) {
          target.blur();
        } else if (showShortcuts) {
          setShowShortcuts(false);
        }
        return;
      }

      if (isEditingText) return;

      // Ctrl/Cmd + Z Undo
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        if (activeStep === 2 && undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();

      if (key === '?') {
        e.preventDefault();
        setShowShortcuts((prev) => !prev);
        return;
      }

      if (activeStep !== 2) return;

      if (e.code === 'Space' || key === 'k') {
        e.preventDefault();
        togglePlayPause();
      } else if (key === 'i' || e.key === '[') {
        e.preventDefault();
        handleSetStartHere();
      } else if (key === 'o' || e.key === ']') {
        e.preventDefault();
        handleSetEndHere();
      } else if (key === 'a' || e.key === 'Enter') {
        e.preventDefault();
        handleAddManualCut();
      } else if (key === 'ArrowLeft') {
        e.preventDefault();
        nudgePlayhead(e.shiftKey ? -0.1 : -1);
      } else if (key === 'ArrowRight') {
        e.preventDefault();
        nudgePlayhead(e.shiftKey ? 0.1 : 1);
      } else if (key === 'j') {
        e.preventDefault();
        nudgePlayhead(-1);
      } else if (key === 'l') {
        e.preventDefault();
        nudgePlayhead(1);
      } else if (key === ',') {
        e.preventDefault();
        nudgePlayhead(-0.1);
      } else if (key === '.') {
        e.preventDefault();
        nudgePlayhead(0.1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    activeStep,
    handleAddManualCut,
    handleSetEndHere,
    handleSetStartHere,
    handleUndo,
    nudgePlayhead,
    showShortcuts,
    togglePlayPause,
    undoStack.length,
  ]);

  const handleApplyParsedCuts = (mode: 'append' | 'replace') => {
    if (parsedInput.kind !== 'json' && parsedInput.kind !== 'lines') return;
    const pool = matchingSourcePool;

    const mappedCuts: EditableCut[] = parsedInput.cuts.map((c) => {
      if (c.inputHint) {
        const res = resolveHintAcrossSources(c.inputHint, pool, sources);
        if (res.status === 'matched' && res.matchedSource) {
          return {
            ...c,
            sourceVideoId: res.matchedSource.id,
            matchStatus: 'matched',
            matchReason: res.reason,
          };
        }
        return {
          ...c,
          sourceVideoId: '',
          matchStatus: res.status,
          matchReason: res.reason,
        };
      }

      const fallbackId = focusedSource?.id ?? '';
      return {
        ...c,
        sourceVideoId: fallbackId,
        matchStatus: fallbackId ? 'manual' : 'missing',
        matchReason: fallbackId ? undefined : 'Select a source file to assign.',
      };
    });

    const mappedJoins: JoinedClipDraft[] =
      parsedInput.kind === 'json' && parsedInput.joinedClips
        ? parsedInput.joinedClips.map((jc) => resolveJoinedClipDraft(jc, focusedSource))
        : [];

    if (mode === 'replace') {
      pushUndoSnapshot('Replace all cuts');
      onChangeCuts(() => mappedCuts);
      onChangeJoinedClips(() => mappedJoins);
    } else {
      if (mappedCuts.length > 0) {
        onChangeCuts((prev) => [...prev, ...mappedCuts]);
      }
      if (mappedJoins.length > 0) {
        onChangeJoinedClips((prev) => [...prev, ...mappedJoins]);
      }
    }

    if (mappedCuts.length > 0) {
      setActiveCutId(mappedCuts[0].id);
    }
  };

  // SRT selection
  const srtCues: SrtCue[] = parsedInput.kind === 'srt' ? parsedInput.cues : [];

  const handleToggleSrtCue = (cue: SrtCue, idx: number, shiftKey: boolean) => {
    if (shiftKey && lastSrtAnchorIdx !== null && srtCues.length > 0) {
      const min = Math.min(lastSrtAnchorIdx, idx);
      const max = Math.max(lastSrtAnchorIdx, idx);
      const rangeIds = srtCues.slice(min, max + 1).map((c) => c.id);
      setSelectedSrtIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
    } else {
      setSelectedSrtIds((prev) =>
        prev.includes(cue.id) ? prev.filter((id) => id !== cue.id) : [...prev, cue.id],
      );
      setLastSrtAnchorIdx(idx);
    }
  };

  const srtSelectionBounds = useMemo(() => {
    const selected = srtCues.filter((c) => selectedSrtIds.includes(c.id));
    if (selected.length === 0) return null;
    const start = Math.min(...selected.map((c) => c.start));
    const end = Math.max(...selected.map((c) => c.end));
    const suggestedName = selected[0].text
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, '')
      .trim()
      .split(/\s+/)
      .slice(0, 4)
      .join('_');
    return {
      count: selected.length,
      start,
      end,
      suggestedName: suggestedName || `srt_cut_${cuts.length + 1}`,
      srtExcerpt: selected.map((c) => c.text).join(' '),
    };
  }, [cuts.length, selectedSrtIds, srtCues]);

  const handleAddCutFromSrt = () => {
    if (!srtSelectionBounds) return;
    const targetVideoId = focusedSource?.id ?? '';
    const newCut: EditableCut = {
      id: nextLocalId('cut'),
      name: srtCutName.trim() || srtSelectionBounds.suggestedName,
      sourceVideoId: targetVideoId,
      matchStatus: targetVideoId ? 'manual' : 'missing',
      segments: [
        {
          id: nextLocalId('seg'),
          startText: formatTimecode(srtSelectionBounds.start, true),
          endText: formatTimecode(srtSelectionBounds.end, true),
        },
      ],
      mode: batchMode,
      layout: batchLayout,
      fitMode: batchFitMode,
      cropAlign: batchCropAlign,
      letterboxColor: batchLetterboxColor,
      resolutionPreset: batchResolution,
      customWidth: batchCustomWidth,
      customHeight: batchCustomHeight,
      metadata: { srt: srtSelectionBounds.srtExcerpt },
    };
    onChangeCuts((prev) => [...prev, newCut]);
    setActiveCutId(newCut.id);
    setSelectedSrtIds([]);
    setSrtCutName('');
  };

  // Cut Mutators (delete & reorder push to Undo stack)
  const updateCut = (cutId: string, patch: Partial<EditableCut>) => {
    onChangeCuts((prev) =>
      prev.map((c) => (c.id === cutId ? { ...c, ...patch, parseError: undefined } : c)),
    );
  };

  const moveCut = (cutId: string, direction: -1 | 1) => {
    const idx = cuts.findIndex((c) => c.id === cutId);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= cuts.length) return;
    pushUndoSnapshot('Reorder cut');
    onChangeCuts((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, moved);
      return copy;
    });
  };

  const updateSegment = (
    cutId: string,
    segId: string,
    field: 'startText' | 'endText',
    value: string,
  ) => {
    onChangeCuts((prev) =>
      prev.map((c) => {
        if (c.id !== cutId) return c;
        return {
          ...c,
          parseError: undefined,
          segments: c.segments.map((s) => (s.id === segId ? { ...s, [field]: value } : s)),
        };
      }),
    );
  };

  const addSegmentToCut = (cutId: string) => {
    const startVal = formatTimecode(currentTime, true);
    const endVal = formatTimecode(
      effectiveDuration > 0 ? Math.min(effectiveDuration, currentTime + 4) : currentTime + 4,
      true,
    );
    onChangeCuts((prev) =>
      prev.map((c) =>
        c.id === cutId
          ? {
              ...c,
              segments: [
                ...c.segments,
                { id: nextLocalId('seg'), startText: startVal, endText: endVal },
              ],
            }
          : c,
      ),
    );
  };

  const moveSegmentInCut = (cutId: string, segId: string, direction: -1 | 1) => {
    const cut = cuts.find((c) => c.id === cutId);
    if (!cut) return;
    const idx = cut.segments.findIndex((s) => s.id === segId);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= cut.segments.length) return;
    pushUndoSnapshot('Reorder segment');
    onChangeCuts((prev) =>
      prev.map((c) => {
        if (c.id !== cutId) return c;
        const segs = [...c.segments];
        const [moved] = segs.splice(idx, 1);
        segs.splice(targetIdx, 0, moved);
        return { ...c, segments: segs };
      }),
    );
  };

  const removeSegmentFromCut = (cutId: string, segId: string) => {
    const cut = cuts.find((c) => c.id === cutId);
    if (!cut || cut.segments.length <= 1) return;
    pushUndoSnapshot('Remove segment');
    onChangeCuts((prev) =>
      prev.map((c) =>
        c.id === cutId && c.segments.length > 1
          ? { ...c, segments: c.segments.filter((s) => s.id !== segId) }
          : c,
      ),
    );
  };

  const duplicateCut = (cut: EditableCut) => {
    const copy: EditableCut = {
      ...cut,
      id: nextLocalId('cut'),
      name: `${cut.name}_copy`,
      segments: cut.segments.map((s) => ({ ...s, id: nextLocalId('seg') })),
    };
    onChangeCuts((prev) => [...prev, copy]);
  };

  const removeCut = (cutId: string) => {
    const target = cuts.find((c) => c.id === cutId);
    if (target) {
      pushUndoSnapshot(`Delete "${target.name}"`);
    }
    onChangeCuts((prev) => prev.filter((c) => c.id !== cutId));
    setSelectedCutIds((prev) => prev.filter((id) => id !== cutId));
  };

  const handleDeleteSelectedCuts = () => {
    if (selectedCutIds.length === 0) return;
    pushUndoSnapshot(`Delete ${selectedCutIds.length} cuts`);
    const del = new Set(selectedCutIds);
    onChangeCuts((prev) => prev.filter((c) => !del.has(c.id)));
    setSelectedCutIds([]);
  };

  const handleClearAllCuts = () => {
    if (cuts.length === 0) return;
    pushUndoSnapshot('Clear all cuts');
    onChangeCuts(() => []);
    setSelectedCutIds([]);
  };

  const handleAssignSourceFromPanel = (
    sampleCutId: string,
    sourceId: string,
    applyAllSameHint: boolean,
  ) => {
    const targetCut = cuts.find((c) => c.id === sampleCutId);
    const hintKey = targetCut?.inputHint?.trim().toLowerCase();
    onChangeCuts((prev) =>
      prev.map((c) => {
        const matches =
          c.id === sampleCutId ||
          (applyAllSameHint &&
            hintKey &&
            c.inputHint?.trim().toLowerCase() === hintKey &&
            (c.matchStatus === 'ambiguous' || c.matchStatus === 'missing'));
        if (!matches) return c;
        return {
          ...c,
          sourceVideoId: sourceId,
          matchStatus: 'matched',
          matchReason: 'Confirmed manually',
        };
      }),
    );
  };

  // JoinedClips Mutators (delete & reorder push to Undo stack)
  const handleCreateJoinedClip = () => {
    const defaultSrc1 = selectedSources[0] ?? focusedSource;
    const defaultSrc2 = selectedSources[1] ?? defaultSrc1;
    const createPart = (src: SourceVideo | null, offset: number): CutPartDraft => ({
      id: nextLocalId('part'),
      sourceVideoId: src?.id ?? '',
      matchStatus: src ? 'manual' : 'missing',
      startText: formatTimecode(offset, true),
      endText: formatTimecode(
        src?.duration && src.duration > offset + 6 ? offset + 6 : Math.max(offset + 2, 8),
        true,
      ),
      fullVideo: false,
    });

    const newJoin: JoinedClipDraft = {
      id: nextLocalId('join'),
      name: `highlight_${joinedClips.length + 1}`,
      parts: [createPart(defaultSrc1, 0), createPart(defaultSrc2, defaultSrc2 === defaultSrc1 ? 10 : 0)],
      mode: batchMode,
      layout: batchLayout,
      fitMode: batchFitMode,
      cropAlign: batchCropAlign,
      letterboxColor: batchLetterboxColor,
      resolutionPreset: batchResolution,
      customWidth: batchCustomWidth,
      customHeight: batchCustomHeight,
    };
    onChangeJoinedClips((prev) => [...prev, newJoin]);
  };

  const handleUpdateJoinedClipName = (clipId: string, name: string) => {
    onChangeJoinedClips((prev) => prev.map((j) => (j.id === clipId ? { ...j, name } : j)));
  };

  const handleUpdateJoinedClipSettings = (clipId: string, patch: Partial<JoinedClipDraft>) => {
    onChangeJoinedClips((prev) => prev.map((j) => (j.id === clipId ? { ...j, ...patch } : j)));
  };

  const handleDuplicateJoinedClip = (clipId: string) => {
    const target = joinedClips.find((j) => j.id === clipId);
    if (!target) return;
    const copy: JoinedClipDraft = {
      ...target,
      id: nextLocalId('join'),
      name: `${target.name}_copy`,
      parts: target.parts.map((p) => ({ ...p, id: nextLocalId('part') })),
    };
    onChangeJoinedClips((prev) => [...prev, copy]);
  };

  const handleRemoveJoinedClip = (clipId: string) => {
    const target = joinedClips.find((j) => j.id === clipId);
    if (target) pushUndoSnapshot(`Delete joined clip "${target.name}"`);
    onChangeJoinedClips((prev) => prev.filter((j) => j.id !== clipId));
  };

  const handleAddJoinedPart = (clipId: string, fullVideo = false) => {
    const src = focusedSource ?? selectedSources[0] ?? null;
    const dur = src?.duration ?? 0;
    const newPart: CutPartDraft = {
      id: nextLocalId('part'),
      sourceVideoId: src?.id ?? '',
      matchStatus: src ? 'manual' : 'missing',
      startText: formatTimecode(fullVideo ? 0 : currentTime, true),
      endText: formatTimecode(
        fullVideo
          ? Math.max(1, dur)
          : dur > 0
            ? Math.min(dur, currentTime + 5)
            : currentTime + 5,
        true,
      ),
      fullVideo,
    };
    onChangeJoinedClips((prev) =>
      prev.map((j) => (j.id === clipId ? { ...j, parts: [...j.parts, newPart] } : j)),
    );
  };

  const handleUpdateJoinedPart = (
    clipId: string,
    partId: string,
    patch: Partial<JoinedClipDraft['parts'][number]>,
  ) => {
    onChangeJoinedClips((prev) =>
      prev.map((j) =>
        j.id === clipId
          ? {
              ...j,
              parts: j.parts.map((p) => (p.id === partId ? { ...p, ...patch } : p)),
            }
          : j,
      ),
    );
  };

  const handleMoveJoinedPart = (clipId: string, partId: string, direction: -1 | 1) => {
    const clip = joinedClips.find((j) => j.id === clipId);
    if (!clip) return;
    const idx = clip.parts.findIndex((p) => p.id === partId);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= clip.parts.length) return;
    pushUndoSnapshot('Reorder joined part');
    onChangeJoinedClips((prev) =>
      prev.map((j) => {
        if (j.id !== clipId) return j;
        const parts = [...j.parts];
        const [moved] = parts.splice(idx, 1);
        parts.splice(targetIdx, 0, moved);
        return { ...j, parts };
      }),
    );
  };

  const handleDuplicateJoinedPart = (clipId: string, partId: string) => {
    onChangeJoinedClips((prev) =>
      prev.map((j) => {
        if (j.id !== clipId) return j;
        const idx = j.parts.findIndex((p) => p.id === partId);
        if (idx === -1) return j;
        const copy: CutPartDraft = { ...j.parts[idx], id: nextLocalId('part') };
        const nextParts = [...j.parts];
        nextParts.splice(idx + 1, 0, copy);
        return { ...j, parts: nextParts };
      }),
    );
  };

  const handleRemoveJoinedPart = (clipId: string, partId: string) => {
    const clip = joinedClips.find((j) => j.id === clipId);
    if (!clip || clip.parts.length <= 1) return;
    pushUndoSnapshot('Delete joined part');
    onChangeJoinedClips((prev) =>
      prev.map((j) =>
        j.id === clipId && j.parts.length > 1
          ? { ...j, parts: j.parts.filter((p) => p.id !== partId) }
          : j,
      ),
    );
  };

  const handleAssignSourceToJoinedPart = (
    joinedClipId: string,
    partId: string,
    sourceId: string,
    applyAllSameHint: boolean,
  ) => {
    const sampleClip = joinedClips.find((j) => j.id === joinedClipId);
    const samplePart = sampleClip?.parts.find((p) => p.id === partId);
    const hintKey = samplePart?.sourceHint?.trim().toLowerCase();

    onChangeJoinedClips((prev) =>
      prev.map((j) => ({
        ...j,
        parts: j.parts.map((p) => {
          const matches =
            (j.id === joinedClipId && p.id === partId) ||
            (applyAllSameHint &&
              hintKey &&
              p.sourceHint?.trim().toLowerCase() === hintKey &&
              (p.matchStatus === 'ambiguous' || p.matchStatus === 'missing'));
          if (!matches) return p;
          return {
            ...p,
            sourceVideoId: sourceId,
            matchStatus: 'matched',
            matchReason: 'Confirmed manually',
          };
        }),
      })),
    );
  };

  const handleClickCutRow = (cut: EditableCut) => {
    setActiveCutId(cut.id);
    if (cut.sourceVideoId) {
      onFocusSource(cut.sourceVideoId);
    }
    const firstSeg = cut.segments[0];
    if (firstSeg) {
      const s = parseTimestamp(firstSeg.startText);
      const e = parseTimestamp(firstSeg.endText);
      if (s !== null) {
        setDraftStart(s);
        seekTo(s);
      }
      if (e !== null && (s === null || e > s)) {
        setDraftEnd(e);
      }
    }
  };

  const toggleCutSelection = (id: string) => {
    setSelectedCutIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  // Output step mutators respecting ApplyScope ('all' | 'selected')
  const applyPatchToBatchTargets = (patch: Partial<EditableCut>) => {
    const useSelected = applyScope === 'selected' && selectedCutIds.length > 0 && outputCombineMode === 'separate';
    const targetSet = new Set(selectedCutIds);
    if (cuts.length > 0) {
      onChangeCuts((prev) =>
        prev.map((c) => (!useSelected || targetSet.has(c.id) ? { ...c, ...patch } : c)),
      );
    }
    if (!useSelected && joinedClips.length > 0) {
      onChangeJoinedClips((prev) => prev.map((jc) => ({ ...jc, ...patch })));
    }
  };

  const handleApplyLayout = (layout: CutLayout) => {
    setBatchLayout(layout);
    applyPatchToBatchTargets({ layout });
  };

  const handleApplyFitMode = (fitMode: FitModeSetting) => {
    setBatchFitMode(fitMode);
    applyPatchToBatchTargets({ fitMode });
  };

  const handleApplyCropAlign = (cropAlign: CropAlign) => {
    setBatchCropAlign(cropAlign);
    applyPatchToBatchTargets({ cropAlign });
  };

  const handleApplyLetterboxColor = (letterboxColor: string) => {
    setBatchLetterboxColor(letterboxColor);
    applyPatchToBatchTargets({ letterboxColor });
  };

  const handleApplyResolution = (
    resolutionPreset: ResolutionPreset,
    customW?: number,
    customH?: number,
  ) => {
    setBatchResolution(resolutionPreset);
    if (customW !== undefined) setBatchCustomWidth(customW);
    if (customH !== undefined) setBatchCustomHeight(customH);
    applyPatchToBatchTargets({
      resolutionPreset,
      customWidth: customW ?? batchCustomWidth,
      customHeight: customH ?? batchCustomHeight,
    });
  };

  const handleApplyCutMode = (mode: CutModeSetting) => {
    setBatchMode(mode);
    applyPatchToBatchTargets({ mode });
  };

  const handleQuickFixMixedDims = () => {
    setBatchLayout('16:9');
    setBatchResolution('1080p');
    applyPatchToBatchTargets({ layout: '16:9', resolutionPreset: '1080p' });
  };

  const handleUpdateMergedReelOverride = (patch: {
    layout?: CutLayout;
    fitMode?: FitModeSetting;
    cropAlign?: CropAlign;
    letterboxColor?: string;
    resolutionPreset?: ResolutionPreset;
    customWidth?: number;
    customHeight?: number;
    mode?: CutModeSetting;
  }) => {
    if (patch.layout !== undefined) setBatchLayout(patch.layout);
    if (patch.fitMode !== undefined) setBatchFitMode(patch.fitMode);
    if (patch.cropAlign !== undefined) setBatchCropAlign(patch.cropAlign);
    if (patch.letterboxColor !== undefined) setBatchLetterboxColor(patch.letterboxColor);
    if (patch.resolutionPreset !== undefined) setBatchResolution(patch.resolutionPreset);
    if (patch.customWidth !== undefined) setBatchCustomWidth(patch.customWidth);
    if (patch.customHeight !== undefined) setBatchCustomHeight(patch.customHeight);
    if (patch.mode !== undefined) setBatchMode(patch.mode);
  };

  // Non-blocking overlap warnings across cuts & joinedClips
  const overlapReport = useMemo(
    () => detectRangeOverlaps(cuts, joinedClips, sourceMap),
    [cuts, joinedClips, sourceMap],
  );

  // Evaluate regular cut rows (shared across Step 2 & Step 3)
  const evaluatedCutItems: EvaluatedCutItem[] = useMemo(() => {
    return cuts.map((cut) => {
      const source = cut.sourceVideoId ? (sourceMap.get(cut.sourceVideoId) ?? null) : null;
      const validation = validateEditableCut(cut, source);
      return { cut, source, validation };
    });
  }, [cuts, sourceMap]);

  const evaluatedOutputs: EvaluatedOutputItem[] = useMemo(() => {
    return evaluatedCutItems.map(({ cut, source, validation }) => {
      const srcW = source?.width ?? 1920;
      const srcH = source?.height ?? 1080;
      const resPreset = cut.resolutionPreset ?? 'highest';
      const dims = resolveTargetDimensions(
        cut.layout,
        cut.fitMode,
        srcW,
        srcH,
        resPreset,
        cut.customWidth ?? batchCustomWidth,
        cut.customHeight ?? batchCustomHeight,
      );
      const fitDecision = resolveFitMode(
        cut.fitMode,
        srcW,
        srcH,
        dims.width,
        dims.height,
        cut.layout,
      );
      const modeDecision = resolveCutMode(
        cut.mode,
        cut.layout,
        settings.fps,
        cut.fitMode,
        resPreset,
      );

      return {
        cut,
        source,
        validation,
        fitResolved: fitDecision.mode,
        modeResolved: modeDecision.mode,
        dims,
      };
    });
  }, [evaluatedCutItems, settings.fps, batchCustomWidth, batchCustomHeight]);

  // Evaluate all JoinedClips
  const evaluatedJoinedClips: EvaluatedJoinedClipItem[] = useMemo(() => {
    return joinedClips.map((clip) => ({
      clip,
      validation: validateJoinedClip(clip, sourceMap),
      overlapWarnings: overlapReport.joinedClipWarnings.get(clip.id) ?? [],
      partOverlapWarnings: overlapReport.partWarnings,
    }));
  }, [joinedClips, sourceMap, overlapReport]);

  // Compile unified final outputs (Separate/Merge reel + Joined clips) with deep spec check + auto-numbering
  const compiledOutputs: CompiledOutputItem[] = useMemo(() => {
    const rawItems: Array<Omit<CompiledOutputItem, 'resolvedOutputName' | 'autoRenamedFrom'> & { desiredName: string }> = [];

    if (outputCombineMode === 'separate') {
      evaluatedOutputs.forEach((item, idx) => {
        const src = item.source;
        const firstStart = item.validation.parsedSegments[0]?.start ?? 0;
        const formatted = formatFilenameFromPattern(settings.filenamePattern, {
          sourceName: src?.name ?? 'video',
          clipName: item.cut.name,
          index: idx + 1,
          layout: item.cut.layout,
          mode: item.modeResolved,
          startSeconds: firstStart,
        });
        rawItems.push({
          id: item.cut.id,
          kind: 'cut',
          name: item.cut.name,
          desiredName: formatted,
          source: src,
          sourceSummary: src ? src.relativePath : 'Unassigned source',
          partsCount: item.cut.segments.length,
          totalDuration: item.validation.totalDuration,
          valid: item.validation.valid,
          errors: item.validation.errors,
          layout: item.cut.layout,
          fitMode: item.cut.fitMode,
          cropAlign: item.cut.cropAlign ?? batchCropAlign,
          letterboxColor: item.cut.letterboxColor ?? batchLetterboxColor,
          resolutionPreset: item.cut.resolutionPreset ?? 'highest',
          customWidth: item.cut.customWidth ?? batchCustomWidth,
          customHeight: item.cut.customHeight ?? batchCustomHeight,
          mode: item.cut.mode,
          fitResolved: item.fitResolved,
          modeResolved: item.modeResolved,
          dims: item.dims,
          overlapWarnings: overlapReport.cutWarnings.get(item.cut.id),
        });
      });
    } else if (evaluatedOutputs.length > 0) {
      // Global 'Merge into one' mode combines all staged cuts in sequence
      const distinctSources: SourceVideo[] = [];
      const seenSrc = new Set<string>();
      const collectedErrors: string[] = [];
      let totalDuration = 0;
      let partsCount = 0;

      for (const item of evaluatedOutputs) {
        if (!item.validation.valid) {
          collectedErrors.push(`${item.cut.name}: ${item.validation.errors[0]}`);
        }
        totalDuration += item.validation.totalDuration;
        partsCount += item.validation.parsedSegments.length;
        if (item.source && !seenSrc.has(item.source.id)) {
          seenSrc.add(item.source.id);
          distinctSources.push(item.source);
        }
      }

      const specInspection = inspectJoinedSpecs(distinctSources);
      const firstSrc = distinctSources[0] ?? focusedSource;
      const srcW = firstSrc?.width ?? 1920;
      const srcH = firstSrc?.height ?? 1080;
      const dims = resolveTargetDimensions(
        batchLayout,
        batchFitMode,
        srcW,
        srcH,
        batchResolution,
        batchCustomWidth,
        batchCustomHeight,
      );
      const fitDecision = resolveFitMode(
        batchFitMode,
        srcW,
        srcH,
        dims.width,
        dims.height,
        batchLayout,
      );
      const baseModeDecision = resolveCutMode(
        batchMode,
        batchLayout,
        settings.fps,
        batchFitMode,
        batchResolution,
      );
      const forcedExactReason = specInspection.anyMismatch
        ? `Mixed stream specs: ${specInspection.reasons.join('; ')}`
        : undefined;
      const modeResolved = specInspection.anyMismatch ? 'exact' : baseModeDecision.mode;
      const requiresExplicitRatioAndRes =
        specInspection.dimensionOrFpsMismatch &&
        (batchLayout === 'original' || batchResolution === 'highest');

      const reelBaseName = mergedReelName.trim() || 'merged_highlight';
      const formatted = formatFilenameFromPattern(settings.filenamePattern, {
        sourceName: firstSrc?.name ?? 'merged',
        clipName: reelBaseName,
        index: 1,
        layout: batchLayout,
        mode: modeResolved,
        startSeconds: 0,
      });

      rawItems.push({
        id: 'merged_reel',
        kind: 'merged-reel',
        name: reelBaseName,
        desiredName: formatted,
        source: firstSrc ?? null,
        sourceSummary:
          distinctSources.length === 1
            ? `${distinctSources[0].relativePath} (${partsCount} merged segments)`
            : `${partsCount} segments across ${distinctSources.length} files`,
        partsCount,
        totalDuration,
        valid: collectedErrors.length === 0 && partsCount > 0,
        errors: collectedErrors,
        layout: batchLayout,
        fitMode: batchFitMode,
        cropAlign: batchCropAlign,
        letterboxColor: batchLetterboxColor,
        resolutionPreset: batchResolution,
        customWidth: batchCustomWidth,
        customHeight: batchCustomHeight,
        mode: batchMode,
        fitResolved: fitDecision.mode,
        modeResolved,
        dims,
        specInspection,
        forcedExactReason,
        requiresExplicitRatioAndRes,
      });
    }

    // Joined Clips Composer outputs
    evaluatedJoinedClips.forEach(({ clip, validation, overlapWarnings }, idx) => {
      const firstSrc = validation.resolvedSources[0] ?? focusedSource;
      const srcW = firstSrc?.width ?? 1920;
      const srcH = firstSrc?.height ?? 1080;
      const resPreset = clip.resolutionPreset ?? 'highest';
      const dims = resolveTargetDimensions(
        clip.layout,
        clip.fitMode,
        srcW,
        srcH,
        resPreset,
        clip.customWidth ?? batchCustomWidth,
        clip.customHeight ?? batchCustomHeight,
      );
      const fitDecision = resolveFitMode(
        clip.fitMode,
        srcW,
        srcH,
        dims.width,
        dims.height,
        clip.layout,
      );
      const baseModeDecision = resolveCutMode(
        clip.mode,
        clip.layout,
        settings.fps,
        clip.fitMode,
        resPreset,
      );
      const specInspection = validation.specInspection;
      const forcedExactReason = specInspection.anyMismatch
        ? `Mixed stream specs: ${specInspection.reasons.join('; ')}`
        : undefined;
      const modeResolved = specInspection.anyMismatch ? 'exact' : baseModeDecision.mode;
      const requiresExplicitRatioAndRes =
        specInspection.dimensionOrFpsMismatch &&
        (clip.layout === 'original' || resPreset === 'highest');

      const formatted = formatFilenameFromPattern(settings.filenamePattern, {
        sourceName: firstSrc?.name ?? 'joined',
        clipName: clip.name || `highlight_${idx + 1}`,
        index: rawItems.length + 1,
        layout: clip.layout,
        mode: modeResolved,
        startSeconds: validation.evaluatedParts[0]?.start ?? 0,
      });

      const uniqueSrcNames = Array.from(
        new Set(validation.resolvedSources.map((s) => s.name)),
      );

      rawItems.push({
        id: clip.id,
        kind: 'joined',
        name: clip.name,
        desiredName: formatted,
        source: firstSrc ?? null,
        sourceSummary:
          uniqueSrcNames.length > 0
            ? `${clip.parts.length} parts from ${uniqueSrcNames.join(', ')}`
            : `${clip.parts.length} parts`,
        partsCount: clip.parts.length,
        totalDuration: validation.totalDuration,
        valid: validation.valid,
        errors: validation.errors,
        layout: clip.layout,
        fitMode: clip.fitMode,
        cropAlign: clip.cropAlign ?? batchCropAlign,
        letterboxColor: clip.letterboxColor ?? batchLetterboxColor,
        resolutionPreset: resPreset,
        customWidth: clip.customWidth ?? batchCustomWidth,
        customHeight: clip.customHeight ?? batchCustomHeight,
        mode: clip.mode,
        fitResolved: fitDecision.mode,
        modeResolved,
        dims,
        specInspection,
        forcedExactReason,
        requiresExplicitRatioAndRes,
        overlapWarnings,
      });
    });

    const uniqueNames = deduplicateOutputNames(
      rawItems.map((r) => r.desiredName),
      existingOutputNames,
    );

    return rawItems.map((r, i) => {
      const resolvedOutputName = uniqueNames[i];
      const { desiredName, ...rest } = r;
      const autoRenamedFrom =
        resolvedOutputName.toLowerCase() !== desiredName.toLowerCase()
          ? desiredName
          : undefined;
      return {
        ...rest,
        resolvedOutputName,
        autoRenamedFrom,
      };
    });
  }, [
    outputCombineMode,
    evaluatedOutputs,
    evaluatedJoinedClips,
    settings.filenamePattern,
    settings.fps,
    batchCropAlign,
    batchLetterboxColor,
    batchCustomWidth,
    batchCustomHeight,
    batchLayout,
    batchFitMode,
    batchResolution,
    batchMode,
    mergedReelName,
    focusedSource,
    existingOutputNames,
    overlapReport.cutWarnings,
  ]);

  const blockedRows = useMemo(
    () => evaluatedOutputs.filter((e) => !e.validation.valid),
    [evaluatedOutputs],
  );
  const blockedJoins = useMemo(
    () => evaluatedJoinedClips.filter((j) => !j.validation.valid),
    [evaluatedJoinedClips],
  );
  const blockedTotalCount = blockedRows.length + blockedJoins.length;

  const blockedSummary = useMemo(() => {
    const dimFpsBlocked = compiledOutputs.filter((o) => o.requiresExplicitRatioAndRes);
    if (blockedTotalCount === 0 && dimFpsBlocked.length === 0) return null;

    if (blockedTotalCount === 0 && dimFpsBlocked.length > 0) {
      return `Mixed frame sizes or FPS: pick an explicit Aspect Ratio (not Original) and fixed Resolution`;
    }

    let missingSrc = 0;
    let unreadableSrc = 0;
    let badRange = 0;
    let pastDuration = 0;
    let other = 0;

    const allErrs = [
      ...blockedRows.map((r) => r.validation.errors.join(' ')),
      ...blockedJoins.map((j) => j.validation.errors.join(' ')),
    ];

    for (const joined of allErrs) {
      if (
        joined.includes('Multiple files') ||
        joined.includes('Ambiguous') ||
        joined.includes('Missing') ||
        joined.includes('No source') ||
        joined.includes('Choose a source')
      ) {
        missingSrc++;
      } else if (joined.includes('unreadable')) {
        unreadableSrc++;
      } else if (joined.includes('past video duration')) {
        pastDuration++;
      } else if (joined.includes('End time is before start')) {
        badRange++;
      } else {
        other++;
      }
    }

    const parts: string[] = [];
    if (missingSrc > 0) parts.push(`${missingSrc} missing/ambiguous source`);
    if (unreadableSrc > 0) parts.push(`${unreadableSrc} unreadable source`);
    if (pastDuration > 0) parts.push(`${pastDuration} past video length`);
    if (badRange > 0) parts.push(`${badRange} invalid start/end`);
    if (dimFpsBlocked.length > 0) parts.push('set ratio & resolution for mixed specs');
    if (other > 0) parts.push(`${other} formatting`);

    return `${blockedTotalCount + dimFpsBlocked.length} ${
      blockedTotalCount + dimFpsBlocked.length === 1 ? 'item' : 'items'
    } blocked: ${parts.join(', ')}`;
  }, [blockedJoins, blockedRows, blockedTotalCount, compiledOutputs]);

  const canQueueAll =
    compiledOutputs.length > 0 &&
    compiledOutputs.every((o) => o.valid && !o.requiresExplicitRatioAndRes);

  // Dynamic Summary & Step 3 Header Status
  const defaultPreviewDims = useMemo(
    () =>
      resolveTargetDimensions(
        batchLayout,
        batchFitMode,
        focusedSource?.width ?? 1920,
        focusedSource?.height ?? 1080,
        batchResolution,
        batchCustomWidth,
        batchCustomHeight,
      ),
    [
      batchLayout,
      batchFitMode,
      focusedSource?.width,
      focusedSource?.height,
      batchResolution,
      batchCustomWidth,
      batchCustomHeight,
    ],
  );

  const defaultFitResolved = useMemo(
    () =>
      resolveFitMode(
        batchFitMode,
        focusedSource?.width ?? 1920,
        focusedSource?.height ?? 1080,
        defaultPreviewDims.width,
        defaultPreviewDims.height,
        batchLayout,
      ),
    [batchFitMode, focusedSource?.width, focusedSource?.height, defaultPreviewDims, batchLayout],
  );

  const batchSummaryLine = useMemo(() => {
    if (compiledOutputs.length === 0) {
      const ratioStr = batchLayout === 'original' ? 'Original' : batchLayout;
      return `0 outputs · ${ratioStr}, ${formatFitLabel(batchFitMode, defaultFitResolved.mode)}, ${defaultPreviewDims.width}×${defaultPreviewDims.height}, ${batchMode}`;
    }
    const ratios = Array.from(
      new Set(compiledOutputs.map((e) => (e.layout === 'original' ? 'Original' : e.layout))),
    );
    const fits = Array.from(new Set(compiledOutputs.map((e) => e.fitResolved)));
    const dimsSet = Array.from(
      new Set(compiledOutputs.map((e) => `${e.dims.width}×${e.dims.height}`)),
    );
    const modes = Array.from(
      new Set(compiledOutputs.map((e) => (e.modeResolved === 'fast' ? 'Fast' : 'Exact'))),
    );

    const ratioText = ratios.length === 1 ? ratios[0] : `${ratios.length} ratios`;
    const fitText = fits.length === 1 ? fits[0] : 'mixed fit';
    const dimText = dimsSet.length === 1 ? dimsSet[0] : 'mixed res';
    const modeText = modes.length === 1 ? modes[0] : 'mixed Fast/Exact';

    return `${compiledOutputs.length} ${
      compiledOutputs.length === 1 ? 'output' : 'outputs'
    }, ${ratioText}, ${fitText}, ${dimText}, ${modeText}`;
  }, [compiledOutputs, batchLayout, batchFitMode, batchMode, defaultFitResolved.mode, defaultPreviewDims]);

  // Step live status subtitles
  const step1Status =
    selectedSources.length === 0
      ? 'No videos selected'
      : `${selectedSources.length.toLocaleString()} ${selectedSources.length === 1 ? 'video' : 'videos'} selected`;

  const step2Status =
    cuts.length === 0 && joinedClips.length === 0
      ? 'No cuts staged'
      : blockedTotalCount > 0
        ? `${cuts.length} cuts${joinedClips.length > 0 ? `, ${joinedClips.length} joins` : ''} · ${blockedTotalCount} blocked`
        : outputCombineMode === 'merge'
          ? `Merge (${cuts.length} cuts)${joinedClips.length > 0 ? ` + ${joinedClips.length} joins` : ''}`
          : `${cuts.length} ${cuts.length === 1 ? 'cut' : 'cuts'}${
              joinedClips.length > 0 ? ` + ${joinedClips.length} joined` : ''
            }`;

  const step3Status = `${
    batchLayout === 'original' ? 'Original' : batchLayout
  }, ${defaultFitResolved.mode}, ${defaultPreviewDims.width}×${defaultPreviewDims.height}`;

  const previewContext = useMemo(() => {
    const found = evaluatedOutputs.find((e) => e.cut.id === activeCutId) ?? null;
    if (found) {
      const seg = found.validation.parsedSegments[0];
      return {
        source: found.source ?? focusedSource,
        ratio: found.cut.layout,
        fitMode: found.cut.fitMode,
        cropAlign: found.cut.cropAlign ?? batchCropAlign,
        letterboxColor: found.cut.letterboxColor ?? batchLetterboxColor,
        resolutionPreset: found.cut.resolutionPreset ?? batchResolution,
        customWidth: found.cut.customWidth ?? batchCustomWidth,
        customHeight: found.cut.customHeight ?? batchCustomHeight,
        cutMode: found.cut.mode,
        start: seg ? seg.start : draftStart,
        end: seg ? seg.end : draftEnd,
      };
    }
    return {
      source: focusedSource,
      ratio: batchLayout,
      fitMode: batchFitMode,
      cropAlign: batchCropAlign,
      letterboxColor: batchLetterboxColor,
      resolutionPreset: batchResolution,
      customWidth: batchCustomWidth,
      customHeight: batchCustomHeight,
      cutMode: batchMode,
      start: draftStart,
      end: draftEnd,
    };
  }, [
    evaluatedOutputs,
    activeCutId,
    focusedSource,
    batchLayout,
    batchFitMode,
    batchCropAlign,
    batchLetterboxColor,
    batchResolution,
    batchCustomWidth,
    batchCustomHeight,
    batchMode,
    draftStart,
    draftEnd,
  ]);

  const handleAddToQueue = () => {
    if (!canQueueAll) return;

    const jobs: CutJobInput[] = [];

    for (const item of compiledOutputs) {
      const filterGraph = buildVideoFilterGraph({
        sourceW: item.source?.width ?? 1920,
        sourceH: item.source?.height ?? 1080,
        targetW: item.dims.width,
        targetH: item.dims.height,
        fitMode: item.fitResolved,
        cropAlign: item.cropAlign,
        letterboxColor: item.letterboxColor,
      });

      const resSpec = {
        preset: item.resolutionPreset,
        width: item.dims.width,
        height: item.dims.height,
        customWidth:
          item.resolutionPreset === 'custom'
            ? (item.customWidth ?? batchCustomWidth)
            : undefined,
        customHeight:
          item.resolutionPreset === 'custom'
            ? (item.customHeight ?? batchCustomHeight)
            : undefined,
        upscaled: item.dims.upscaled,
      };

      if (item.kind === 'cut') {
        const cutEval = evaluatedOutputs.find((e) => e.cut.id === item.id);
        if (!cutEval || !cutEval.source) continue;
        const src = cutEval.source;
        jobs.push({
          id: nextLocalId('job'),
          sourceId: src.id,
          sourcePath: src.relativePath,
          sourceFile: src.file,
          sourceProbe: buildSourceProbe(src),
          outputName: item.resolvedOutputName,
          outputPath: outputDirName
            ? `${outputDirName}/${item.resolvedOutputName}.mp4`
            : `${item.resolvedOutputName}.mp4`,
          segments: cutEval.validation.parsedSegments,
          mode: item.modeResolved,
          requestedMode: item.mode,
          forcedExactReason: item.forcedExactReason,
          layout: item.layout,
          fitMode: item.fitMode,
          cropAlign: item.cropAlign,
          letterboxColor: item.letterboxColor,
          resolution: resSpec,
          filterGraph,
          videoOptions: {
            crf: settings.crf,
            preset: settings.encoderPreset,
            fps: settings.fps,
          },
          audioOptions: {
            mode: settings.audioMode,
            bitrate: settings.audioBitrate,
          },
          metadata: cutEval.cut.metadata,
          addCaptions: addCaptions || undefined,
          captionPresetId: addCaptions ? selectedCaptionPresetId : undefined,
          brandPresetId: addCaptions ? selectedBrandPresetId : undefined,
        });
      } else if (item.kind === 'merged-reel') {
        const parts: CutPartSpec[] = [];
        for (const cutEval of evaluatedOutputs) {
          if (!cutEval.source) continue;
          const src = cutEval.source;
          for (const seg of cutEval.validation.parsedSegments) {
            parts.push({
              sourceId: src.id,
              sourcePath: src.relativePath,
              sourceFile: src.file,
              sourceProbe: buildSourceProbe(src),
              start: seg.start,
              end: seg.end,
            });
          }
        }
        const primary = parts[0];
        if (!primary) continue;
        jobs.push({
          id: nextLocalId('job'),
          sourceId: primary.sourceId,
          sourcePath:
            parts.length > 1 ? `${primary.sourcePath} (+${parts.length - 1})` : primary.sourcePath,
          sourceFile: primary.sourceFile,
          sourceProbe: primary.sourceProbe,
          outputName: item.resolvedOutputName,
          outputPath: outputDirName
            ? `${outputDirName}/${item.resolvedOutputName}.mp4`
            : `${item.resolvedOutputName}.mp4`,
          segments: parts.map((p) => ({ start: p.start, end: p.end })),
          parts,
          mode: item.modeResolved,
          requestedMode: item.mode,
          forcedExactReason: item.forcedExactReason,
          layout: item.layout,
          fitMode: item.fitMode,
          cropAlign: item.cropAlign,
          letterboxColor: item.letterboxColor,
          resolution: resSpec,
          filterGraph,
          videoOptions: {
            crf: settings.crf,
            preset: settings.encoderPreset,
            fps: settings.fps,
          },
          audioOptions: {
            mode: settings.audioMode,
            bitrate: settings.audioBitrate,
          },
          addCaptions: addCaptions || undefined,
          captionPresetId: addCaptions ? selectedCaptionPresetId : undefined,
          brandPresetId: addCaptions ? selectedBrandPresetId : undefined,
        });
      } else if (item.kind === 'joined') {
        const joinedEval = evaluatedJoinedClips.find((j) => j.clip.id === item.id);
        if (!joinedEval) continue;
        const parts: CutPartSpec[] = [];
        for (const ep of joinedEval.validation.evaluatedParts) {
          if (!ep.source) continue;
          parts.push({
            sourceId: ep.source.id,
            sourcePath: ep.source.relativePath,
            sourceFile: ep.source.file,
            sourceProbe: buildSourceProbe(ep.source),
            start: ep.start,
            end: ep.end,
          });
        }
        const primary = parts[0];
        if (!primary) continue;
        jobs.push({
          id: nextLocalId('job'),
          sourceId: primary.sourceId,
          sourcePath:
            parts.length > 1 ? `${primary.sourcePath} (+${parts.length - 1})` : primary.sourcePath,
          sourceFile: primary.sourceFile,
          sourceProbe: primary.sourceProbe,
          outputName: item.resolvedOutputName,
          outputPath: outputDirName
            ? `${outputDirName}/${item.resolvedOutputName}.mp4`
            : `${item.resolvedOutputName}.mp4`,
          segments: parts.map((p) => ({ start: p.start, end: p.end })),
          parts,
          mode: item.modeResolved,
          requestedMode: item.mode,
          forcedExactReason: item.forcedExactReason,
          layout: item.layout,
          fitMode: item.fitMode,
          cropAlign: item.cropAlign,
          letterboxColor: item.letterboxColor,
          resolution: resSpec,
          filterGraph,
          videoOptions: {
            crf: settings.crf,
            preset: settings.encoderPreset,
            fps: settings.fps,
          },
          audioOptions: {
            mode: settings.audioMode,
            bitrate: settings.audioBitrate,
          },
          metadata: joinedEval.clip.metadata,
          addCaptions: addCaptions || undefined,
          captionPresetId: addCaptions ? selectedCaptionPresetId : undefined,
          brandPresetId: addCaptions ? selectedBrandPresetId : undefined,
        });
      }
    }

    if (jobs.length === 0) return;

    // Sort standalone single-source jobs first so open handles stay grouped
    jobs.sort((a, b) => a.sourceId.localeCompare(b.sourceId));
    onQueueJobs(jobs);
  };

  const stepsMeta: Array<{ num: WizardStep; title: string; status: string; completed: boolean }> = [
    {
      num: 1,
      title: 'Source',
      status: step1Status,
      completed: selectedSources.length > 0 && activeStep > 1,
    },
    {
      num: 2,
      title: 'Cuts',
      status: step2Status,
      completed: (cuts.length > 0 || joinedClips.length > 0) && blockedTotalCount === 0 && activeStep > 2,
    },
    {
      num: 3,
      title: 'Output',
      status: step3Status,
      completed: false,
    },
  ];

  return (
    <section className="mx-auto max-w-[1360px] space-y-6 px-6 py-8">
      {/* Page Header, Selection Mode Badge & Shortcuts Popover */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Create workflow</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-3">
            <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">Create Clips</h1>
            <span
              data-testid="selection-mode-badge"
              className={`font-mono-tabular inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${
                selectedSources.length === 0
                  ? 'border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
                  : selectionMode === 'bulk'
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-accent)]'
                    : 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
              }`}
            >
              {selectionBadge}
            </span>
          </div>
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setShowShortcuts((s) => !s)}
            aria-expanded={showShortcuts}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Shortcuts</span>
            <kbd className="font-mono-tabular rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]">
              ?
            </kbd>
          </button>

          {showShortcuts && (
            <div
              role="dialog"
              aria-label="Keyboard shortcuts"
              className="absolute right-0 top-12 z-40 w-80 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                  Step 2 Player Shortcuts
                </h2>
                <button
                  type="button"
                  onClick={() => setShowShortcuts(false)}
                  aria-label="Close shortcuts"
                  className="rounded-full p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <dl className="mt-3 space-y-2 text-xs">
                {[
                  ['Play / Pause', 'Space or K'],
                  ['Mark In', 'I or ['],
                  ['Mark Out', 'O or ]'],
                  ['Add cut', 'A or Enter'],
                  ['Nudge ±1s', '← / → or J / L'],
                  ['Nudge ±0.1s', ', / . or Shift + ← / →'],
                  ['Undo delete / reorder', 'Ctrl / Cmd + Z'],
                  ['Exit text box', 'Esc'],
                ].map(([label, keys]) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <dt className="text-[var(--text-secondary)]">{label}</dt>
                    <dd className="font-mono-tabular rounded-full bg-[var(--bg-input)] px-2.5 py-0.5 font-medium text-[var(--text-primary)]">
                      {keys}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>

      {/* 3-Step Clickable Stepper */}
      <nav aria-label="Create workflow steps" className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {stepsMeta.map((step) => {
          const isCurrent = activeStep === step.num;
          return (
            <button
              key={step.num}
              type="button"
              onClick={() => setActiveStep(step.num)}
              aria-current={isCurrent ? 'step' : undefined}
              className={`flex items-center gap-3.5 rounded-3xl border px-5 py-4 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35] ${
                isCurrent
                  ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] shadow-[var(--shadow-card)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--border-hover)]'
              }`}
            >
              <span
                className={`font-mono-tabular flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                  isCurrent
                    ? 'bg-[#F26B35] text-[#141414]'
                    : step.completed
                      ? 'bg-[var(--status-ok-bg)] text-[var(--status-ok-text)]'
                      : 'bg-[var(--bg-input)] text-[var(--text-primary)]'
                }`}
              >
                {step.completed ? <Check className="h-4 w-4" aria-hidden="true" /> : step.num}
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-display text-sm font-bold">{step.title}</span>
                </div>
                <div
                  className={`font-mono-tabular mt-0.5 truncate text-xs ${
                    isCurrent ? 'opacity-75' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {step.status}
                </div>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Active Step Panel (Full-Width Single Active Step) */}
      {activeStep === 1 && (
        <StepSource
          sources={sources}
          usedSourceIds={usedSourceIds}
          selectedSourceIds={selectedSourceIds}
          focusedSourceId={focusedSource?.id ?? null}
          includeSubfolders={includeSubfolders}
          savedVideosFolder={settings.savedVideosFolder}
          probingProgress={probingProgress}
          onToggleIncludeSubfolders={onToggleIncludeSubfolders}
          onAddFiles={onAddFiles}
          onAddFolder={onAddFolder}
          onRescanSavedVideos={onRescanSavedVideos}
          onDropFiles={onDropFiles}
          onToggleSelectSource={onToggleSelectSource}
          onSelectAllFiltered={onSelectAllFiltered}
          onClearSelection={onClearSelection}
          onFocusSource={onFocusSource}
          onRemoveSources={onRemoveSources}
          onEnsureProxy={onEnsureProxy}
          onCancelProxy={onCancelProxy}
          cuts={cuts}
          quickEntries={quickEntries}
          onQuickAddToCuts={handleQuickAddToCuts}
          onQuickCutNow={handleQuickCutNow}
          onQuickAddPastedToCuts={handleQuickAddPastedToCuts}
          onQuickCutNowPasted={handleQuickCutNowPasted}
          onNext={() => setActiveStep(2)}
        />
      )}

      {activeStep === 2 && (
        <StepCuts
          selectionMode={selectionMode}
          selectedSources={selectedSources}
          allSources={sources}
          focusedSource={focusedSource}
          onFocusSource={onFocusSource}
          videoRef={videoRef}
          isPlaying={isPlaying}
          onPlayingChange={setIsPlaying}
          currentTime={currentTime}
          onTimeChange={setCurrentTime}
          duration={effectiveDuration}
          onDurationDetected={setPlayerDuration}
          draftStart={draftStart}
          draftEnd={draftEnd}
          draftName={draftName}
          draftError={draftError}
          onDraftNameChange={setDraftName}
          onSetDraftRange={handleSetDraftRange}
          onSeek={seekTo}
          onTogglePlayPause={togglePlayPause}
          onNudge={nudgePlayhead}
          onSetStartHere={handleSetStartHere}
          onSetEndHere={handleSetEndHere}
          onAddManualCut={handleAddManualCut}
          onQuickAddRowCut={handleStep2QuickAddRowCut}
          onAddPastedItemsToSource={handleAddPastedItemsToSource}
          pasteText={pasteText}
          onPasteTextChange={setPasteText}
          parsedInput={parsedInput}
          onApplyParsedCuts={handleApplyParsedCuts}
          selectedSrtIds={selectedSrtIds}
          onToggleSrtCue={handleToggleSrtCue}
          onClearSrtSelection={() => setSelectedSrtIds([])}
          srtSelectionBounds={srtSelectionBounds}
          srtCutName={srtCutName}
          onSrtCutNameChange={setSrtCutName}
          onAddCutFromSrt={handleAddCutFromSrt}
          exampleJson={EXAMPLE_BATCH_JSON}
          exampleJoinJson={EXAMPLE_JOIN_JSON}
          exampleLines={EXAMPLE_LINES}
          exampleSrt={EXAMPLE_SRT}
          cuts={cuts}
          evaluatedCuts={evaluatedCutItems}
          cutOverlapWarnings={overlapReport.cutWarnings}
          outputCombineMode={outputCombineMode}
          onChangeOutputCombineMode={onChangeOutputCombineMode}
          mergedReelName={mergedReelName}
          onChangeMergedReelName={onChangeMergedReelName}
          canUndo={undoStack.length > 0}
          undoLabel={undoStack.length > 0 ? undoStack[undoStack.length - 1].label : null}
          onUndo={handleUndo}
          onAddGeneratedCuts={handleAddGeneratedCuts}
          joinedClips={evaluatedJoinedClips}
          onCreateJoinedClip={handleCreateJoinedClip}
          onUpdateJoinedClipName={handleUpdateJoinedClipName}
          onDuplicateJoinedClip={handleDuplicateJoinedClip}
          onRemoveJoinedClip={handleRemoveJoinedClip}
          onAddJoinedPart={handleAddJoinedPart}
          onUpdateJoinedPart={handleUpdateJoinedPart}
          onMoveJoinedPart={handleMoveJoinedPart}
          onDuplicateJoinedPart={handleDuplicateJoinedPart}
          onRemoveJoinedPart={handleRemoveJoinedPart}
          onAssignSourceToJoinedPart={handleAssignSourceToJoinedPart}
          blockedCount={blockedTotalCount}
          blockedSummary={blockedSummary}
          selectedCutIds={selectedCutIds}
          activeCutId={activeCutId}
          onToggleCutSelection={toggleCutSelection}
          onSelectAllFilteredCuts={(ids) => setSelectedCutIds(ids)}
          onClearCutSelection={() => setSelectedCutIds([])}
          onDeleteSelectedCuts={handleDeleteSelectedCuts}
          onClearAllCuts={handleClearAllCuts}
          onClickCutRow={handleClickCutRow}
          onUpdateCut={updateCut}
          onMoveCut={moveCut}
          onUpdateSegment={updateSegment}
          onAddSegmentToCut={addSegmentToCut}
          onMoveSegmentInCut={moveSegmentInCut}
          onRemoveSegmentFromCut={removeSegmentFromCut}
          onDuplicateCut={duplicateCut}
          onRemoveCut={removeCut}
          onAssignSourceFromPanel={handleAssignSourceFromPanel}
          onEnsureProxy={onEnsureProxy}
          onCancelProxy={onCancelProxy}
          onBack={() => setActiveStep(1)}
          onNext={() => setActiveStep(3)}
        />
      )}

      {activeStep === 3 && (
        <StepOutput
          compiledOutputs={compiledOutputs}
          outputCombineMode={outputCombineMode}
          selectedCutIds={selectedCutIds}
          onToggleCutSelection={toggleCutSelection}
          applyScope={applyScope}
          onChangeApplyScope={setApplyScope}
          batchLayout={batchLayout}
          batchFitMode={batchFitMode}
          batchCropAlign={batchCropAlign}
          batchLetterboxColor={batchLetterboxColor}
          batchResolution={batchResolution}
          batchCustomWidth={batchCustomWidth}
          batchCustomHeight={batchCustomHeight}
          batchMode={batchMode}
          fpsSetting={settings.fps}
          overlapWarningCount={overlapReport.totalWarningCount}
          onApplyLayout={handleApplyLayout}
          onApplyFitMode={handleApplyFitMode}
          onApplyCropAlign={handleApplyCropAlign}
          onApplyLetterboxColor={handleApplyLetterboxColor}
          onApplyResolution={handleApplyResolution}
          onApplyCutMode={handleApplyCutMode}
          onQuickFixMixedDims={handleQuickFixMixedDims}
          onUpdateCutOverride={updateCut}
          onUpdateJoinedOverride={handleUpdateJoinedClipSettings}
          onUpdateMergedReelOverride={handleUpdateMergedReelOverride}
          previewContext={previewContext}
          finishedClip={finishedClip}
          onDismissFinishedClip={onDismissFinishedClip}
          onEnsureProxy={onEnsureProxy}
          onCancelProxy={onCancelProxy}
          outputDirName={outputDirName}
          batchSummaryLine={batchSummaryLine}
          blockedSummary={blockedSummary}
          canQueueAll={canQueueAll}
          addCaptions={addCaptions}
          captionPresets={captionPresets}
          selectedCaptionPresetId={selectedCaptionPresetId}
          brandPresets={brandPresets}
          selectedBrandPresetId={selectedBrandPresetId}
          onToggleAddCaptions={setAddCaptions}
          onChangeCaptionPresetId={setSelectedCaptionPresetId}
          onChangeBrandPresetId={setSelectedBrandPresetId}
          onBack={() => setActiveStep(2)}
          onAddToQueue={handleAddToQueue}
        />
      )}
    </section>
  );
}
