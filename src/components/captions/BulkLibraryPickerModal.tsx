import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { SavedClipRecord } from '../../utils/storage';
import { formatShortTime } from '../../utils/time';

interface BulkLibraryPickerModalProps {
  clips: SavedClipRecord[];
  existingPaths: Set<string>;
  onAdd: (selected: SavedClipRecord[]) => void;
  onClose: () => void;
}

export function BulkLibraryPickerModal({
  clips,
  existingPaths,
  onAdd,
  onClose,
}: BulkLibraryPickerModalProps) {
  const available = clips.filter((c) => !c.missing && Boolean(c.filePath));
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const toggle = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllNew = () => {
    setSelectedIds(
      new Set(available.filter((c) => !existingPaths.has(c.filePath!)).map((c) => c.id)),
    );
  };

  const chosen = available.filter((c) => selectedIds.has(c.id));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select videos from Library"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[80vh] w-full max-w-lg flex-col rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-card)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
              Add videos from Library
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Choose one or more clips to add to this bulk batch.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close library picker"
            className="rounded-full p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center justify-between px-5 py-2.5 text-xs">
          <span className="text-[var(--text-muted)]">
            {available.length} available on disk
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={selectAllNew}
              className="font-semibold text-[var(--accent-text)] hover:underline"
            >
              Select all new
            </button>
            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="font-semibold text-[var(--text-secondary)] hover:underline"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-5 pb-4">
          {available.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-input)] p-8 text-center text-xs text-[var(--text-secondary)]">
              No Library clips found on disk.
            </div>
          ) : (
            available.map((clip) => {
              const checked = selectedIds.has(clip.id);
              const alreadyInBatch = existingPaths.has(clip.filePath!);
              return (
                <button
                  key={clip.id}
                  type="button"
                  disabled={alreadyInBatch}
                  onClick={() => toggle(clip.id)}
                  className={`flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors disabled:opacity-50 ${
                    checked
                      ? 'border-[#F26B35] bg-[var(--accent-soft)]/50'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-input)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      checked
                        ? 'border-[#F26B35] bg-[#F26B35] text-white'
                        : 'border-[var(--border-strong)] bg-[var(--bg-card)]'
                    }`}
                  >
                    {checked && <Check className="h-3 w-3" aria-hidden="true" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {clip.fileName}
                    </div>
                    <div className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                      {clip.width && clip.height ? `${clip.width}×${clip.height} · ` : ''}
                      {formatShortTime(clip.durationSeconds)}
                      {alreadyInBatch ? ' · Already in batch' : ''}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={chosen.length === 0}
            onClick={() => onAdd(chosen)}
            className="min-h-[38px] rounded-full bg-[var(--btn-primary-bg)] px-5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
          >
            Add {chosen.length > 0 ? `${chosen.length} ` : ''}
            {chosen.length === 1 ? 'video' : 'videos'}
          </button>
        </div>
      </div>
    </div>
  );
}
