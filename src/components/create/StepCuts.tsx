import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  FileVideo,
  Layers,
  Plus,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SourceVideo } from '../../types/app';
import {
  DetectedCutsParseResult,
  EditableCut,
  JoinedClipDraft,
  SrtCue,
  TargetCutParseItem,
} from '../../utils/cutsParser';
import { SelectionMode } from '../../utils/selectionMode';
import { formatDurationHuman, formatTimecode, parseTimestamp } from '../../utils/time';
import { NeedsAttentionPanel } from '../NeedsAttentionPanel';
import Select from '../Select';
import { UnifiedPreviewPlayer } from '../UnifiedPreviewPlayer';
import { EvaluatedJoinedClipItem, JoinClipsComposer } from './JoinClipsComposer';
import { MergedSequencePreview, SequencePreviewPart } from './MergedSequencePreview';
import { GeneratedCutPayload, SmartGeneratorsPanel } from './SmartGeneratorsPanel';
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
  exampleJoinJson: string;
  exampleLines: string;
  exampleSrt: string;
  cuts: EditableCut[];
  evaluatedCuts: EvaluatedCutItem[];
  cutOverlapWarnings: Map<string, string[]>;
  outputCombineMode: 'separate' | 'merge';
  onChangeOutputCombineMode: (mode: 'separate' | 'merge') => void;
  mergedReelName: string;
  onChangeMergedReelName: (name: string) => void;
  canUndo: boolean;
  undoLabel: string | null;
  onUndo: () => void;
  onAddGeneratedCuts: (payloads: GeneratedCutPayload[], summaryMessage: string) => void;
  joinedClips: EvaluatedJoinedClipItem[];
  onCreateJoinedClip: () => void;
  onUpdateJoinedClipName: (clipId: string, name: string) => void;
  onDuplicateJoinedClip: (clipId: string) => void;
  onRemoveJoinedClip: (clipId: string) => void;
  onAddJoinedPart: (clipId: string, fullVideo?: boolean) => void;
  onUpdateJoinedPart: (
    clipId: string,
    partId: string,
    patch: Partial<JoinedClipDraft['parts'][number]>,
  ) => void;
  onMoveJoinedPart: (clipId: string, partId: string, direction: -1 | 1) => void;
  onDuplicateJoinedPart: (clipId: string, partId: string) => void;
  onRemoveJoinedPart: (clipId: string, partId: string) => void;
  onAssignSourceToJoinedPart: (
    joinedClipId: string,
    partId: string,
    sourceId: string,
    applyAllSameHint: boolean,
  ) => void;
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
  onMoveCut: (cutId: string, direction: -1 | 1) => void;
  onUpdateSegment: (
    cutId: string,
    segId: string,
    field: 'startText' | 'endText',
    value: string,
  ) => void;
  onAddSegmentToCut: (cutId: string) => void;
  onMoveSegmentInCut: (cutId: string, segId: string, direction: -1 | 1) => void;
  onRemoveSegmentFromCut: (cutId: string, segId: string) => void;
  onDuplicateCut: (cut: EditableCut) => void;
  onRemoveCut: (cutId: string) => void;
  onAssignSourceFromPanel: (
    sampleCutId: string,
    sourceId: string,
    applyAllSameHint: boolean,
  ) => void;
  onEnsureProxy?: (sourceId: string) => void;
  onCancelProxy?: (sourceId: string) => void;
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
  overlapWarnings?: string[];
  showOrderControls?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  allowSourceReassign?: boolean;
  sourcePickerOptions?: SourceVideo[];
  onToggleCutSelection: (id: string) => void;
  onClickCutRow: (cut: EditableCut) => void;
  onUpdateCut: (cutId: string, patch: Partial<EditableCut>) => void;
  onMoveCut?: (cutId: string, direction: -1 | 1) => void;
  onUpdateSegment: (
    cutId: string,
    segId: string,
    field: 'startText' | 'endText',
    value: string,
  ) => void;
  onAddSegmentToCut: (cutId: string) => void;
  onMoveSegmentInCut?: (cutId: string, segId: string, direction: -1 | 1) => void;
  onRemoveSegmentFromCut: (cutId: string, segId: string) => void;
  onDuplicateCut: (cut: EditableCut) => void;
  onRemoveCut: (cutId: string) => void;
}

