import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  FileVideo,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SourceVideo } from '../../types/app';
import {
  DetectedCutsParseResult,
  EditableCut,
  SrtCue,
  TargetCutParseItem,
} from '../../utils/cutsParser';
import { SelectionMode } from '../../utils/selectionMode';
import { formatDurationHuman, formatTimecode, parseTimestamp } from '../../utils/time';
import { NeedsAttentionPanel } from '../NeedsAttentionPanel';
import { UnifiedPreviewPlayer } from '../UnifiedPreviewPlayer';
import { VideoCutsEntryTabs } from './VideoCutsEntryTabs';

export interface EvaluatedCutItem {
  cut: EditableCut;
  source: SourceVideo | null;
  validation: {
    valid: boolean;
    errors: string[];
    parsedSegments: Array<{ start: number; end: number }>;
    totalDuration: number;
  };
}

interface StepCutsProps {
  selectionMode: SelectionMode;
  selectedSources: SourceVideo[];
  allSources: SourceVideo[];
  focusedSource: SourceVideo | null;
  onFocusSource: (id: string) => void;
  videoRef: React.MutableRefObject<HTMLVideoElement | null>;
  isPlaying: boolean;
  onPlayingChange: (playing: boolean) => void;
  currentTime: number;
  onTimeChange: (t: number) => void;
  duration: number;
  onDurationDetected: (d: number) => void;
  draftStart: number;
  draftEnd: number;
  draftName: string;
  draftError: string | null;
  onDraftNameChange: (v: string) => void;
  onSetDraftRange: (start: number, end: number) => void;
  onSeek: (seconds: number) => void;
  onTogglePlayPause: () => void;
  onNudge: (delta: number) => void;
  onSetStartHere: () => void;
  onSetEndHere: () => void;
  onAddManualCut: () => void;
  onQuickAddRowCut: (
    source: SourceVideo,
    startSeconds: number,
    endSeconds: number,
    name: string,
  ) => void;
  onAddPastedItemsToSource: (source: SourceVideo, items: TargetCutParseItem[]) => void;
  pasteText: string;
  onPasteTextChange: (val: string) => void;
  parsedInput: DetectedCutsParseResult;
  onApplyParsedCuts: (mode: 'append' | 'replace') => void;
  selectedSrtIds: string[];
  onToggleSrtCue: (cue: SrtCue, idx: number, shiftKey: boolean) => void;
  onClearSrtSelection: () => void;
  srtSelectionBounds: {
    count: number;
    start: number;
    end: number;
    suggestedName: string;
    srtExcerpt: string;
  } | null;
  srtCutName: string;
  onSrtCutNameChange: (val: string) => void;
  onAddCutFromSrt: () => void;
  exampleJson: string;
  exampleLines: string;
  exampleSrt: string;
  cuts: EditableCut[];
  evaluatedCuts: EvaluatedCutItem[];
  blockedCount: number;
  blockedSummary: string | null;
  selectedCutIds: string[];
  activeCutId: string | null;
  onToggleCutSelection: (id: string) => void;
  onSelectAllFilteredCuts: (ids: string[]) => void;
  onClearCutSelection: () => void;
  onDeleteSelectedCuts: () => void;
  onClearAllCuts: () => void;
  onClickCutRow: (cut: EditableCut) => void;
  onUpdateCut: (cutId: string, patch: Partial<EditableCut>) => void;
  onUpdateSegment: (
    cutId: string,
    segId: string,
    field: 'startText' | 'endText',
    value: string,
  ) => void;
  onAddSegmentToCut: (cutId: string) => void;
  onRemoveSegmentFromCut: (cutId: string, segId: string) => void;
  onDuplicateCut: (cut: EditableCut) => void;
  onRemoveCut: (cutId: string) => void;
  onAssignSourceFromPanel: (
    sampleCutId: string,
    sourceId: string,
    applyAllSameHint: boolean,
  ) => void;
  onBack: () => void;
  onNext: () => void;
}

const BULK_LIST_HEIGHT = 680;
const BULK_COLLAPSED_HEIGHT = 68;
const BULK_OVERSCAN = 6;

interface CutRowItemProps {
  item: EvaluatedCutItem;
  indexInGroup: number;
  isSelected: boolean;
  isFocused: boolean;
  allowSourceReassign?: boolean;
  sourcePickerOptions?: SourceVideo[];
  onToggleCutSelection: (id: string) => void;
  onClickCutRow: (cut: EditableCut) => void;
  onUpdateCut: (cutId: string, patch: Partial<EditableCut>) => void;
  onUpdateSegment: (
    cutId: string,
    segId: string,
    field: 'startText' | 'endText',
    value: string,
  ) => void;
  onAddSegmentToCut: (cutId: string) => void;
  onRemoveSegmentFromCut: (cutId: string, segId: string) => void;
  onDuplicateCut: (cut: EditableCut) => void;
  onRemoveCut: (cutId: string) => void;
}

