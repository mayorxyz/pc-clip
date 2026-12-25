import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Crosshair,
  Film,
  FolderOpen,
  FolderPlus,
  Library,
  Loader2,
  Palette,
  Play,
  RotateCcw,
  Trash2,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import {
  BrandPreset,
  BulkCaptionClip,
  BulkClipStatus,
  CaptionPreset,
} from '../../captions/types';
import { formatShortTime } from '../../utils/time';
import Select from '../Select';

interface BulkQueuePanelProps {
  clips: BulkCaptionClip[];
  selectedClipId: string | null;
  captionPresets: CaptionPreset[];
  brandPresets: BrandPreset[];
  defaultCaptionPresetId: string | null;
  defaultBrandPresetId: string | null;
  isTranscribingQueue: boolean;
  isExportingBatch: boolean;
  exportProgress: { current: number; total: number; fileName: string; percent: number } | null;
  hasUndoApply: boolean;
  undoLabel: string | null;
  canReveal: boolean;
  pendingCustomConfirm: { kind: 'positions' | 'style'; count: number } | null;
  onSelectClip: (clipId: string) => void;
  onRemoveClip: (clipId: string) => void;
  onRetryClip: (clipId: string) => void;
  onOpenLibraryPicker: () => void;
  onAddFiles: () => void;
  onAddFolder: () => void;
  onChangeDefaultCaptionPreset: (id: string | null) => void;
  onChangeDefaultBrandPreset: (id: string | null) => void;
  onStartTranscribeQueue: () => void;
  onCancelTranscribeQueue: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onApproveAndNext: () => void;
  onApplyPositionsToAll: () => void;
  onApplyStyleToAll: () => void;
  onResolveCustomConfirm: (action: 'skip' | 'overwrite' | 'cancel') => void;
  onUndoApply: () => void;
  onExportApproved: () => void;
  onCancelExportBatch: () => void;
  onRevealPath?: (filePath: string) => Promise<void> | void;
}

const STATUS_META: Record<
  BulkClipStatus,
  { label: string; className: string; icon: typeof Clock }
> = {
  waiting: {
    label: 'Waiting',
    className: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]',
    icon: Clock,
  },
  transcribing: {
    label: 'Transcribing',
    className: 'bg-[var(--accent-soft)] text-[var(--accent-text)]',
    icon: Loader2,
  },
  ready: {
    label: 'Ready',
    className: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
    icon: Check,
  },
  approved: {
    label: 'Approved',
    className: 'bg-[var(--status-ok-bg)] text-[var(--status-ok-text)]',
    icon: CheckCircle2,
  },
  failed: {
    label: 'Failed',
    className: 'bg-[var(--status-err-bg)] text-[var(--status-err-text)]',
    icon: AlertCircle,
  },
};