function CutRowItem({
  item,
  indexInGroup,
  isSelected,
  isFocused,
  overlapWarnings = [],
  showOrderControls = false,
  canMoveUp = false,
  canMoveDown = false,
  allowSourceReassign = false,
  sourcePickerOptions = [],
  onToggleCutSelection,
  onClickCutRow,
  onUpdateCut,
  onMoveCut,
  onUpdateSegment,
  onAddSegmentToCut,
  onMoveSegmentInCut,
  onRemoveSegmentFromCut,
  onDuplicateCut,
  onRemoveCut,
}: CutRowItemProps) {
  const { cut, source, validation } = item;
  const hasErrors = !validation.valid;

  return (
    <div
      onClick={() => onClickCutRow(cut)}
      className={`cursor-pointer overflow-x-hidden rounded-2xl border p-3 transition-colors ${
        hasErrors
          ? 'border-[var(--status-err-text)]/45 bg-[var(--status-err-bg)]'
          : isFocused
            ? 'border-[var(--border-strong)] bg-[var(--accent-soft)]'
            : 'border-[var(--border-hairline)] bg-[var(--bg-input)] hover:border-[var(--border-hover)]'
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
          className="h-3.5 w-3.5 shrink-0 accent-[#F26B35]"
        />
        <span className="shrink-0 font-mono-tabular text-[11px] font-semibold text-[var(--text-muted)]">
          {String(indexInGroup + 1).padStart(2, '0')}
        </span>
        <input
          type="text"
          value={cut.name}
          onChange={(e) => onUpdateCut(cut.id, { name: e.target.value })}
          onFocus={() => onClickCutRow(cut)}
          aria-label={`Cut ${indexInGroup + 1} name`}
          className="min-h-[32px] min-w-0 flex-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--text-primary)]"
        />

        {allowSourceReassign && (
          <Select
            value={cut.sourceVideoId}
            onChange={(e) =>
              onUpdateCut(cut.id, {
                sourceVideoId: e.target.value,
                matchStatus: 'matched',
                matchReason: 'Assigned manually',
              })
            }
            aria-label={`Source file for ${cut.name}`}
            className="min-h-[32px] w-full max-w-[190px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs text-[var(--text-primary)]"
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
          </Select>
        )}

        <span className="shrink-0 font-mono-tabular text-xs font-bold text-[var(--text-primary)]">
          {validation.totalDuration > 0 ? formatDurationHuman(validation.totalDuration) : '--'}
        </span>

        {showOrderControls && onMoveCut && (
          <>
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={() => onMoveCut(cut.id, -1)}
              aria-label={`Move ${cut.name} earlier in merge order`}
              className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              <ArrowUp className="h-3 w-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={() => onMoveCut(cut.id, 1)}
              aria-label={`Move ${cut.name} later in merge order`}
              className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
            >
              <ArrowDown className="h-3 w-3" aria-hidden="true" />
            </button>
          </>
        )}

        <button
          type="button"
          onClick={() => onDuplicateCut(cut)}
          aria-label={`Duplicate ${cut.name}`}
          className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <Copy className="h-3 w-3" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onRemoveCut(cut.id)}
          aria-label={`Remove ${cut.name}`}
          className="inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--status-err-text)]"
        >
          <Trash2 className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>

      {/* Segments (start -> end) */}
      <div
        className="mt-3 flex flex-col gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        {cut.segments.map((seg, segIdx) => (
          <div key={seg.id} className="flex flex-wrap items-center gap-2">
            {cut.segments.length > 1 && (
              <span className="shrink-0 font-mono-tabular text-[11px] text-[var(--text-muted)]">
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
              className="font-mono-tabular min-h-[30px] w-[104px] shrink-0 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs text-[var(--text-primary)]"
            />
            <span className="shrink-0 text-xs text-[var(--text-muted)]">→</span>
            <input
              type="text"
              value={seg.endText}
              onFocus={() => onClickCutRow(cut)}
              onChange={(e) =>
                onUpdateSegment(cut.id, seg.id, 'endText', e.target.value)
              }
              aria-label={`End time for ${cut.name}`}
              className="font-mono-tabular min-h-[30px] w-[104px] shrink-0 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs text-[var(--text-primary)]"
            />
            {cut.segments.length > 1 && (
              <>
                {onMoveSegmentInCut && (
                  <>
                    <button
                      type="button"
                      disabled={segIdx === 0}
                      onClick={() => onMoveSegmentInCut(cut.id, seg.id, -1)}
                      aria-label={`Move segment #${segIdx + 1} up`}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-35"
                    >
                      <ArrowUp className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={segIdx === cut.segments.length - 1}
                      onClick={() => onMoveSegmentInCut(cut.id, seg.id, 1)}
                      aria-label={`Move segment #${segIdx + 1} down`}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-35"
                    >
                      <ArrowDown className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => onRemoveSegmentFromCut(cut.id, seg.id)}
                  aria-label="Remove segment"
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--status-err-text)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        ))}
        <button
          type="button"
          onClick={() => onAddSegmentToCut(cut.id)}
          className="inline-flex w-fit items-center gap-1 text-[11px] font-semibold text-[var(--accent-text)] hover:underline"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          <span>Add segment</span>
        </button>
      </div>

      {cut.matchReason && cut.matchStatus === 'matched' && (
        <div className="mt-2 flex justify-end">
          <span className="text-[11px] font-medium text-[var(--status-ok-text)]">{cut.matchReason}</span>
        </div>
      )}

      {overlapWarnings.length > 0 && (
        <div
          data-testid={`cut-overlap-warning-${cut.id}`}
          className="mt-2 flex items-start gap-1.5 rounded-xl border border-[#F59E0B]/40 bg-[var(--status-warn-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--status-warn-text)]"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="break-words">Overlap warning: {overlapWarnings.join(' · ')}</span>
        </div>
      )}

      {hasErrors && (
        <ul className="mt-2 space-y-1 border-t border-[var(--status-err-text)]/20 pt-2">
          {validation.errors.map((errMsg, errIdx) => (
            <li
              key={errIdx}
              className="flex items-start gap-1.5 text-xs font-medium text-[var(--status-err-text)]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="break-words">{errMsg}</span>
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
  onEnsureProxy?: (sourceId: string) => void;
  onCancelProxy?: (sourceId: string) => void;
}

function InlineCardPreview({
  source,
  onFocusInMainPreview,
  onEnsureProxy,
  onCancelProxy,
}: InlineVideoPreviewProps) {
  const playUrl =
    source.proxyUrl ||
    (source.objectUrl && source.browserPlayable !== false ? source.objectUrl : null);

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[#141414] p-3 text-white space-y-2">
      <div className="flex items-center justify-between gap-2 text-[11px] text-[#D8D3CA]">
        <span className="min-w-0 flex-1 truncate font-semibold">{source.name}</span>
        <button
          type="button"
          onClick={onFocusInMainPreview}
          className="shrink-0 rounded-full bg-white/15 px-2.5 py-0.5 font-semibold text-white hover:bg-white/25"
        >
          Send to scrub player
        </button>
      </div>
      {playUrl ? (
        <video
          src={playUrl}
          controls
          playsInline
          className="aspect-video max-h-[210px] w-full rounded-xl bg-black object-contain"
        />
      ) : (
        <div className="flex aspect-video max-h-[180px] flex-col items-center justify-center rounded-xl bg-[#1C1C1C] px-4 text-center">
          <FileVideo className="h-6 w-6 text-[#F26B35]" aria-hidden="true" />
          <div className="font-mono-tabular mt-1.5 flex items-center justify-center gap-1.5 whitespace-nowrap text-xs font-bold">
            <span>
              {source.width ?? 1920}×{source.height ?? 1080}
            </span>
            <span className="text-[#A8A39B]">·</span>
            <span>{source.duration ? formatDurationHuman(source.duration) : '--'}</span>
          </div>
          {source.proxyStatus === 'building' ? (
            <div className="mt-2 flex items-center gap-2 text-[11px] text-[#E5E1DA]">
              <span>Building preview proxy ({source.proxyProgress ?? 0}%)</span>
              {onCancelProxy && (
                <button
                  type="button"
                  onClick={() => onCancelProxy(source.id)}
                  className="rounded-full bg-white/15 px-2.5 py-0.5 font-semibold text-white hover:bg-white/25"
                >
                  Cancel
                </button>
              )}
            </div>
          ) : onEnsureProxy && window.clipperDesktop ? (
            <button
              type="button"
              onClick={() => onEnsureProxy(source.id)}
              className="mt-2 rounded-full bg-[#F26B35] px-3 py-1 text-[11px] font-bold text-[#141414] hover:bg-[#E05A24]"
            >
              Build fast preview proxy
            </button>
          ) : (
            <div className="mt-1 text-[11px] text-[#A8A39B]">
              Format requires a desktop preview proxy
            </div>
          )}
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
  exampleJoinJson,
  exampleLines,
  exampleSrt,
  cuts,
  evaluatedCuts,
  cutOverlapWarnings,
  outputCombineMode,
  onChangeOutputCombineMode,
  mergedReelName,
  onChangeMergedReelName,
  canUndo,
  undoLabel,
  onUndo,
  onAddGeneratedCuts,
  joinedClips,
  onCreateJoinedClip,
  onUpdateJoinedClipName,
  onDuplicateJoinedClip,
  onRemoveJoinedClip,
  onAddJoinedPart,
  onUpdateJoinedPart,
  onMoveJoinedPart,
  onDuplicateJoinedPart,
  onRemoveJoinedPart,
  onAssignSourceToJoinedPart,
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
  onMoveCut,
  onUpdateSegment,
  onAddSegmentToCut,
  onMoveSegmentInCut,
  onRemoveSegmentFromCut,
  onDuplicateCut,
  onRemoveCut,
  onAssignSourceFromPanel,
  onEnsureProxy,
  onCancelProxy,
  onBack,
  onNext,
}: StepCutsProps) {
  const [mergePreviewOpen, setMergePreviewOpen] = useState(false);
  const [cardDrafts, setCardDrafts] = useState<
    Record<string, { start: string; end: string; name: string; error?: string | null }>
  >({});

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

  const [multipleCollapsedIds, setMultipleCollapsedIds] = useState<Set<string>>(() => new Set());
  const [inlinePreviewIds, setInlinePreviewIds] = useState<Set<string>>(() => new Set());
  const [bulkExpandedIds, setBulkExpandedIds] = useState<Set<string>>(() => new Set());
  const [bulkPreviewOpen, setBulkPreviewOpen] = useState(false);

  const [bulkSearch, setBulkSearch] = useState('');
  const [onlyWithCuts, setOnlyWithCuts] = useState(false);

  const bulkScrollRef = useRef<HTMLDivElement | null>(null);
  const [bulkScrollTop, setBulkScrollTop] = useState(0);
  const measuredHeightsRef = useRef<Map<string, number>>(new Map());
  const [measureVersion, setMeasureVersion] = useState(0);

  const selectedSourceMap = useMemo(() => {
    const m = new Map<string, SourceVideo>();
    for (const s of selectedSources) m.set(s.id, s);
    return m;
  }, [selectedSources]);

  const focusedSelectionIndex = selectedSources.findIndex((source) => source.id === focusedSource?.id);
  const sourceNavigation =
    selectedSources.length > 1 && focusedSelectionIndex >= 0
      ? {
          position: focusedSelectionIndex,
          total: selectedSources.length,
          onPrevious: () => onFocusSource(selectedSources[focusedSelectionIndex - 1].id),
          onNext: () => onFocusSource(selectedSources[focusedSelectionIndex + 1].id),
        }
      : undefined;

  const allSourceMap = useMemo(() => {
    const m = new Map<string, SourceVideo>();
    for (const s of allSources) m.set(s.id, s);
    return m;
  }, [allSources]);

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
    <div className="overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor="cuts-smart-paste"
          className="font-display text-base font-bold text-[var(--text-primary)]"
        >
          Global cuts import
        </label>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
          <span>Examples:</span>
          <button
            type="button"
            onClick={() => onPasteTextChange(exampleJson)}
            className="font-semibold text-[var(--accent-text)] hover:underline"
          >
            Multi-file JSON
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onPasteTextChange(exampleJoinJson)}
            className="font-semibold text-[var(--text-primary)] hover:underline"
          >
            Merged join JSON
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onPasteTextChange(exampleLines)}
            className="font-medium text-[var(--text-primary)] hover:underline"
          >
            Lines
          </button>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => onPasteTextChange(exampleSrt)}
            className="font-medium text-[var(--text-primary)] hover:underline"
          >
            SRT
          </button>
          {pasteText && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => onPasteTextChange('')}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
        Paste <code className="font-mono-tabular">{`{label, start, end}`}</code>, merged{' '}
        <code className="font-mono-tabular">{`{label, merge: true, parts: [...]}`}</code>, plain lines, or SRT subtitle text.
      </p>

      <textarea
        id="cuts-smart-paste"
        rows={4}
        value={pasteText}
        onChange={(e) => onPasteTextChange(e.target.value)}
        placeholder={`Paste JSON ({label, start, end} or {label, merge: true, parts: [...]}), "00:01:10 - 00:01:55 name" lines, or SRT text…`}
        className="font-mono-tabular mt-3 w-full rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3.5 text-xs leading-relaxed text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--border-strong)] focus:bg-[var(--bg-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
      />

      {parsedInput.kind === 'error' && (
        <div className="mt-3 flex items-start gap-2 rounded-2xl bg-[var(--status-err-bg)] px-3.5 py-2.5 text-xs text-[var(--status-err-text)]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="break-words">{parsedInput.message}</span>
        </div>
      )}

      {(parsedInput.kind === 'json' || parsedInput.kind === 'lines') && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            Detected:{' '}
            <span className="font-semibold text-[var(--accent-text)]">{parsedInput.detectedLabel}</span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onApplyParsedCuts('append')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 py-1.5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {parsedInput.kind === 'json' && (parsedInput.joinedClips?.length ?? 0) > 0
                  ? parsedInput.cuts.length > 0
                    ? 'Add cuts & joins'
                    : 'Add joined clips'
                  : 'Add cuts'}
              </span>
            </button>
            {(cuts.length > 0 || joinedClips.length > 0) && (
              <button
                type="button"
                onClick={() => onApplyParsedCuts('replace')}
                className="inline-flex min-h-[38px] items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-input)]"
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
            <span className="text-xs text-[var(--text-secondary)]">
              Detected:{' '}
              <span className="font-semibold text-[var(--accent-text)]">{parsedInput.detectedLabel}</span>
            </span>
            {selectedSrtIds.length > 0 && (
              <button
                type="button"
                onClick={onClearSrtSelection}
                className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
                      ? 'border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:border-[var(--border-hover)]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'border-[var(--border-hover)] bg-[var(--bg-card)]'
                    }`}
                  >
                    {selected && <Check className="h-2.5 w-2.5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      #{cue.index} · {cue.startRaw} → {cue.endRaw}
                    </div>
                    <div className="mt-0.5 leading-snug break-words">{cue.text}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {srtSelectionBounds && (
            <div className="space-y-2 rounded-2xl bg-[var(--bg-input)] p-3">
              <div className="font-mono-tabular flex items-center justify-between text-xs text-[var(--text-primary)]">
                <span className="font-semibold">
                  {srtSelectionBounds.count}{' '}
                  {srtSelectionBounds.count === 1 ? 'line' : 'lines'}
                </span>
                <span className="whitespace-nowrap">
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
                  className="min-h-[36px] min-w-0 flex-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 text-xs text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={onAddCutFromSrt}
                  className="inline-flex shrink-0 min-h-[36px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 text-xs font-semibold text-[var(--btn-primary-text)] whitespace-nowrap hover:bg-[var(--btn-primary-hover)]"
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

  const unresolvedJoinedPartsCount = useMemo(() => {
    let n = 0;
    for (const item of joinedClips) {
      for (const p of item.clip.parts) {
        if (p.matchStatus === 'ambiguous' || p.matchStatus === 'missing') n++;
      }
    }
    return n;
  }, [joinedClips]);

  const rawJoinedClipsList = useMemo(() => joinedClips.map((j) => j.clip), [joinedClips]);

  const renderUnassignedCard = () => {
    if (unassignedItems.length === 0 && unresolvedJoinedPartsCount === 0) return null;
    const totalNeedsAttn = unassignedItems.length + unresolvedJoinedPartsCount;
    return (
      <div
        data-testid="unassigned-cuts-card"
        className="overflow-hidden rounded-3xl border-2 border-[#F26B35]/60 bg-[var(--accent-soft)] p-5 shadow-[var(--shadow-card)] space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
              Needs assignment ({totalNeedsAttn})
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              References that matched multiple filenames or could not match automatically. Pick the exact file below.
            </p>
          </div>
          <span className="shrink-0 font-mono-tabular rounded-full bg-[var(--status-err-bg)] px-3 py-1 text-xs font-semibold text-[var(--status-err-text)]">
            Needs confirmation
          </span>
        </div>

        <NeedsAttentionPanel
          cuts={cuts}
          joinedClips={rawJoinedClipsList}
          sources={allSources.length > 0 ? allSources : selectedSources}
          onAssignSourceToCut={onAssignSourceFromPanel}
          onAssignSourceToJoinedPart={onAssignSourceToJoinedPart}
        />

        {unassignedItems.length > 0 && (
          <div className="space-y-2">
            {unassignedItems.map((item, idx) => (
              <CutRowItem
                key={item.cut.id}
                item={item}
                indexInGroup={idx}
                isSelected={selectedCutsSet.has(item.cut.id)}
                isFocused={activeCutId === item.cut.id}
                overlapWarnings={cutOverlapWarnings.get(item.cut.id)}
                allowSourceReassign
                sourcePickerOptions={sourcePickerOptions}
                onToggleCutSelection={onToggleCutSelection}
                onClickCutRow={handleRowClickWithPreview}
                onUpdateCut={onUpdateCut}
                onUpdateSegment={onUpdateSegment}
                onAddSegmentToCut={onAddSegmentToCut}
                onMoveSegmentInCut={onMoveSegmentInCut}
                onRemoveSegmentFromCut={onRemoveSegmentFromCut}
                onDuplicateCut={onDuplicateCut}
                onRemoveCut={onRemoveCut}
              />
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderBulkActionsToolbar = () => (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-3.5 shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="font-display text-sm font-bold text-[var(--text-primary)]">
          All cuts ({cuts.length})
        </span>
        <span className="font-mono-tabular text-[var(--text-secondary)]">
          {cuts.length - blockedCount} valid
          {blockedCount > 0 && (
            <span className="ml-2 font-semibold text-[var(--status-err-text)]">· {blockedCount} blocked</span>
          )}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {selectedCutIds.length > 0 && (
          <>
            <span className="font-mono-tabular rounded-full bg-[var(--bg-input)] px-3 py-1 text-xs font-bold text-[var(--text-primary)]">
              {selectedCutIds.length} selected
            </span>
            <button
              type="button"
              onClick={onClearCutSelection}
              className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
              className="rounded-full border border-[var(--border-hairline)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-input)]"
            >
              {selectedCutIds.length === evaluatedCuts.length && evaluatedCuts.length > 0
                ? 'Deselect all cuts'
                : 'Select all cuts'}
            </button>
            <button
              type="button"
              onClick={onClearAllCuts}
              className="rounded-full px-3 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--status-err-bg)] hover:text-[var(--status-err-text)]"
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
        className="overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-card)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <button
            type="button"
            onClick={options.onToggleExpand}
            aria-expanded={options.expanded}
            className="flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-input)] text-[var(--text-secondary)]">
              <FileVideo className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-[var(--text-primary)]">
                  {src.name}
                </span>
                {isSelectedOutsidePool && (
                  <span className="shrink-0 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                    Has staged cuts
                  </span>
                )}
              </div>
              <div className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-secondary)]">
                <span className="whitespace-nowrap">{src.duration ? formatDurationHuman(src.duration) : '--'}</span>
                <span className="whitespace-nowrap">{src.width ?? '--'}×{src.height ?? '--'}</span>
                {src.status === 'unreadable' && (
                  <span className="whitespace-nowrap font-semibold text-[var(--status-err-text)]">· Unreadable</span>
                )}
              </div>
            </div>
          </button>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`font-mono-tabular rounded-full px-3 py-1 text-xs font-semibold ${
                blockedHere > 0
                  ? 'bg-[var(--status-err-bg)] text-[var(--status-err-text)]'
                  : videoCuts.length > 0
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'bg-[var(--bg-input)] text-[var(--text-secondary)]'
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
                    ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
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
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {options.expanded ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {options.expanded && (
          <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface-soft)] p-4 space-y-4">
            {previewOpen && (
              <InlineCardPreview
                source={src}
                onEnsureProxy={onEnsureProxy}
                onCancelProxy={onCancelProxy}
                onFocusInMainPreview={() => {
                  onFocusSource(src.id);
                  if (selectionMode === 'bulk') setBulkPreviewOpen(true);
                }}
              />
            )}

            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-3.5">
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
              <p className="py-1 text-center text-xs text-[var(--text-muted)]">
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
                    overlapWarnings={cutOverlapWarnings.get(item.cut.id)}
                    onToggleCutSelection={onToggleCutSelection}
                    onClickCutRow={handleRowClickWithPreview}
                    onUpdateCut={onUpdateCut}
                    onUpdateSegment={onUpdateSegment}
                    onAddSegmentToCut={onAddSegmentToCut}
                    onMoveSegmentInCut={onMoveSegmentInCut}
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

  const singleSource = selectedSources[0] ?? focusedSource;
  const singleVideoCuts = singleSource ? (cutsBySource.get(singleSource.id) ?? []) : [];

  const mergedSequenceParts = useMemo<SequencePreviewPart[]>(() => {
    const out: SequencePreviewPart[] = [];
    for (const item of evaluatedCuts) {
      if (!item.validation.valid) continue;
      item.validation.parsedSegments.forEach((seg, segIdx) => {
        out.push({
          id: `${item.cut.id}_${segIdx}`,
          label: item.cut.name || item.source?.name || 'Part',
          source: item.source,
          start: seg.start,
          end: seg.end,
        });
      });
    }
    return out;
  }, [evaluatedCuts]);

  const mergedTotalDuration = useMemo(
    () => mergedSequenceParts.reduce((s, p) => s + Math.max(0, p.end - p.start), 0),
    [mergedSequenceParts],
  );

  const renderGlobalModeAndUndoBar = () => (
    <div
      data-testid="step-cuts-mode-bar"
      className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-[var(--shadow-card)] space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Output combine mode"
            className="inline-flex rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1"
          >
            <button
              type="button"
              onClick={() => onChangeOutputCombineMode('separate')}
              aria-pressed={outputCombineMode === 'separate'}
              className={`min-h-[34px] rounded-full px-4 text-xs font-semibold whitespace-nowrap transition-colors ${
                outputCombineMode === 'separate'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Separate files
            </button>
            <button
              type="button"
              onClick={() => onChangeOutputCombineMode('merge')}
              aria-pressed={outputCombineMode === 'merge'}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold whitespace-nowrap transition-colors ${
                outputCombineMode === 'merge'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Layers className="h-3.5 w-3.5 text-[var(--btn-primary-accent)]" aria-hidden="true" />
              <span>Merge into one</span>
            </button>
          </div>

          {outputCombineMode === 'merge' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={mergedReelName}
                onChange={(e) => onChangeMergedReelName(e.target.value)}
                placeholder="Merged output name"
                aria-label="Merged output filename"
                className="min-h-[34px] w-48 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:bg-[var(--bg-card)] focus-visible:outline-none"
              />
              <span className="font-mono-tabular rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-bold text-[var(--accent-text)]">
                {mergedSequenceParts.length} {mergedSequenceParts.length === 1 ? 'part' : 'parts'} ·{' '}
                {mergedTotalDuration > 0 ? formatDurationHuman(mergedTotalDuration) : '--'}
              </span>
              <button
                type="button"
                onClick={() => setMergePreviewOpen((o) => !o)}
                aria-pressed={mergePreviewOpen}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold ${
                  mergePreviewOpen
                    ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                {mergePreviewOpen ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Hide merged preview</span>
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Preview merged order</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          title={undoLabel ? `Undo: ${undoLabel} (Ctrl/Cmd+Z)` : 'Nothing to undo yet'}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{undoLabel ? `Undo (${undoLabel})` : 'Undo'}</span>
        </button>
      </div>

      {outputCombineMode === 'merge' && cuts.length > 0 && (
        <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--text-secondary)]">
              Merged playback order ({evaluatedCuts.length} staged):
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              Use arrows to reorder before encoding into one continuous clip
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {evaluatedCuts.map((item, idx) => (
              <div
                key={item.cut.id}
                className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] pl-3 pr-1.5 py-1 text-xs"
              >
                <span className="font-mono-tabular font-bold text-[var(--accent-text)]">#{idx + 1}</span>
                <span className="max-w-[140px] truncate font-semibold text-[var(--text-primary)]">
                  {item.cut.name}
                </span>
                <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                  {item.validation.totalDuration > 0
                    ? formatDurationHuman(item.validation.totalDuration)
                    : '--'}
                </span>
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => onMoveCut(item.cut.id, -1)}
                  aria-label={`Move ${item.cut.name} earlier`}
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
                >
                  <ArrowUp className="h-3 w-3 -rotate-90" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  disabled={idx === evaluatedCuts.length - 1}
                  onClick={() => onMoveCut(item.cut.id, 1)}
                  aria-label={`Move ${item.cut.name} later`}
                  className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
                >
                  <ArrowDown className="h-3 w-3 -rotate-90" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>

          {mergePreviewOpen && (
            <MergedSequencePreview
              title={mergedReelName || 'Merged reel'}
              parts={mergedSequenceParts}
              onClose={() => setMergePreviewOpen(false)}
            />
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6 pb-24">
      {renderGlobalModeAndUndoBar()}
      {selectionMode === 'single' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-7">
              <UnifiedPreviewPlayer
                source={singleSource}
                sourceNavigation={sourceNavigation}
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
                onEnsureProxy={onEnsureProxy}
                onCancelProxy={onCancelProxy}
                large
              />
            </div>

            <div className="lg:col-span-5 lg:sticky lg:top-6 space-y-5">
              {singleSource && (
                <div className="overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] space-y-4">
                  <div>
                    <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                      Add cuts for {singleSource.name}
                    </h2>
                    <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                      Type timestamps (synced with I / O keys) or paste JSON / plain lines for this clip.
                    </p>
                  </div>

                  <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4">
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

              <div className="overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-card)]">
                <button
                  type="button"
                  onClick={() => setSingleExtrasOpen((o) => !o)}
                  aria-expanded={singleExtrasOpen}
                  className="flex w-full items-center justify-between px-5 py-3.5 text-left text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-surface-soft)]"
                >
                  <span>Import SRT subtitles or multi-file JSON</span>
                  {singleExtrasOpen ? (
                    <ChevronUp className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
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

          <SmartGeneratorsPanel
            focusedSource={singleSource}
            selectedSources={selectedSources}
            currentTime={currentTime}
            onAddGeneratedCuts={onAddGeneratedCuts}
          />

          {renderUnassignedCard()}

          <div className="overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                  {singleSource ? `Cuts for ${singleSource.name}` : 'Cuts'} ({singleVideoCuts.length})
                </h2>
                <p className="font-mono-tabular mt-0.5 text-xs text-[var(--text-secondary)]">
                  {singleVideoCuts.length - singleVideoCuts.filter((c) => !c.validation.valid).length} valid
                  {blockedCount > 0 && (
                    <span className="ml-2 font-semibold text-[var(--status-err-text)]">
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
                    className="rounded-full border border-[var(--border-hairline)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)]"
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
              <p className="py-8 text-center text-sm text-[var(--text-secondary)]">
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
                    overlapWarnings={cutOverlapWarnings.get(item.cut.id)}
                    showOrderControls={outputCombineMode === 'merge'}
                    canMoveUp={idx > 0}
                    canMoveDown={idx < singleVideoCuts.length - 1}
                    onToggleCutSelection={onToggleCutSelection}
                    onClickCutRow={handleRowClickWithPreview}
                    onUpdateCut={onUpdateCut}
                    onMoveCut={onMoveCut}
                    onUpdateSegment={onUpdateSegment}
                    onAddSegmentToCut={onAddSegmentToCut}
                    onMoveSegmentInCut={onMoveSegmentInCut}
                    onRemoveSegmentFromCut={onRemoveSegmentFromCut}
                    onDuplicateCut={onDuplicateCut}
                    onRemoveCut={onRemoveCut}
                  />
                ))}
              </div>
            )}
          </div>

          <JoinClipsComposer
            joinedClips={joinedClips}
            sourcePickerOptions={sourcePickerOptions}
            focusedSource={singleSource}
            onCreateJoinedClip={onCreateJoinedClip}
            onUpdateJoinedClipName={onUpdateJoinedClipName}
            onDuplicateJoinedClip={onDuplicateJoinedClip}
            onRemoveJoinedClip={onRemoveJoinedClip}
            onAddJoinedPart={onAddJoinedPart}
            onUpdateJoinedPart={onUpdateJoinedPart}
            onMoveJoinedPart={onMoveJoinedPart}
            onDuplicateJoinedPart={onDuplicateJoinedPart}
            onRemoveJoinedPart={onRemoveJoinedPart}
          />
        </div>
      )}

      {selectionMode === 'multiple' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-7">
              <UnifiedPreviewPlayer
                source={focusedSource}
                sourceNavigation={sourceNavigation}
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
                onEnsureProxy={onEnsureProxy}
                onCancelProxy={onCancelProxy}
                large={false}
              />
            </div>
            <div className="lg:col-span-5 lg:sticky lg:top-6 space-y-5">
              {renderGlobalSmartPasteBox()}
            </div>
          </div>

          <SmartGeneratorsPanel
            focusedSource={focusedSource}
            selectedSources={selectedSources}
            currentTime={currentTime}
            onAddGeneratedCuts={onAddGeneratedCuts}
          />

          {renderUnassignedCard()}
          {renderBulkActionsToolbar()}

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

          <JoinClipsComposer
            joinedClips={joinedClips}
            sourcePickerOptions={sourcePickerOptions}
            focusedSource={focusedSource}
            onCreateJoinedClip={onCreateJoinedClip}
            onUpdateJoinedClipName={onUpdateJoinedClipName}
            onDuplicateJoinedClip={onDuplicateJoinedClip}
            onRemoveJoinedClip={onRemoveJoinedClip}
            onAddJoinedPart={onAddJoinedPart}
            onUpdateJoinedPart={onUpdateJoinedPart}
            onMoveJoinedPart={onMoveJoinedPart}
            onDuplicateJoinedPart={onDuplicateJoinedPart}
            onRemoveJoinedPart={onRemoveJoinedPart}
          />
        </div>
      )}

      {selectionMode === 'bulk' && (
        <div className="space-y-5">
          {renderGlobalSmartPasteBox()}

          {(bulkPreviewOpen || activeCutId !== null) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  Focused preview: <strong className="text-[var(--text-primary)]">{focusedSource?.name ?? 'None'}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setBulkPreviewOpen(false)}
                  className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Hide scrub player
                </button>
              </div>
              {bulkPreviewOpen && (
                <UnifiedPreviewPlayer
                  source={focusedSource}
                  sourceNavigation={sourceNavigation}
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
                  onEnsureProxy={onEnsureProxy}
                  onCancelProxy={onCancelProxy}
                  large={false}
                />
              )}
            </div>
          )}

          <SmartGeneratorsPanel
            focusedSource={focusedSource}
            selectedSources={selectedSources}
            currentTime={currentTime}
            onAddGeneratedCuts={onAddGeneratedCuts}
          />

          {renderUnassignedCard()}
          {renderBulkActionsToolbar()}

          <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)]/95 px-5 py-3.5 shadow-[var(--shadow-card)] backdrop-blur-sm">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative w-64">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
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
                  className="min-h-[36px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] pl-8 pr-3 text-xs text-[var(--text-primary)]"
                />
              </div>

              <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={onlyWithCuts}
                  onChange={(e) => {
                    setOnlyWithCuts(e.target.checked);
                    setBulkScrollTop(0);
                    if (bulkScrollRef.current) bulkScrollRef.current.scrollTop = 0;
                  }}
                  className="h-3.5 w-3.5 accent-[#F26B35]"
                />
                <span>Show only videos with cuts ({videosWithCutsCount})</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono-tabular text-[var(--text-secondary)]">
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
                  className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1 font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  Expand with cuts
                </button>
              )}
              {bulkExpandedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setBulkExpandedIds(new Set())}
                  className="rounded-full border border-[var(--border-hairline)] px-3 py-1 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Collapse all
                </button>
              )}
            </div>
          </div>

          {filteredBulkVideos.length === 0 ? (
            <div className="overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] py-12 text-center text-sm text-[var(--text-secondary)] shadow-[var(--shadow-card)]">
              {onlyWithCuts
                ? 'No videos have staged cuts yet. Uncheck "Show only videos with cuts" or paste multi-file JSON above.'
                : 'No selected videos match your search filter.'}
            </div>
          ) : (
            <div
              ref={bulkScrollRef}
              onScroll={(e) => setBulkScrollTop(e.currentTarget.scrollTop)}
              data-testid="bulk-virtual-list"
              className="relative h-[680px] w-full overflow-y-auto pr-2"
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

          <JoinClipsComposer
            joinedClips={joinedClips}
            sourcePickerOptions={sourcePickerOptions}
            focusedSource={focusedSource}
            onCreateJoinedClip={onCreateJoinedClip}
            onUpdateJoinedClipName={onUpdateJoinedClipName}
            onDuplicateJoinedClip={onDuplicateJoinedClip}
            onRemoveJoinedClip={onRemoveJoinedClip}
            onAddJoinedPart={onAddJoinedPart}
            onUpdateJoinedPart={onUpdateJoinedPart}
            onMoveJoinedPart={onMoveJoinedPart}
            onDuplicateJoinedPart={onDuplicateJoinedPart}
            onRemoveJoinedPart={onRemoveJoinedPart}
          />
        </div>
      )}

      <div className="sticky bottom-0 z-30 flex flex-col gap-3 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)]/95 px-6 py-4 shadow-[var(--shadow-card)] backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back: Source</span>
        </button>

        {blockedSummary && (
          <div className="flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-text)]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="break-words">{blockedSummary} (fix before queueing)</span>
          </div>
        )}

        <button
          type="button"
          onClick={onNext}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-6 py-2 text-sm font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
        >
          <span>Next: Output</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}