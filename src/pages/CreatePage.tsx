import { Check, Keyboard, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QuickAddedEntry, StepSource } from '../components/create/StepSource';
import { StepCuts } from '../components/create/StepCuts';
import { ApplyScope, EvaluatedOutputItem, StepOutput } from '../components/create/StepOutput';
import {
  buildVideoFilterGraph,
  CropAlign,
  CutJobInput,
  CutLayout,
  CutModeSetting,
  FitModeSetting,
  formatFitLabel,
  ResolutionPreset,
  resolveCutMode,
  resolveFitMode,
} from '../engine';
import { SourceVideo } from '../types/app';
import { resolveTargetDimensions } from '../utils/configLoader';
import {
  autoParseCutsInput,
  EditableCut,
  nextLocalId,
  SrtCue,
  TargetCutParseItem,
  validateEditableCut,
} from '../utils/cutsParser';
import { formatSelectionModeBadge, getSelectionMode } from '../utils/selectionMode';
import { matchInputToSources } from '../utils/sourceMatcher';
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
  onSimulateBulk: (count: number) => Promise<void>;
  onDropFiles: (files: File[]) => Promise<void>;
  onToggleSelectSource: (id: string) => void;
  onSelectAllFiltered: (ids: string[]) => void;
  onClearSelection: () => void;
  onFocusSource: (id: string) => void;
  onRemoveSources: (ids: string[]) => void;
  settings: AppSettings;
  outputDirName: string | null;
  onQueueJobs: (jobs: CutJobInput[]) => void;
  cuts: EditableCut[];
  onChangeCuts: (updater: (prev: EditableCut[]) => EditableCut[]) => void;
  finishedClip: SavedClipRecord | null;
  onDismissFinishedClip: () => void;
}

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
    "input": "podcast_cam_ep42",
    "start": "00:00:10.000",
    "end": "00:00:22.000",
    "output": "podcast_cold_open"
  },
  {
    "input": "missing_camera_reel.mp4",
    "start": "00:00:04.000",
    "end": "00:00:12.000",
    "output": "unmatched_cut_example"
  }
]`;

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
  onSimulateBulk,
  onDropFiles,
  onToggleSelectSource,
  onSelectAllFiltered,
  onClearSelection,
  onFocusSource,
  onRemoveSources,
  settings,
  outputDirName,
  onQueueJobs,
  cuts,
  onChangeCuts,
  finishedClip,
  onDismissFinishedClip,
}: CreatePageProps) {
  const [activeStep, setActiveStep] = useState<WizardStep>(1);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playerDuration, setPlayerDuration] = useState(0);
  const [showShortcuts, setShowShortcuts] = useState(false);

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
    return set;
  }, [cuts]);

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

  // Auto-reconcile missing cuts if newly imported or selected sources match cleanly
  const matchingSourcePool = useMemo(
    () => (selectedSources.length > 0 ? selectedSources : sources),
    [selectedSources, sources],
  );

  useEffect(() => {
    if (matchingSourcePool.length === 0 || cuts.length === 0) return;
    let anyChanged = false;
    const next = cuts.map((c) => {
      if (c.matchStatus === 'missing' && c.inputHint) {
        const res = matchInputToSources(c.inputHint, matchingSourcePool);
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
  }, [matchingSourcePool, cuts, onChangeCuts]);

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
    if (el && focusedSource.objectUrl && focusedSource.browserPlayable !== false) {
      if (el.paused) {
        el.play().catch(() => setIsPlaying(false));
      } else {
        el.pause();
      }
    } else {
      setIsPlaying((p) => !p);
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
  }, [focusedSource, draftEnd, draftStart, effectiveDuration, createCutForSource, draftName, onChangeCuts]);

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
      const formattedName = formatFilenameFromPattern(settings.filenamePattern, {
        sourceName: src.name,
        clipName: cleanClipName,
        index: 1,
        layout: 'original',
        mode: 'fast',
        startSeconds: start,
      });

      const job: CutJobInput = {
        id: nextLocalId('job'),
        sourceId: src.id,
        sourcePath: src.relativePath,
        sourceFile: src.file,
        sourceProbe: {
          fileName: src.name,
          filePath: src.relativePath,
          sizeBytes: src.sizeBytes,
          mimeType: 'video/mp4',
          duration: src.duration ?? 120,
          width: sw,
          height: sh,
          fps: src.fps ?? 30,
          hasAudio: src.hasAudio ?? true,
          codec: src.codec,
          browserPlayable: src.browserPlayable !== false,
          readable: src.status !== 'unreadable',
        },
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
          clipName: cleanClipName,
          sourceName: src.name,
          startSeconds: start,
          endSeconds: end,
          destination: 'queue',
        },
        ...prev,
      ]);

      onQueueJobs([job]);
    },
    [onQueueJobs, outputDirName, settings],
  );

  const buildEditableCutsFromPastedItems = useCallback(
    (src: SourceVideo, items: TargetCutParseItem[]): EditableCut[] => {
      return items
        .filter((it) => !it.error && it.segments.length > 0)
        .map((it, idx) => ({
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
        }));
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

  const handleQuickAddPastedToCuts = useCallback(
    (src: SourceVideo, items: TargetCutParseItem[]) => {
      const added = buildEditableCutsFromPastedItems(src, items);
      if (added.length === 0) return;
      onChangeCuts((prev) => [...prev, ...added]);
      setActiveCutId(added[0].id);
      setQuickEntries((prev) => [
        ...added.map((c, idx) => ({
          id: c.id,
          clipName: c.name,
          sourceName: src.name,
          startSeconds: items[idx]?.startSeconds ?? 0,
          endSeconds: items[idx]?.endSeconds ?? 0,
          destination: 'cuts' as const,
        })),
        ...prev,
      ]);
    },
    [buildEditableCutsFromPastedItems, onChangeCuts],
  );

  const handleQuickCutNowPasted = useCallback(
    (src: SourceVideo, items: TargetCutParseItem[]) => {
      const valid = items.filter((it) => !it.error && it.segments.length > 0);
      if (valid.length === 0) return;
      const sw = src.width ?? 1920;
      const sh = src.height ?? 1080;

      const jobs: CutJobInput[] = valid.map((it, idx) => {
        const cleanClipName = it.name || `${src.name.replace(/\.[^.]+$/, '')}_quick_${idx + 1}`;
        const parsedSegs = it.segments
          .map((s) => ({
            start: parseTimestamp(s.startText) ?? 0,
            end: parseTimestamp(s.endText) ?? 0,
          }))
          .filter((s) => s.end > s.start);
        const finalSegs =
          parsedSegs.length > 0 ? parsedSegs : [{ start: it.startSeconds, end: it.endSeconds }];

        const formattedName = formatFilenameFromPattern(settings.filenamePattern, {
          sourceName: src.name,
          clipName: cleanClipName,
          index: idx + 1,
          layout: 'original',
          mode: 'fast',
          startSeconds: finalSegs[0]?.start ?? it.startSeconds,
        });
        return {
          id: nextLocalId('job'),
          sourceId: src.id,
          sourcePath: src.relativePath,
          sourceFile: src.file,
          sourceProbe: {
            fileName: src.name,
            filePath: src.relativePath,
            sizeBytes: src.sizeBytes,
            mimeType: 'video/mp4',
            duration: src.duration ?? 120,
            width: sw,
            height: sh,
            fps: src.fps ?? 30,
            hasAudio: src.hasAudio ?? true,
            codec: src.codec,
            browserPlayable: src.browserPlayable !== false,
            readable: src.status !== 'unreadable',
          },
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
        ...jobs.map((job, idx) => ({
          id: job.id,
          clipName: valid[idx]?.name || job.outputName,
          sourceName: src.name,
          startSeconds: job.segments[0]?.start ?? 0,
          endSeconds: job.segments[0]?.end ?? 0,
          destination: 'queue' as const,
        })),
        ...prev,
      ]);

      onQueueJobs(jobs);
    },
    [onQueueJobs, outputDirName, settings],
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
      const added = buildEditableCutsFromPastedItems(src, items);
      if (added.length === 0) return;
      onChangeCuts((prev) => [...prev, ...added]);
      setActiveCutId(added[0].id);
    },
    [buildEditableCutsFromPastedItems, onChangeCuts],
  );

  // Keyboard shortcuts active during Step 2 (plus ? anywhere)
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
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        nudgePlayhead(e.shiftKey ? -0.1 : -1);
      } else if (e.key === 'ArrowRight') {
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
    nudgePlayhead,
    showShortcuts,
    togglePlayPause,
  ]);

  const handleApplyParsedCuts = (mode: 'append' | 'replace') => {
    if (parsedInput.kind !== 'json' && parsedInput.kind !== 'lines') return;
    const pool = selectedSources.length > 0 ? selectedSources : sources;
    const mapped: EditableCut[] = parsedInput.cuts.map((c) => {
      if (c.inputHint) {
        const res = matchInputToSources(c.inputHint, pool);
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

    onChangeCuts((prev) => (mode === 'replace' ? mapped : [...prev, ...mapped]));
    if (mapped.length > 0) {
      setActiveCutId(mapped[0].id);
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

  // Mutators
  const updateCut = (cutId: string, patch: Partial<EditableCut>) => {
    onChangeCuts((prev) =>
      prev.map((c) => (c.id === cutId ? { ...c, ...patch, parseError: undefined } : c)),
    );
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

  const removeSegmentFromCut = (cutId: string, segId: string) => {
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
    onChangeCuts((prev) => prev.filter((c) => c.id !== cutId));
    setSelectedCutIds((prev) => prev.filter((id) => id !== cutId));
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
  const applyPatchToCuts = (patch: Partial<EditableCut>) => {
    if (cuts.length === 0) return;
    const useSelected = applyScope === 'selected' && selectedCutIds.length > 0;
    const targetSet = new Set(selectedCutIds);
    onChangeCuts((prev) =>
      prev.map((c) => (!useSelected || targetSet.has(c.id) ? { ...c, ...patch } : c)),
    );
  };

  const handleApplyLayout = (layout: CutLayout) => {
    setBatchLayout(layout);
    applyPatchToCuts({ layout });
  };

  const handleApplyFitMode = (fitMode: FitModeSetting) => {
    setBatchFitMode(fitMode);
    applyPatchToCuts({ fitMode });
  };

  const handleApplyCropAlign = (cropAlign: CropAlign) => {
    setBatchCropAlign(cropAlign);
    applyPatchToCuts({ cropAlign });
  };

  const handleApplyLetterboxColor = (letterboxColor: string) => {
    setBatchLetterboxColor(letterboxColor);
    applyPatchToCuts({ letterboxColor });
  };

  const handleApplyResolution = (
    resolutionPreset: ResolutionPreset,
    customW?: number,
    customH?: number,
  ) => {
    setBatchResolution(resolutionPreset);
    if (customW !== undefined) setBatchCustomWidth(customW);
    if (customH !== undefined) setBatchCustomHeight(customH);
    applyPatchToCuts({
      resolutionPreset,
      customWidth: customW ?? batchCustomWidth,
      customHeight: customH ?? batchCustomHeight,
    });
  };

  const handleApplyCutMode = (mode: CutModeSetting) => {
    setBatchMode(mode);
    applyPatchToCuts({ mode });
  };

  // Evaluate every cut row (shared across Step 2 & Step 3)
  const evaluatedOutputs: EvaluatedOutputItem[] = useMemo(() => {
    return cuts.map((cut) => {
      const source = cut.sourceVideoId ? (sourceMap.get(cut.sourceVideoId) ?? null) : null;
      const validation = validateEditableCut(cut, source);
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
  }, [cuts, sourceMap, settings.fps, batchCustomWidth, batchCustomHeight]);

  const blockedRows = useMemo(
    () => evaluatedOutputs.filter((e) => !e.validation.valid),
    [evaluatedOutputs],
  );

  const blockedSummary = useMemo(() => {
    if (blockedRows.length === 0) return null;
    let missingSrc = 0;
    let unreadableSrc = 0;
    let badRange = 0;
    let pastDuration = 0;
    let other = 0;

    for (const row of blockedRows) {
      const joined = row.validation.errors.join(' ');
      if (joined.includes('Ambiguous') || joined.includes('Missing') || joined.includes('No source')) {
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
    if (other > 0) parts.push(`${other} formatting`);

    return `${blockedRows.length} ${blockedRows.length === 1 ? 'cut' : 'cuts'} blocked: ${parts.join(', ')}`;
  }, [blockedRows]);

  const canQueueAll = cuts.length > 0 && blockedRows.length === 0;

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
    if (evaluatedOutputs.length === 0) {
      const ratioStr = batchLayout === 'original' ? 'Original' : batchLayout;
      return `0 clips · ${ratioStr}, ${formatFitLabel(batchFitMode, defaultFitResolved.mode)}, ${defaultPreviewDims.width}×${defaultPreviewDims.height}, ${batchMode}`;
    }
    const distinctFiles = new Set(
      evaluatedOutputs.map((e) => e.source?.id).filter((id): id is string => Boolean(id)),
    ).size;
    const ratios = Array.from(
      new Set(
        evaluatedOutputs.map((e) => (e.cut.layout === 'original' ? 'Original' : e.cut.layout)),
      ),
    );
    const fits = Array.from(new Set(evaluatedOutputs.map((e) => e.fitResolved)));
    const dimsSet = Array.from(
      new Set(evaluatedOutputs.map((e) => `${e.dims.width}×${e.dims.height}`)),
    );
    const modes = Array.from(
      new Set(evaluatedOutputs.map((e) => (e.modeResolved === 'fast' ? 'Fast' : 'Exact'))),
    );

    const ratioText = ratios.length === 1 ? ratios[0] : `${ratios.length} ratios`;
    const fitText = fits.length === 1 ? fits[0] : 'mixed fit';
    const dimText = dimsSet.length === 1 ? dimsSet[0] : 'mixed res';
    const modeText = modes.length === 1 ? modes[0] : 'mixed Fast/Exact';

    return `${evaluatedOutputs.length} ${evaluatedOutputs.length === 1 ? 'clip' : 'clips'} from ${distinctFiles} ${
      distinctFiles === 1 ? 'file' : 'files'
    }, ${ratioText}, ${fitText}, ${dimText}, ${modeText}`;
  }, [evaluatedOutputs, batchLayout, batchFitMode, batchMode, defaultFitResolved.mode, defaultPreviewDims]);

  // Step live status subtitles
  const step1Status =
    selectedSources.length === 0
      ? 'No videos selected'
      : `${selectedSources.length.toLocaleString()} ${selectedSources.length === 1 ? 'video' : 'videos'} selected`;

  const step2Status =
    cuts.length === 0
      ? 'No cuts staged'
      : blockedRows.length > 0
        ? `${cuts.length} ${cuts.length === 1 ? 'cut' : 'cuts'}, ${blockedRows.length} blocked`
        : `${cuts.length} ${cuts.length === 1 ? 'cut' : 'cuts'} ready`;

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

    const sortedBySource = [...evaluatedOutputs].sort((a, b) =>
      a.cut.sourceVideoId.localeCompare(b.cut.sourceVideoId),
    );

    const jobs: CutJobInput[] = sortedBySource.map((item, idx) => {
      const src = item.source!;
      const srcW = src.width ?? 1920;
      const srcH = src.height ?? 1080;
      const cropAlign = item.cut.cropAlign ?? 'center';
      const letterboxColor = item.cut.letterboxColor ?? '#000000';
      const resPreset = item.cut.resolutionPreset ?? 'highest';
      const filterGraph = buildVideoFilterGraph({
        sourceW: srcW,
        sourceH: srcH,
        targetW: item.dims.width,
        targetH: item.dims.height,
        fitMode: item.fitResolved,
        cropAlign,
        letterboxColor,
      });

      const firstStart = item.validation.parsedSegments[0]?.start ?? 0;
      const formattedName = formatFilenameFromPattern(settings.filenamePattern, {
        sourceName: src.name,
        clipName: item.cut.name,
        index: idx + 1,
        layout: item.cut.layout,
        mode: item.modeResolved,
        startSeconds: firstStart,
      });

      return {
        id: nextLocalId('job'),
        sourceId: src.id,
        sourcePath: src.relativePath,
        sourceFile: src.file,
        sourceProbe: {
          fileName: src.name,
          filePath: src.relativePath,
          sizeBytes: src.sizeBytes,
          mimeType: 'video/mp4',
          duration: src.duration ?? 120,
          width: srcW,
          height: srcH,
          fps: src.fps ?? 30,
          hasAudio: src.hasAudio ?? true,
          codec: src.codec,
          browserPlayable: src.browserPlayable !== false,
          readable: src.status !== 'unreadable',
        },
        outputName: formattedName,
        outputPath: outputDirName ? `${outputDirName}/${formattedName}.mp4` : `${formattedName}.mp4`,
        segments: item.validation.parsedSegments,
        mode: item.modeResolved,
        requestedMode: item.cut.mode,
        layout: item.cut.layout,
        fitMode: item.cut.fitMode,
        cropAlign,
        letterboxColor,
        resolution: {
          preset: resPreset,
          width: item.dims.width,
          height: item.dims.height,
          customWidth: resPreset === 'custom' ? (item.cut.customWidth ?? batchCustomWidth) : undefined,
          customHeight: resPreset === 'custom' ? (item.cut.customHeight ?? batchCustomHeight) : undefined,
          upscaled: item.dims.upscaled,
        },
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
        metadata: item.cut.metadata,
      };
    });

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
      completed: cuts.length > 0 && blockedRows.length === 0 && activeStep > 2,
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
          <p className="text-xs font-medium text-[#78746E]">Create workflow</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-3">
            <h1 className="font-display text-2xl font-bold text-[#141414]">Create Clips</h1>
            <span
              data-testid="selection-mode-badge"
              className={`font-mono-tabular inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${
                selectedSources.length === 0
                  ? 'border border-[var(--border-hairline)] bg-white text-[#5C5954]'
                  : selectionMode === 'bulk'
                    ? 'bg-[#141414] text-[#F26B35]'
                    : 'bg-[#FFF1EB] text-[#C24515]'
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
            className="inline-flex min-h-[38px] items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-white px-3.5 py-1.5 text-xs font-medium text-[#5C5954] hover:border-[#141414] hover:text-[#141414]"
          >
            <Keyboard className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Shortcuts</span>
            <kbd className="font-mono-tabular rounded-full bg-[#EFECE6] px-1.5 py-0.5 text-[11px] text-[#141414]">
              ?
            </kbd>
          </button>

          {showShortcuts && (
            <div
              role="dialog"
              aria-label="Keyboard shortcuts"
              className="absolute right-0 top-12 z-40 w-80 rounded-3xl border border-[var(--border-hairline)] bg-white p-5 shadow-xl"
            >
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                <h2 className="font-display text-sm font-bold text-[#141414]">
                  Step 2 Player Shortcuts
                </h2>
                <button
                  type="button"
                  onClick={() => setShowShortcuts(false)}
                  aria-label="Close shortcuts"
                  className="rounded-full p-1 text-[#78746E] hover:text-[#141414]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <dl className="mt-3 space-y-2 text-xs">
                {[
                  ['Play / Pause', 'Space or K'],
                  ['Set start here', 'I or ['],
                  ['Set end here', 'O or ]'],
                  ['Add cut', 'A or Enter'],
                  ['Nudge ±1s', '← / → or J / L'],
                  ['Nudge ±0.1s', ', / . or Shift + ← / →'],
                  ['Exit text box', 'Esc'],
                ].map(([label, keys]) => (
                  <div key={label} className="flex items-center justify-between gap-2">
                    <dt className="text-[#5C5954]">{label}</dt>
                    <dd className="font-mono-tabular rounded-full bg-[#F6F4F0] px-2.5 py-0.5 font-medium text-[#141414]">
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
                  ? 'border-[#141414] bg-[#141414] text-white shadow-[var(--shadow-card)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[#141414] hover:border-[#B8B2A8]'
              }`}
            >
              <span
                className={`font-mono-tabular flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                  isCurrent
                    ? 'bg-[#F26B35] text-[#141414]'
                    : step.completed
                      ? 'bg-[#E8F5EE] text-[#136F3E]'
                      : 'bg-[#F6F4F0] text-[#141414]'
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
                    isCurrent ? 'text-[#D8D3CA]' : 'text-[#5C5954]'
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
          onSimulateBulk={onSimulateBulk}
          onDropFiles={onDropFiles}
          onToggleSelectSource={onToggleSelectSource}
          onSelectAllFiltered={onSelectAllFiltered}
          onClearSelection={onClearSelection}
          onFocusSource={onFocusSource}
          onRemoveSources={onRemoveSources}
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
          exampleLines={EXAMPLE_LINES}
          exampleSrt={EXAMPLE_SRT}
          cuts={cuts}
          evaluatedCuts={evaluatedOutputs}
          blockedCount={blockedRows.length}
          blockedSummary={blockedSummary}
          selectedCutIds={selectedCutIds}
          activeCutId={activeCutId}
          onToggleCutSelection={toggleCutSelection}
          onSelectAllFilteredCuts={(ids) => setSelectedCutIds(ids)}
          onClearCutSelection={() => setSelectedCutIds([])}
          onDeleteSelectedCuts={() => {
            const del = new Set(selectedCutIds);
            onChangeCuts((prev) => prev.filter((c) => !del.has(c.id)));
            setSelectedCutIds([]);
          }}
          onClearAllCuts={() => {
            onChangeCuts(() => []);
            setSelectedCutIds([]);
          }}
          onClickCutRow={handleClickCutRow}
          onUpdateCut={updateCut}
          onUpdateSegment={updateSegment}
          onAddSegmentToCut={addSegmentToCut}
          onRemoveSegmentFromCut={removeSegmentFromCut}
          onDuplicateCut={duplicateCut}
          onRemoveCut={removeCut}
          onAssignSourceFromPanel={handleAssignSourceFromPanel}
          onBack={() => setActiveStep(1)}
          onNext={() => setActiveStep(3)}
        />
      )}

      {activeStep === 3 && (
        <StepOutput
          cuts={cuts}
          evaluatedOutputs={evaluatedOutputs}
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
          onApplyLayout={handleApplyLayout}
          onApplyFitMode={handleApplyFitMode}
          onApplyCropAlign={handleApplyCropAlign}
          onApplyLetterboxColor={handleApplyLetterboxColor}
          onApplyResolution={handleApplyResolution}
          onApplyCutMode={handleApplyCutMode}
          onUpdateCutOverride={updateCut}
          previewContext={previewContext}
          finishedClip={finishedClip}
          onDismissFinishedClip={onDismissFinishedClip}
          outputDirName={outputDirName}
          batchSummaryLine={batchSummaryLine}
          blockedSummary={blockedSummary}
          canQueueAll={canQueueAll}
          onBack={() => setActiveStep(2)}
          onAddToQueue={handleAddToQueue}
        />
      )}
    </section>
  );
}