export function BulkQueuePanel({
  clips,
  selectedClipId,
  captionPresets,
  brandPresets,
  defaultCaptionPresetId,
  defaultBrandPresetId,
  isTranscribingQueue,
  isExportingBatch,
  exportProgress,
  hasUndoApply,
  undoLabel,
  canReveal,
  pendingCustomConfirm,
  onSelectClip,
  onRemoveClip,
  onRetryClip,
  onOpenLibraryPicker,
  onAddFiles,
  onAddFolder,
  onChangeDefaultCaptionPreset,
  onChangeDefaultBrandPreset,
  onStartTranscribeQueue,
  onCancelTranscribeQueue,
  onPrevious,
  onNext,
  onApproveAndNext,
  onApplyPositionsToAll,
  onApplyStyleToAll,
  onResolveCustomConfirm,
  onUndoApply,
  onExportApproved,
  onCancelExportBatch,
  onRevealPath,
}: BulkQueuePanelProps) {
  const waitingCount = clips.filter((c) => c.status === 'waiting').length;
  const approvedCount = clips.filter((c) => c.status === 'approved').length;
  const readyCount = clips.filter((c) => c.status === 'ready').length;
  const failedCount = clips.filter((c) => c.status === 'failed').length;
  const selectedIndex = selectedClipId ? clips.findIndex((c) => c.id === selectedClipId) : -1;
  const selectedClip = selectedIndex >= 0 ? clips[selectedIndex] : null;
  const canPrev = selectedIndex > 0;
  const canNext = selectedIndex >= 0 && selectedIndex < clips.length - 1;

  return (
    <div className="space-y-3 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-[var(--shadow-card)]">
      {/* Row 1: Source pickers + default presets + queue actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onOpenLibraryPicker}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <Library className="h-3.5 w-3.5" aria-hidden="true" />
          <span>From Library</span>
        </button>

        <button
          type="button"
          onClick={onAddFiles}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add files</span>
        </button>

        <button
          type="button"
          onClick={onAddFolder}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add folder</span>
        </button>

        <div className="h-5 w-px bg-[var(--border-hairline)]" aria-hidden="true" />

        <Select
          value={defaultCaptionPresetId ?? ''}
          onChange={(e) => onChangeDefaultCaptionPreset(e.target.value || null)}
          aria-label="Default caption preset for batch"
          className="min-h-[36px] max-w-[180px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
        >
          <option value="">Caption preset: Default</option>
          {captionPresets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>

        {brandPresets.length > 0 && (
          <Select
            value={defaultBrandPresetId ?? ''}
            onChange={(e) => onChangeDefaultBrandPreset(e.target.value || null)}
            aria-label="Default brand preset for batch"
            className="min-h-[36px] max-w-[180px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
          >
            <option value="">Brand preset: None</option>
            {brandPresets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {isTranscribingQueue ? (
            <button
              type="button"
              onClick={onCancelTranscribeQueue}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--status-err-text)]/30 bg-[var(--status-err-bg)] px-3.5 text-xs font-semibold text-[var(--status-err-text)]"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Stop transcribing</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={waitingCount === 0 || isExportingBatch}
              onClick={onStartTranscribeQueue}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-45"
            >
              <Play className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
              <span>Transcribe waiting ({waitingCount})</span>
            </button>
          )}

          {isExportingBatch ? (
            <button
              type="button"
              onClick={onCancelExportBatch}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--status-err-text)]/30 bg-[var(--status-err-bg)] px-3.5 text-xs font-semibold text-[var(--status-err-text)]"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Cancel export</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={approvedCount === 0}
              onClick={onExportApproved}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
            >
              <Film className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
              <span>Export approved ({approvedCount})</span>
            </button>
          )}
        </div>
      </div>

      {/* Sequential batch export progress bar */}
      {exportProgress && (
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="truncate font-semibold text-[var(--text-primary)]">
              Exporting {exportProgress.current} of {exportProgress.total} ·{' '}
              <span className="font-normal text-[var(--text-secondary)]">
                {exportProgress.fileName}
              </span>
            </span>
            <span className="font-mono-tabular font-bold text-[#F26B35]">
              {Math.round(exportProgress.percent)}%
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full bg-[#F26B35] transition-[width] duration-150"
              style={{ width: `${Math.max(2, exportProgress.percent)}%` }}
            />
          </div>
        </div>
      )}

      {/* Row 2: Review navigation + Apply to all / Undo */}
      {clips.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!canPrev}
              onClick={onPrevious}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              disabled={!selectedClip || selectedClip.status === 'transcribing'}
              onClick={onApproveAndNext}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-[#F26B35] px-3.5 text-xs font-semibold text-white hover:bg-[#e05e2a] disabled:opacity-40"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Approve and next</span>
            </button>
            <button
              type="button"
              disabled={!canNext}
              onClick={onNext}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <span className="ml-2 text-[11px] font-medium text-[var(--text-muted)]">
              {clips.length} clips · {readyCount} ready · {approvedCount} approved
              {failedCount > 0 ? ` · ${failedCount} failed` : ''}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={!selectedClip || clips.length < 2}
              onClick={onApplyPositionsToAll}
              title="One-time copy of caption, title, and branding positions from current clip to all others"
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Apply positions to all</span>
            </button>

            <button
              type="button"
              disabled={!selectedClip || clips.length < 2}
              onClick={onApplyStyleToAll}
              title="One-time copy of caption, title, and branding styling from current clip to all others"
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
            >
              <Palette className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Apply style to all</span>
            </button>

            {hasUndoApply && (
              <button
                type="button"
                onClick={onUndoApply}
                title={undoLabel ? `Undo: ${undoLabel}` : 'Undo last Apply to all'}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[#F26B35]/40 bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent-text)] hover:opacity-90"
              >
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Undo</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Confirmation prompt when applying over Custom-modified clips */}
      {pendingCustomConfirm && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#F26B35]/45 bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs">
          <span className="font-medium text-[var(--text-primary)]">
            {pendingCustomConfirm.count} other{' '}
            {pendingCustomConfirm.count === 1 ? 'clip has' : 'clips have'} custom{' '}
            {pendingCustomConfirm.kind === 'positions' ? 'positions' : 'styling'}. Skip or
            overwrite?
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onResolveCustomConfirm('skip')}
              className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-1 font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              Skip custom
            </button>
            <button
              type="button"
              onClick={() => onResolveCustomConfirm('overwrite')}
              className="rounded-full bg-[#F26B35] px-3 py-1 font-semibold text-white hover:bg-[#e05e2a]"
            >
              Overwrite custom
            </button>
            <button
              type="button"
              onClick={() => onResolveCustomConfirm('cancel')}
              aria-label="Cancel apply to all"
              className="rounded-full p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Clip strip list */}
      {clips.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 py-6 text-center text-xs text-[var(--text-secondary)]">
          Add multiple videos from Library, files, or a folder to start a bulk caption batch.
        </div>
      ) : (
        <div className="flex max-h-[200px] flex-col gap-1.5 overflow-y-auto pr-1">
          {clips.map((clip) => {
            const meta = STATUS_META[clip.status];
            const Icon = meta.icon;
            const selected = clip.id === selectedClipId;
            const isCustom = clip.customPositions || clip.customStyle;

            return (
              <div
                key={clip.id}
                className={`flex items-center gap-2 rounded-2xl border px-3 py-2 transition-colors ${
                  selected
                    ? 'border-[#F26B35] bg-[var(--accent-soft)]/45'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-input)] hover:bg-[var(--bg-subtle)]/70'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectClip(clip.id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${meta.className}`}
                  >
                    <Icon
                      className={`h-3 w-3 ${clip.status === 'transcribing' ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>
                      {clip.status === 'transcribing'
                        ? `${Math.round(clip.progress)}%`
                        : meta.label}
                    </span>
                  </span>

                  <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {clip.fileName}
                  </span>

                  {isCustom && (
                    <span className="shrink-0 rounded-full border border-[#F26B35]/35 bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                      Custom
                    </span>
                  )}

                  {clip.durationSeconds > 0 && (
                    <span className="font-mono-tabular shrink-0 text-[10px] text-[var(--text-muted)]">
                      {formatShortTime(clip.durationSeconds)}
                    </span>
                  )}

                  {clip.status === 'failed' && clip.error && (
                    <span
                      title={clip.error}
                      className="truncate text-[10px] text-[var(--status-err-text)]"
                    >
                      {clip.error}
                    </span>
                  )}
                </button>

                <div className="flex shrink-0 items-center gap-1">
                  {clip.exportedPath && (
                    <button
                      type="button"
                      disabled={!canReveal || !onRevealPath}
                      onClick={() => onRevealPath?.(clip.exportedPath!)}
                      title="Show exported video in folder"
                      className="rounded-full bg-[var(--status-ok-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-ok-text)] hover:opacity-85 disabled:opacity-75"
                    >
                      Exported
                    </button>
                  )}

                  {clip.status === 'failed' && (
                    <button
                      type="button"
                      disabled={isExportingBatch}
                      onClick={() => onRetryClip(clip.id)}
                      title="Retry transcription"
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>Retry</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isExportingBatch}
                    onClick={() => onRemoveClip(clip.id)}
                    aria-label={`Remove ${clip.fileName} from batch`}
                    className="rounded-full p-1 text-[var(--text-muted)] hover:text-[var(--status-err-text)] disabled:opacity-40"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