function CutRowItem({
  item,
  indexInGroup,
  isSelected,
  isFocused,
  allowSourceReassign = false,
  sourcePickerOptions = [],
  onToggleCutSelection,
  onClickCutRow,
  onUpdateCut,
  onUpdateSegment,
  onAddSegmentToCut,
  onRemoveSegmentFromCut,
  onDuplicateCut,
  onRemoveCut,
}: CutRowItemProps) {
  const { cut, source, validation } = item;
  const hasErrors = !validation.valid;

  return (
    <div
      onClick={() => onClickCutRow(cut)}
      className={`cursor-pointer rounded-2xl border p-3 transition-colors ${
        hasErrors
          ? 'border-[#B42318]/45 bg-[#FCECEC]/45'
          : isFocused
            ? 'border-[#141414] bg-[#FFF1EB]/40'
            : 'border-[var(--border-hairline)] bg-[#F6F4F0] hover:border-[#B8B2A8]'
      }`}
    >
      <div
        className="flex flex-wrap items-center gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onToggleCutSelection(cut.id)}
          aria-label={`Select cut ${cut.name}`}
          className="h-3.5 w-3.5 shrink-0 accent-[#141414]"
        />
        <span className="font-mono-tabular text-[11px] font-semibold text-[#78746E]">
          {String(indexInGroup + 1).padStart(2, '0')}
        </span>
        <input
          type="text"
          value={cut.name}
          onChange={(e) => onUpdateCut(cut.id, { name: e.target.value })}
          onFocus={() => onClickCutRow(cut)}
          aria-label={`Cut ${indexInGroup + 1} name`}
          className="min-h-[32px] min-w-[120px] flex-1 rounded-full border border-[var(--border-hairline)] bg-white px-3 text-xs font-semibold text-[#141414]"
        />

        {allowSourceReassign && (
          <select
            value={cut.sourceVideoId}
            onChange={(e) =>
              onUpdateCut(cut.id, {
                sourceVideoId: e.target.value,
                matchStatus: 'matched',
                matchReason: 'Assigned manually',
              })
            }
            aria-label={`Source file for ${cut.name}`}
            className="min-h-[32px] max-w-[190px] rounded-full border border-[var(--border-hairline)] bg-white px-2.5 text-xs text-[#141414]"
          >
            {!cut.sourceVideoId && (
              <option value="">
                {cut.inputHint ? `Unmatched: ${cut.inputHint}` : 'Assign video…'}
              </option>
            )}
            {source && !sourcePickerOptions.some((o) => o.id === source.id) && (
              <option value={source.id}>{source.name}</option>
            )}
            {sourcePickerOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}

        <span className="font-mono-tabular text-xs font-bold text-[#141414] shrink-0">
          {validation.totalDuration > 0 ? formatDurationHuman(validation.totalDuration) : '--'}
        </span>

        <button
          type="button"
          onClick={() => onDuplicateCut(cut)}
          aria-label={`Duplicate ${cut.name}`}
          className="inline-flex min-h-[30px] min-w-[30px] items-center justify-center rounded-full border border-[var(--border-hairline)] bg-white text-[#5C5954] hover:text-[#141414]"
        >
          <Copy className="h-3 w-3" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onRemoveCut(cut.id)}
          aria-label={`Remove ${cut.name}`}
          className="inline-flex min-h-[30px] min-w-[30px] items-center justify-center rounded-full border border-[var(--border-hairline)] bg-white text-[#5C5954] hover:text-[#B42318]"
        >
          <Trash2 className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>

      {/* Segments (start -> end) */}
      <div
        className="mt-2 flex flex-wrap items-end justify-between gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="space-y-1.5">
          {cut.segments.map((seg, segIdx) => (
            <div key={seg.id} className="flex flex-wrap items-center gap-1.5">
              {cut.segments.length > 1 && (
                <span className="font-mono-tabular text-[11px] text-[#78746E]">
                  #{segIdx + 1}
                </span>
              )}
              <input
                type="text"
                value={seg.startText}
                onFocus={() => onClickCutRow(cut)}
                onChange={(e) =>
                  onUpdateSegment(cut.id, seg.id, 'startText', e.target.value)
                }
                aria-label={`Start time for ${cut.name}`}
                className="font-mono-tabular min-h-[30px] w-[104px] rounded-full border border-[var(--border-hairline)] bg-white px-2.5 text-xs text-[#141414]"
              />
              <span className="text-xs text-[#78746E]">→</span>
              <input
                type="text"
                value={seg.endText}
                onFocus={() => onClickCutRow(cut)}
                onChange={(e) =>
                  onUpdateSegment(cut.id, seg.id, 'endText', e.target.value)
                }
                aria-label={`End time for ${cut.name}`}
                className="font-mono-tabular min-h-[30px] w-[104px] rounded-full border border-[var(--border-hairline)] bg-white px-2.5 text-xs text-[#141414]"
              />
              {cut.segments.length > 1 && (
                <button
                  type="button"
                  onClick={() => onRemoveSegmentFromCut(cut.id, seg.id)}
                  aria-label="Remove segment"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-white text-[#78746E] hover:text-[#B42318]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => onAddSegmentToCut(cut.id)}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C24515] hover:underline"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>Add segment</span>
          </button>
        </div>

        {cut.matchReason && cut.matchStatus === 'matched' && (
          <span className="text-[11px] font-medium text-[#136F3E]">{cut.matchReason}</span>
        )}
      </div>

      {hasErrors && (
        <ul className="mt-2 space-y-1 border-t border-[#B42318]/20 pt-2">
          {validation.errors.map((errMsg, errIdx) => (
            <li
              key={errIdx}
              className="flex items-start gap-1.5 text-xs font-medium text-[#B42318]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{errMsg}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface InlineVideoPreviewProps {
  source: SourceVideo;
  onFocusInMainPreview: () => void;
}

function InlineCardPreview({ source, onFocusInMainPreview }: InlineVideoPreviewProps) {
  const playable = Boolean(source.objectUrl && source.browserPlayable !== false);
  return (
    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[#141414] p-3 text-white space-y-2">
      <div className="flex items-center justify-between gap-2 text-[11px] text-[#D8D3CA]">
        <span className="truncate font-semibold">{source.name}</span>
        <button
          type="button"
          onClick={onFocusInMainPreview}
          className="rounded-full bg-white/15 px-2.5 py-0.5 font-semibold text-white hover:bg-white/25"
        >
          Send to scrub player
        </button>
      </div>
      {playable ? (
        <video
          src={source.objectUrl}
          controls
          playsInline
          className="aspect-video max-h-[210px] w-full rounded-xl bg-black object-contain"
        />
      ) : (
        <div
          className="flex aspect-video max-h-[180px] flex-col items-center justify-center rounded-xl text-center"
          style={{
            background: `radial-gradient(circle at 35% 35%, hsl(${source.previewHue ?? 24}, 38%, 22%), #141414 75%)`,
          }}
        >
          <FileVideo className="h-6 w-6 text-[#F26B35]" aria-hidden="true" />
          <div className="font-mono-tabular mt-1.5 text-xs font-bold">
            {source.width ?? 1920}×{source.height ?? 1080} ·{' '}
            {source.duration ? formatDurationHuman(source.duration) : '--'}
          </div>
          <div className="mt-0.5 text-[11px] text-[#A8A39B]">Desktop frame proxy</div>
        </div>
      )}
    </div>
  );
}

interface MeasuredCardWrapperProps {
  sourceId: string;
  top: number;
  onMeasure: (sourceId: string, height: number) => void;
  children: React.ReactNode;
}

function MeasuredVirtualCard({
  sourceId,
  top,
  onMeasure,
  children,
}: MeasuredCardWrapperProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) onMeasure(sourceId, Math.ceil(h));
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [sourceId, onMeasure]);

  return (
    <div
      ref={ref}
      style={{
        position: 'absolute',
        top,
        left: 0,
        right: 0,
        paddingBottom: 10,
      }}
    >
      {children}
    </div>
  );
}

export function StepCuts({
  selectionMode,
  selectedSources,
  allSources,
  focusedSource,
  onFocusSource,
  videoRef,
  isPlaying,
  onPlayingChange,
  currentTime,
  onTimeChange,
  duration,
  onDurationDetected,
  draftStart,
  draftEnd,
  draftName,
  draftError,
  onDraftNameChange,
  onSetDraftRange,
  onSeek,
  onTogglePlayPause,
  onNudge,
  onSetStartHere,
  onSetEndHere,
  onAddManualCut,
  onQuickAddRowCut,
  onAddPastedItemsToSource,
  pasteText,
  onPasteTextChange,
  parsedInput,
  onApplyParsedCuts,
  selectedSrtIds,
  onToggleSrtCue,
  onClearSrtSelection,
  srtSelectionBounds,
  srtCutName,
  onSrtCutNameChange,
  onAddCutFromSrt,
  exampleJson,
  exampleLines,
  exampleSrt,
  cuts,
  evaluatedCuts,
  blockedCount,
  blockedSummary,
  selectedCutIds,
  activeCutId,
  onToggleCutSelection,
  onSelectAllFilteredCuts,
  onClearCutSelection,
  onDeleteSelectedCuts,
  onClearAllCuts,
  onClickCutRow,
  onUpdateCut,
  onUpdateSegment,
  onAddSegmentToCut,
  onRemoveSegmentFromCut,
  onDuplicateCut,
  onRemoveCut,
  onAssignSourceFromPanel,
  onBack,
  onNext,
}: StepCutsProps) {
  // Per-video Type/Paste drafts keyed by sourceId
  const [cardDrafts, setCardDrafts] = useState<
    Record<string, { start: string; end: string; name: string; error?: string | null }>
  >({});

  // Single mode Type tab text fields synced with I/O / player draftStart & draftEnd
  const [singleStartText, setSingleStartText] = useState(() => formatTimecode(draftStart, true));
  const [singleEndText, setSingleEndText] = useState(() => formatTimecode(draftEnd, true));
  const [singleTypeError, setSingleTypeError] = useState<string | null>(null);
  const [singleExtrasOpen, setSingleExtrasOpen] = useState(false);

  useEffect(() => {
    setSingleStartText(formatTimecode(draftStart, true));
  }, [draftStart]);

  useEffect(() => {
    setSingleEndText(formatTimecode(draftEnd, true));
  }, [draftEnd]);

  // Card expansion & inline preview states (Multiple: expanded by default; Bulk: collapsed by default)
  const [multipleCollapsedIds, setMultipleCollapsedIds] = useState<Set<string>>(() => new Set());
  const [inlinePreviewIds, setInlinePreviewIds] = useState<Set<string>>(() => new Set());
  const [bulkExpandedIds, setBulkExpandedIds] = useState<Set<string>>(() => new Set());
  const [bulkPreviewOpen, setBulkPreviewOpen] = useState(false);

  // Bulk & group filtering
  const [bulkSearch, setBulkSearch] = useState('');
  const [onlyWithCuts, setOnlyWithCuts] = useState(false);

  // Bulk dynamic virtualization state
  const bulkScrollRef = useRef<HTMLDivElement | null>(null);
  const [bulkScrollTop, setBulkScrollTop] = useState(0);
  const measuredHeightsRef = useRef<Map<string, number>>(new Map());
  const [measureVersion, setMeasureVersion] = useState(0);

  const selectedSourceMap = useMemo(() => {
    const m = new Map<string, SourceVideo>();
    for (const s of selectedSources) m.set(s.id, s);
    return m;
  }, [selectedSources]);

  const allSourceMap = useMemo(() => {
    const m = new Map<string, SourceVideo>();
    for (const s of allSources) m.set(s.id, s);
    return m;
  }, [allSources]);

  // Group evaluated cuts by sourceVideoId vs Unassigned
  const { cutsBySource, unassignedItems } = useMemo(() => {
    const map = new Map<string, EvaluatedCutItem[]>();
    const unassigned: EvaluatedCutItem[] = [];

    for (const item of evaluatedCuts) {
      const sid = item.cut.sourceVideoId;
      const isUnassigned =
        !sid ||
        item.cut.matchStatus === 'missing' ||
        item.cut.matchStatus === 'ambiguous' ||
        !allSourceMap.has(sid);
      if (isUnassigned) {
        unassigned.push(item);
      } else {
        const list = map.get(sid);
        if (list) list.push(item);
        else map.set(sid, [item]);
      }
    }

    return { cutsBySource: map, unassignedItems: unassigned };
  }, [evaluatedCuts, allSourceMap]);

  // Extra sources that already hold cuts even if temporarily deselected
  const orphanAssignedSources = useMemo(() => {
    const extras: SourceVideo[] = [];
    for (const [sid] of cutsBySource.entries()) {
      if (!selectedSourceMap.has(sid)) {
        const found = allSourceMap.get(sid);
        if (found) extras.push(found);
      }
    }
    return extras;
  }, [cutsBySource, selectedSourceMap, allSourceMap]);

  const groupedSources = useMemo(
    () => [...selectedSources, ...orphanAssignedSources],
    [selectedSources, orphanAssignedSources],
  );

  const videosWithCutsCount = useMemo(() => {
    let n = 0;
    for (const s of groupedSources) {
      if ((cutsBySource.get(s.id)?.length ?? 0) > 0) n++;
    }
    return n;
  }, [groupedSources, cutsBySource]);

  const filteredBulkVideos = useMemo(() => {
    const q = bulkSearch.trim().toLowerCase();
    return groupedSources.filter((src) => {
      if (onlyWithCuts && (cutsBySource.get(src.id)?.length ?? 0) === 0) return false;
      if (!q) return true;
      return src.name.toLowerCase().includes(q) || src.relativePath.toLowerCase().includes(q);
    });
  }, [groupedSources, bulkSearch, onlyWithCuts, cutsBySource]);

  const handleMeasureCard = useCallback((sourceId: string, height: number) => {
    const prev = measuredHeightsRef.current.get(sourceId);
    if (prev !== height) {
      measuredHeightsRef.current.set(sourceId, height);
      setMeasureVersion((v) => v + 1);
    }
  }, []);

  // Compute virtual offsets for Bulk mode
  const bulkOffsets = useMemo(() => {
    const offsets = new Float64Array(filteredBulkVideos.length + 1);
    let acc = 0;
    for (let i = 0; i < filteredBulkVideos.length; i++) {
      offsets[i] = acc;
      const src = filteredBulkVideos[i];
      const measured = measuredHeightsRef.current.get(src.id);
      if (measured && measured > 0) {
        acc += measured;
      } else {
        const isExpanded = bulkExpandedIds.has(src.id);
        const cLen = cutsBySource.get(src.id)?.length ?? 0;
        acc += isExpanded ? 310 + cLen * 92 : BULK_COLLAPSED_HEIGHT;
      }
    }
    offsets[filteredBulkVideos.length] = acc;
    return offsets;
    // measureVersion forces recompute when ResizeObserver detects height adjustments
  }, [filteredBulkVideos, bulkExpandedIds, cutsBySource, measureVersion]);

  const bulkTotalHeight = bulkOffsets[filteredBulkVideos.length] || 0;

  const { bulkStartIdx, bulkEndIdx } = useMemo(() => {
    const count = filteredBulkVideos.length;
    if (count === 0) return { bulkStartIdx: 0, bulkEndIdx: -1 };
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (bulkOffsets[mid + 1] <= bulkScrollTop) lo = mid + 1;
      else hi = mid;
    }
    const startIdx = Math.max(0, lo - BULK_OVERSCAN);
    const limitBottom = bulkScrollTop + BULK_LIST_HEIGHT;
    let end = lo;
    while (end < count && bulkOffsets[end] < limitBottom) {
      end++;
    }
    return {
      bulkStartIdx: startIdx,
      bulkEndIdx: Math.min(count - 1, end + BULK_OVERSCAN),
    };
  }, [filteredBulkVideos.length, bulkOffsets, bulkScrollTop]);

  const sourcePickerOptions = useMemo(() => {
    const pool = selectedSources.length > 0 ? selectedSources : allSources;
    if (pool.length <= 80) return pool;
    return pool.slice(0, 80);
  }, [selectedSources, allSources]);

  const selectedCutsSet = useMemo(() => new Set(selectedCutIds), [selectedCutIds]);
  const srtCues: SrtCue[] = parsedInput.kind === 'srt' ? parsedInput.cues : [];

  const getCardDraft = (src: SourceVideo) =>
    cardDrafts[src.id] ?? {
      start: '00:00:00',
      end: formatTimecode(
        src.duration && src.duration > 0 ? Math.min(10, Math.max(2, src.duration / 3)) : 8,
        false,
      ),
      name: '',
      error: null,
    };

  const updateCardDraft = (
    src: SourceVideo,
    patch: Partial<{ start: string; end: string; name: string; error?: string | null }>,
  ) => {
    const cur = getCardDraft(src);
    setCardDrafts((prev) => ({
      ...prev,
      [src.id]: { ...cur, ...patch, error: patch.error !== undefined ? patch.error : null },
    }));
  };

  const handleSubmitCardTyped = (src: SourceVideo) => {
    const d = getCardDraft(src);
    if (src.status === 'unreadable') {
      updateCardDraft(src, { error: 'Source file is unreadable.' });
      return;
    }
    const s = parseTimestamp(d.start);
    const e = parseTimestamp(d.end);
    if (s === null || e === null) {
      updateCardDraft(src, { error: 'Enter valid start and end timestamps.' });
      return;
    }
    if (e <= s) {
      updateCardDraft(src, { error: 'End time must be after start time.' });
      return;
    }
    if (src.duration && src.duration > 0 && e > src.duration + 0.1) {
      updateCardDraft(src, { error: 'End time exceeds video duration.' });
      return;
    }
    onQuickAddRowCut(src, s, e, d.name);
    updateCardDraft(src, { name: '', error: null });
  };

  const handleSubmitSingleTyped = () => {
    const target = selectedSources[0] ?? focusedSource;
    if (!target) {
      setSingleTypeError('Select a video first.');
      return;
    }
    if (target.status === 'unreadable') {
      setSingleTypeError('Source file is unreadable.');
      return;
    }
    const s = parseTimestamp(singleStartText);
    const e = parseTimestamp(singleEndText);
    if (s === null || e === null) {
      setSingleTypeError('Enter valid start and end timestamps.');
      return;
    }
    if (e <= s) {
      setSingleTypeError('End time must be after start time.');
      return;
    }
    if (duration > 0 && e > duration + 0.1) {
      setSingleTypeError(`End exceeds video length (${formatTimecode(duration, false)}).`);
      return;
    }
    setSingleTypeError(null);
    onSetDraftRange(s, e);
    onQuickAddRowCut(target, s, e, draftName);
    onDraftNameChange('');
  };

  const handleRowClickWithPreview = (cut: EditableCut) => {
    onClickCutRow(cut);
    if (selectionMode === 'bulk') {
      setBulkPreviewOpen(true);
    }
  };

  const renderGlobalSmartPasteBox = () => (
    <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor="cuts-smart-paste"
          className="font-display text-base font-bold text-[#141414]"
        >
          Global cuts import
        </label>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#78746E]">
          <span>Examples:</span>
          <button
            type="button"
            onClick={() => onPasteTextChange(exampleJson)}
            className="font-semibold text-[#C24515] hover:underline"
          >
            Multi-file JSON
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onPasteTextChange(exampleLines)}
            className="font-medium text-[#141414] hover:underline"
          >
            Lines
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onPasteTextChange(exampleSrt)}
            className="font-medium text-[#141414] hover:underline"
          >
            SRT
          </button>
          {pasteText && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => onPasteTextChange('')}
                className="text-[#5C5954] hover:text-[#141414]"
              >
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      <p className="mt-0.5 text-xs text-[#5C5954]">
        Paste multi-file JSON with <code className="font-mono-tabular">&ldquo;input&rdquo;</code> keys (matched across your {selectedSources.length.toLocaleString()} selected videos), plain lines, or SRT subtitle text.
      </p>

      <textarea
        id="cuts-smart-paste"
        rows={4}
        value={pasteText}
        onChange={(e) => onPasteTextChange(e.target.value)}
        placeholder={`Paste multi-file JSON, "00:01:10 - 00:01:55 name" lines, or SRT text…`}
        className="font-mono-tabular mt-3 w-full rounded-2xl border border-[var(--border-hairline)] bg-[#F6F4F0] p-3.5 text-xs leading-relaxed text-[#141414] placeholder-[#78746E] focus:border-[#141414] focus:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
      />

      {parsedInput.kind === 'error' && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl bg-[#FCECEC] px-3.5 py-2.5 text-xs text-[#B42318]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{parsedInput.message}</span>
        </div>
      )}

      {(parsedInput.kind === 'json' || parsedInput.kind === 'lines') && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#5C5954]">
            Detected:{' '}
            <span className="font-semibold text-[#C24515]">{parsedInput.detectedLabel}</span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onApplyParsedCuts('append')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#141414] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#2A2A2A]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add cuts</span>
            </button>
            {cuts.length > 0 && (
              <button
                type="button"
                onClick={() => onApplyParsedCuts('replace')}
                className="inline-flex min-h-[38px] items-center rounded-full border border-[var(--border-hairline)] bg-white px-3.5 py-1.5 text-xs font-medium text-[#141414] hover:bg-[#F6F4F0]"
              >
                Replace all
              </button>
            )}
          </div>
        </div>
      )}

      {parsedInput.kind === 'srt' && (
        <div className="mt-3 space-y-3 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-[#5C5954]">
              Detected:{' '}
              <span className="font-semibold text-[#C24515]">{parsedInput.detectedLabel}</span>
            </span>
            {selectedSrtIds.length > 0 && (
              <button
                type="button"
                onClick={onClearSrtSelection}
                className="text-xs font-medium text-[#5C5954] hover:text-[#141414]"
              >
                Clear selection
              </button>
            )}
          </div>

          <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
            {srtCues.map((cue, idx) => {
              const selected = selectedSrtIds.includes(cue.id);
              return (
                <button
                  key={cue.id}
                  type="button"
                  onClick={(e) => onToggleSrtCue(cue, idx, e.shiftKey)}
                  aria-pressed={selected}
                  className={`flex w-full items-start gap-2.5 rounded-2xl border px-3 py-2 text-left text-xs transition-colors ${
                    selected
                      ? 'border-[#141414] bg-[#FFF1EB] text-[#141414]'
                      : 'border-[var(--border-hairline)] bg-[#F6F4F0] text-[#141414] hover:border-[#B8B2A8]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-[#141414] bg-[#141414] text-white'
                        : 'border-[#B8B2A8] bg-white'
                    }`}
                  >
                    {selected && <Check className="h-2.5 w-2.5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-mono-tabular text-[11px] text-[#78746E]">
                      #{cue.index} · {cue.startRaw} → {cue.endRaw}
                    </div>
                    <div className="mt-0.5 leading-snug">{cue.text}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {srtSelectionBounds && (
            <div className="space-y-2 rounded-2xl bg-[#F6F4F0] p-3">
              <div className="font-mono-tabular flex items-center justify-between text-xs text-[#141414]">
                <span className="font-semibold">
                  {srtSelectionBounds.count}{' '}
                  {srtSelectionBounds.count === 1 ? 'line' : 'lines'}
                </span>
                <span>
                  {formatTimecode(srtSelectionBounds.start, true)} →{' '}
                  {formatTimecode(srtSelectionBounds.end, true)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={srtCutName}
                  onChange={(e) => onSrtCutNameChange(e.target.value)}
                  placeholder={srtSelectionBounds.suggestedName}
                  aria-label="Cut name for subtitle lines"
                  className="min-h-[36px] flex-1 rounded-full border border-[var(--border-hairline)] bg-white px-3.5 text-xs text-[#141414]"
                />
                <button
                  type="button"
                  onClick={onAddCutFromSrt}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#141414] px-4 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#2A2A2A]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add cut</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const renderUnassignedCard = () => {
    if (unassignedItems.length === 0) return null;
    return (
      <div
        data-testid="unassigned-cuts-card"
        className="rounded-3xl border-2 border-[#F26B35]/60 bg-[#FFF8F5] p-5 shadow-[var(--shadow-card)] space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-[#141414]">
              Unassigned ({unassignedItems.length})
            </h2>
            <p className="mt-0.5 text-xs text-[#5C5954]">
              Cuts that did not match a video automatically. Confirm below or pick a source per row.
            </p>
          </div>
          <span className="font-mono-tabular rounded-full bg-[#FCECEC] px-3 py-1 text-xs font-semibold text-[#B42318]">
            Needs assignment
          </span>
        </div>

        <NeedsAttentionPanel
          cuts={cuts}
          sources={selectedSources.length > 0 ? selectedSources : allSources}
          onAssignSourceToCut={onAssignSourceFromPanel}
        />

        <div className="space-y-2">
          {unassignedItems.map((item, idx) => (
            <CutRowItem
              key={item.cut.id}
              item={item}
              indexInGroup={idx}
              isSelected={selectedCutsSet.has(item.cut.id)}
              isFocused={activeCutId === item.cut.id}
              allowSourceReassign
              sourcePickerOptions={sourcePickerOptions}
              onToggleCutSelection={onToggleCutSelection}
              onClickCutRow={handleRowClickWithPreview}
              onUpdateCut={onUpdateCut}
              onUpdateSegment={onUpdateSegment}
              onAddSegmentToCut={onAddSegmentToCut}
              onRemoveSegmentFromCut={onRemoveSegmentFromCut}
              onDuplicateCut={onDuplicateCut}
              onRemoveCut={onRemoveCut}
            />
          ))}
        </div>
      </div>
    );
  };

  const renderBulkActionsToolbar = () => (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[var(--border-hairline)] bg-white px-5 py-3.5 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-display text-sm font-bold text-[#141414]">
          All cuts ({cuts.length})
        </span>
        <span className="font-mono-tabular text-[#5C5954]">
          {cuts.length - blockedCount} valid
          {blockedCount > 0 && (
            <span className="ml-2 font-semibold text-[#B42318]">· {blockedCount} blocked</span>
          )}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {selectedCutIds.length > 0 && (
          <>
            <span className="font-mono-tabular rounded-full bg-[#F6F4F0] px-3 py-1 text-xs font-bold text-[#141414]">
              {selectedCutIds.length} selected
            </span>
            <button
              type="button"
              onClick={onClearCutSelection}
              className="rounded-full border border-[var(--border-hairline)] bg-white px-3 py-1 text-xs font-medium text-[#5C5954] hover:text-[#141414]"
            >
              Deselect
            </button>
            <button
              type="button"
              onClick={onDeleteSelectedCuts}
              className="rounded-full bg-[#B42318] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#912018]"
            >
              Delete selected
            </button>
          </>
        )}

        {cuts.length > 0 && (
          <>
            <button
              type="button"
              onClick={() =>
                selectedCutIds.length === evaluatedCuts.length && evaluatedCuts.length > 0
                  ? onClearCutSelection()
                  : onSelectAllFilteredCuts(evaluatedCuts.map((e) => e.cut.id))
              }
              className="rounded-full border border-[var(--border-hairline)] px-3 py-1 text-xs font-medium text-[#141414] hover:bg-[#F6F4F0]"
            >
              {selectedCutIds.length === evaluatedCuts.length && evaluatedCuts.length > 0
                ? 'Deselect all cuts'
                : 'Select all cuts'}
            </button>
            <button
              type="button"
              onClick={onClearAllCuts}
              className="rounded-full px-3 py-1 text-xs font-medium text-[#5C5954] hover:bg-[#FCECEC] hover:text-[#B42318]"
            >
              Clear all cuts
            </button>
          </>
        )}
      </div>
    </div>
  );

  const renderVideoGroupCard = (
    src: SourceVideo,
    options: {
      expanded: boolean;
      onToggleExpand: () => void;
      showPreviewToggle: boolean;
    },
  ) => {
    const videoCuts = cutsBySource.get(src.id) ?? [];
    const cardDraft = getCardDraft(src);
    const previewOpen = inlinePreviewIds.has(src.id);
    const blockedHere = videoCuts.filter((v) => !v.validation.valid).length;
    const isSelectedOutsidePool = !selectedSourceMap.has(src.id);

    return (
      <div
        data-testid={`video-cuts-card-${src.id}`}
        className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-card)] overflow-hidden"
      >
        {/* Video Card Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <button
            type="button"
            onClick={options.onToggleExpand}
            aria-expanded={options.expanded}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F6F4F0] text-[#5C5954]">
              <FileVideo className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate text-sm font-bold text-[#141414]">{src.name}</span>
                {isSelectedOutsidePool && (
                  <span className="rounded-full bg-[#EFECE6] px-2 py-0.5 text-[10px] font-semibold text-[#5C5954]">
                    Has staged cuts
                  </span>
                )}
              </div>
              <div className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#5C5954]">
                <span>{src.duration ? formatDurationHuman(src.duration) : '--'}</span>
                <span>·</span>
                <span>
                  {src.width ?? '--'}×{src.height ?? '--'}
                </span>
                {src.status === 'unreadable' && (
                  <span className="font-semibold text-[#B42318]">· Unreadable</span>
                )}
              </div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`font-mono-tabular rounded-full px-3 py-1 text-xs font-semibold ${
                blockedHere > 0
                  ? 'bg-[#FCECEC] text-[#B42318]'
                  : videoCuts.length > 0
                    ? 'bg-[#FFF1EB] text-[#C24515]'
                    : 'bg-[#F6F4F0] text-[#5C5954]'
              }`}
            >
              {videoCuts.length} {videoCuts.length === 1 ? 'cut' : 'cuts'}
              {blockedHere > 0 ? ` (${blockedHere} blocked)` : ''}
            </span>

            {options.showPreviewToggle && (
              <button
                type="button"
                onClick={() => {
                  setInlinePreviewIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(src.id)) next.delete(src.id);
                    else next.add(src.id);
                    return next;
                  });
                  onFocusSource(src.id);
                }}
                aria-pressed={previewOpen}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors ${
                  previewOpen
                    ? 'border-[#141414] bg-[#141414] text-white'
                    : 'border-[var(--border-hairline)] bg-[#F6F4F0] text-[#141414] hover:border-[#141414]'
                }`}
              >
                {previewOpen ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Hide preview</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Preview</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={options.onToggleExpand}
              aria-label={options.expanded ? `Collapse ${src.name}` : `Expand ${src.name}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-white text-[#5C5954] hover:text-[#141414]"
            >
              {options.expanded ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Expandable Body: Inline Preview (optional) -> Type/Paste Tabs -> Cuts Underneath */}
        {options.expanded && (
          <div className="border-t border-[var(--border-hairline)] bg-[#FAF9F6] p-4 space-y-4">
            {previewOpen && (
              <InlineCardPreview
                source={src}
                onFocusInMainPreview={() => {
                  onFocusSource(src.id);
                  if (selectionMode === 'bulk') setBulkPreviewOpen(true);
                }}
              />
            )}

            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[#F6F4F0] p-3.5">
              <VideoCutsEntryTabs
                compact
                videoName={src.name}
                videoDuration={src.duration}
                startText={cardDraft.start}
                endText={cardDraft.end}
                nameText={cardDraft.name}
                onStartTextChange={(v) => updateCardDraft(src, { start: v })}
                onEndTextChange={(v) => updateCardDraft(src, { end: v })}
                onNameTextChange={(v) => updateCardDraft(src, { name: v })}
                typeError={cardDraft.error}
                onSubmitTyped={() => handleSubmitCardTyped(src)}
                primaryTypeLabel="Add"
                onAddPastedItems={(items) => onAddPastedItemsToSource(src, items)}
                disabled={src.status === 'unreadable'}
              />
            </div>

            {videoCuts.length === 0 ? (
              <p className="py-1 text-center text-xs text-[#78746E]">
                No cuts for {src.name} yet — add timestamps above or paste into Global cuts import.
              </p>
            ) : (
              <div className="space-y-2">
                {videoCuts.map((item, idx) => (
                  <CutRowItem
                    key={item.cut.id}
                    item={item}
                    indexInGroup={idx}
                    isSelected={selectedCutsSet.has(item.cut.id)}
                    isFocused={activeCutId === item.cut.id}
                    onToggleCutSelection={onToggleCutSelection}
                    onClickCutRow={handleRowClickWithPreview}
                    onUpdateCut={onUpdateCut}
                    onUpdateSegment={onUpdateSegment}
                    onAddSegmentToCut={onAddSegmentToCut}
                    onRemoveSegmentFromCut={onRemoveSegmentFromCut}
                    onDuplicateCut={onDuplicateCut}
                    onRemoveCut={onRemoveCut}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // Determine the single video target when selectionMode === 'single'
  const singleSource = selectedSources[0] ?? focusedSource;
  const singleVideoCuts = singleSource ? (cutsBySource.get(singleSource.id) ?? []) : [];

  return (
    <div className="space-y-6">
      {/* ===================================================================== */}
      {/* SINGLE VIDEO MODE (1 video selected)                                  */}
      {/* ===================================================================== */}
      {selectionMode === 'single' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            {/* Large Scrub Player */}
            <div className="lg:col-span-7">
              <UnifiedPreviewPlayer
                source={singleSource}
                videoRef={videoRef}
                isPlaying={isPlaying}
                onPlayingChange={onPlayingChange}
                currentTime={currentTime}
                onTimeChange={onTimeChange}
                duration={duration}
                onDurationDetected={onDurationDetected}
                draftStart={draftStart}
                draftEnd={draftEnd}
                draftName={draftName}
                draftError={draftError}
                onDraftNameChange={onDraftNameChange}
                onSeek={onSeek}
                onTogglePlayPause={onTogglePlayPause}
                onNudge={onNudge}
                onSetStartHere={onSetStartHere}
                onSetEndHere={onSetEndHere}
                onAddCut={onAddManualCut}
                large
              />
            </div>

            {/* Type / Paste Tabs beside preview */}
            <div className="lg:col-span-5 space-y-5">
              {singleSource && (
                <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] space-y-4">
                  <div>
                    <h2 className="font-display text-base font-bold text-[#141414]">
                      Add cuts for {singleSource.name}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#5C5954]">
                      Type timestamps (synced with I / O keys) or paste JSON / plain lines for this clip.
                    </p>
                  </div>

                  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[#F6F4F0] p-4">
                    <VideoCutsEntryTabs
                      videoName={singleSource.name}
                      videoDuration={duration > 0 ? duration : singleSource.duration}
                      currentTime={currentTime}
                      startText={singleStartText}
                      endText={singleEndText}
                      nameText={draftName}
                      onStartTextChange={(v) => {
                        setSingleStartText(v);
                        setSingleTypeError(null);
                        const parsed = parseTimestamp(v);
                        if (parsed !== null && parsed < draftEnd) {
                          onSetDraftRange(parsed, draftEnd);
                        }
                      }}
                      onEndTextChange={(v) => {
                        setSingleEndText(v);
                        setSingleTypeError(null);
                        const parsed = parseTimestamp(v);
                        if (parsed !== null && parsed > draftStart) {
                          onSetDraftRange(draftStart, parsed);
                        }
                      }}
                      onNameTextChange={onDraftNameChange}
                      typeError={singleTypeError}
                      onSubmitTyped={handleSubmitSingleTyped}
                      primaryTypeLabel="Add cut"
                      onAddPastedItems={(items) => onAddPastedItemsToSource(singleSource, items)}
                      disabled={singleSource.status === 'unreadable'}
                    />
                  </div>
                </div>
              )}

              {/* Optional SRT / Multi-File Smart Import Accordion */}
              <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-card)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setSingleExtrasOpen((o) => !o)}
                  aria-expanded={singleExtrasOpen}
                  className="flex w-full items-center justify-between px-5 py-3.5 text-left text-xs font-semibold text-[#141414] hover:bg-[#F9F8F6]"
                >
                  <span>Import SRT subtitles or multi-file JSON</span>
                  {singleExtrasOpen ? (
                    <ChevronUp className="h-4 w-4 text-[#5C5954]" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-[#5C5954]" aria-hidden="true" />
                  )}
                </button>
                {singleExtrasOpen && (
                  <div className="border-t border-[var(--border-hairline)] p-4">
                    {renderGlobalSmartPasteBox()}
                  </div>
                )}
              </div>
            </div>
          </div>

          {renderUnassignedCard()}

          {/* Single Video's Cuts Directly Underneath */}
          <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <h2 className="font-display text-base font-bold text-[#141414]">
                  {singleSource ? `Cuts for ${singleSource.name}` : 'Cuts'} ({singleVideoCuts.length})
                </h2>
                <p className="font-mono-tabular mt-0.5 text-xs text-[#5C5954]">
                  {singleVideoCuts.length - singleVideoCuts.filter((c) => !c.validation.valid).length} valid
                  {blockedCount > 0 && (
                    <span className="ml-2 font-semibold text-[#B42318]">
                      · {blockedCount} blocked
                    </span>
                  )}
                </p>
              </div>

              {selectedCutIds.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClearCutSelection}
                    className="rounded-full border border-[var(--border-hairline)] px-3 py-1 text-xs font-medium text-[#5C5954]"
                  >
                    Deselect ({selectedCutIds.length})
                  </button>
                  <button
                    type="button"
                    onClick={onDeleteSelectedCuts}
                    className="rounded-full bg-[#B42318] px-3 py-1 text-xs font-semibold text-white"
                  >
                    Delete selected
                  </button>
                </div>
              )}
            </div>

            {singleVideoCuts.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#5C5954]">
                Mark cuts with <kbd className="font-mono-tabular font-semibold">I</kbd> /{' '}
                <kbd className="font-mono-tabular font-semibold">O</kbd>, or use the Type / Paste tabs beside the preview.
              </p>
            ) : (
              <div className="space-y-2">
                {singleVideoCuts.map((item, idx) => (
                  <CutRowItem
                    key={item.cut.id}
                    item={item}
                    indexInGroup={idx}
                    isSelected={selectedCutsSet.has(item.cut.id)}
                    isFocused={activeCutId === item.cut.id}
                    onToggleCutSelection={onToggleCutSelection}
                    onClickCutRow={handleRowClickWithPreview}
                    onUpdateCut={onUpdateCut}
                    onUpdateSegment={onUpdateSegment}
                    onAddSegmentToCut={onAddSegmentToCut}
                    onRemoveSegmentFromCut={onRemoveSegmentFromCut}
                    onDuplicateCut={onDuplicateCut}
                    onRemoveCut={onRemoveCut}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* MULTIPLE VIDEOS MODE (2 to bulkThreshold - 1 videos selected)         */}
      {/* ===================================================================== */}
      {selectionMode === 'multiple' && (
        <div className="space-y-5">
          {/* Top Row: Global Paste Box + Focus Scrub Preview */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-7 space-y-5">
              {renderGlobalSmartPasteBox()}
            </div>
            <div className="lg:col-span-5">
              <UnifiedPreviewPlayer
                source={focusedSource}
                videoRef={videoRef}
                isPlaying={isPlaying}
                onPlayingChange={onPlayingChange}
                currentTime={currentTime}
                onTimeChange={onTimeChange}
                duration={duration}
                onDurationDetected={onDurationDetected}
                draftStart={draftStart}
                draftEnd={draftEnd}
                draftName={draftName}
                draftError={draftError}
                onDraftNameChange={onDraftNameChange}
                onSeek={onSeek}
                onTogglePlayPause={onTogglePlayPause}
                onNudge={onNudge}
                onSetStartHere={onSetStartHere}
                onSetEndHere={onSetEndHere}
                onAddCut={onAddManualCut}
                large={false}
              />
            </div>
          </div>

          {renderUnassignedCard()}

          {renderBulkActionsToolbar()}

          {/* Per-video Grouped Cards (Expanded by default, inline preview toggle) */}
          <div className="space-y-4">
            {groupedSources.map((src) => {
              const expanded = !multipleCollapsedIds.has(src.id);
              return (
                <div key={src.id}>
                  {renderVideoGroupCard(src, {
                    expanded,
                    showPreviewToggle: true,
                    onToggleExpand: () =>
                      setMultipleCollapsedIds((prev) => {
                        const next = new Set(prev);
                        if (next.has(src.id)) next.delete(src.id);
                        else next.add(src.id);
                        return next;
                      }),
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* BULK MODE (bulkThreshold+ videos, e.g. 11+ to 2,400+): Virtualized     */}
      {/* ===================================================================== */}
      {selectionMode === 'bulk' && (
        <div className="space-y-5">
          {renderGlobalSmartPasteBox()}

          {/* Docked Expandable Preview Player (auto-opens when clicking any cut row) */}
          {(bulkPreviewOpen || activeCutId !== null) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-[#5C5954]">
                  Focused preview: <strong className="text-[#141414]">{focusedSource?.name ?? 'None'}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setBulkPreviewOpen(false)}
                  className="text-xs font-medium text-[#5C5954] hover:text-[#141414]"
                >
                  Hide scrub player
                </button>
              </div>
              {bulkPreviewOpen && (
                <UnifiedPreviewPlayer
                  source={focusedSource}
                  videoRef={videoRef}
                  isPlaying={isPlaying}
                  onPlayingChange={onPlayingChange}
                  currentTime={currentTime}
                  onTimeChange={onTimeChange}
                  duration={duration}
                  onDurationDetected={onDurationDetected}
                  draftStart={draftStart}
                  draftEnd={draftEnd}
                  draftName={draftName}
                  draftError={draftError}
                  onDraftNameChange={onDraftNameChange}
                  onSeek={onSeek}
                  onTogglePlayPause={onTogglePlayPause}
                  onNudge={onNudge}
                  onSetStartHere={onSetStartHere}
                  onSetEndHere={onSetEndHere}
                  onAddCut={onAddManualCut}
                  large={false}
                />
              )}
            </div>
          )}

          {renderUnassignedCard()}

          {renderBulkActionsToolbar()}

          {/* Bulk Controls: Search, Show Only Videos With Cuts, Expand/Collapse */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[var(--border-hairline)] bg-white px-5 py-3.5 shadow-[var(--shadow-card)]">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-64">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#78746E]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={bulkSearch}
                  onChange={(e) => {
                    setBulkSearch(e.target.value);
                    setBulkScrollTop(0);
                    if (bulkScrollRef.current) bulkScrollRef.current.scrollTop = 0;
                  }}
                  placeholder={`Search ${groupedSources.length.toLocaleString()} videos…`}
                  aria-label="Filter videos in bulk mode"
                  className="min-h-[36px] w-full rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] pl-8 pr-3 text-xs text-[#141414]"
                />
              </div>

              <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] px-3.5 text-xs font-semibold text-[#141414]">
                <input
                  type="checkbox"
                  checked={onlyWithCuts}
                  onChange={(e) => {
                    setOnlyWithCuts(e.target.checked);
                    setBulkScrollTop(0);
                    if (bulkScrollRef.current) bulkScrollRef.current.scrollTop = 0;
                  }}
                  className="h-3.5 w-3.5 accent-[#141414]"
                />
                <span>Show only videos with cuts ({videosWithCutsCount})</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono-tabular text-[#5C5954]">
                Showing {filteredBulkVideos.length.toLocaleString()} videos
              </span>
              {videosWithCutsCount > 0 && videosWithCutsCount <= 40 && (
                <button
                  type="button"
                  onClick={() => {
                    const next = new Set<string>();
                    for (const s of groupedSources) {
                      if ((cutsBySource.get(s.id)?.length ?? 0) > 0) next.add(s.id);
                    }
                    setBulkExpandedIds(next);
                  }}
                  className="rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] px-3 py-1 font-medium text-[#141414] hover:bg-[#EFECE6]"
                >
                  Expand with cuts
                </button>
              )}
              {bulkExpandedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkExpandedIds(new Set())}
                  className="rounded-full border border-[var(--border-hairline)] px-3 py-1 font-medium text-[#5C5954] hover:text-[#141414]"
                >
                  Collapse all
                </button>
              )}
            </div>
          </div>

          {/* Dynamic-Height Virtualized Container (collapsed by default) */}
          {filteredBulkVideos.length === 0 ? (
            <div className="rounded-3xl border border-[var(--border-hairline)] bg-white py-12 text-center text-sm text-[#5C5954] shadow-[var(--shadow-card)]">
              {onlyWithCuts
                ? 'No videos have staged cuts yet. Uncheck "Show only videos with cuts" or paste multi-file JSON above.'
                : 'No selected videos match your search filter.'}
            </div>
          ) : (
            <div
              ref={bulkScrollRef}
              onScroll={(e) => setBulkScrollTop(e.currentTarget.scrollTop)}
              data-testid="bulk-virtual-list"
              className="relative overflow-y-auto pr-1"
              style={{ height: BULK_LIST_HEIGHT }}
            >
              <div style={{ height: bulkTotalHeight, position: 'relative' }}>
                {bulkEndIdx >= bulkStartIdx &&
                  filteredBulkVideos.slice(bulkStartIdx, bulkEndIdx + 1).map((src, relIdx) => {
                    const absIdx = bulkStartIdx + relIdx;
                    const expanded = bulkExpandedIds.has(src.id);
                    return (
                      <MeasuredVirtualCard
                        key={src.id}
                        sourceId={src.id}
                        top={bulkOffsets[absIdx] ?? 0}
                        onMeasure={handleMeasureCard}
                      >
                        {renderVideoGroupCard(src, {
                          expanded,
                          showPreviewToggle: true,
                          onToggleExpand: () =>
                            setBulkExpandedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(src.id)) next.delete(src.id);
                              else next.add(src.id);
                              return next;
                            }),
                        })}
                      </MeasuredVirtualCard>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step Footer Navigation */}
      <div className="flex flex-col gap-3 rounded-3xl border border-[var(--border-hairline)] bg-white px-6 py-4 shadow-[var(--shadow-card)] sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] px-5 py-2 text-xs font-semibold text-[#141414] hover:bg-[#EFECE6]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back: Source</span>
        </button>

        {blockedSummary && (
          <div className="flex items-center gap-2 rounded-full bg-[#FFF1EB] px-4 py-1.5 text-xs font-semibold text-[#C24515]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{blockedSummary} (fix before queueing)</span>
          </div>
        )}

        <button
          type="button"
          onClick={onNext}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-[#141414] px-6 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2A2A2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
        >
          <span>Next: Output</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
