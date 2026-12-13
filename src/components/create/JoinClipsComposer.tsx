import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  Film,
  Layers,
  Plus,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { SourceVideo } from '../../types/app';
import { JoinedClipValidationResult } from '../../utils/cutGenerators';
import { JoinedClipDraft } from '../../utils/cutsParser';
import { formatDurationHuman } from '../../utils/time';
import Select from '../Select';
import { MergedSequencePreview, SequencePreviewPart } from './MergedSequencePreview';

export interface EvaluatedJoinedClipItem {
  clip: JoinedClipDraft;
  validation: JoinedClipValidationResult;
  overlapWarnings: string[];
  partOverlapWarnings: Map<string, string[]>;
}

interface JoinClipsComposerProps {
  joinedClips: EvaluatedJoinedClipItem[];
  sourcePickerOptions: SourceVideo[];
  focusedSource: SourceVideo | null;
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
}

export function JoinClipsComposer({
  joinedClips,
  sourcePickerOptions,
  focusedSource,
  onCreateJoinedClip,
  onUpdateJoinedClipName,
  onDuplicateJoinedClip,
  onRemoveJoinedClip,
  onAddJoinedPart,
  onUpdateJoinedPart,
  onMoveJoinedPart,
  onDuplicateJoinedPart,
  onRemoveJoinedPart,
}: JoinClipsComposerProps) {
  const [previewOpenIds, setPreviewOpenIds] = useState<Set<string>>(() => new Set());

  const togglePreview = (clipId: string) => {
    setPreviewOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(clipId)) next.delete(clipId);
      else next.add(clipId);
      return next;
    });
  };

  return (
    <div
      data-testid="join-clips-composer"
      className="overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
            Join Clips ({joinedClips.length})
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Combine ranges or whole files from one or multiple videos into a single joined clip.
          </p>
        </div>

        <button
          type="button"
          onClick={onCreateJoinedClip}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 py-1.5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
        >
          <Layers className="h-3.5 w-3.5 text-[var(--btn-primary-accent)]" aria-hidden="true" />
          <span>New joined clip</span>
        </button>
      </div>

      {joinedClips.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 py-5 text-center text-xs text-[var(--text-secondary)]">
          No joined clips yet. Click <strong>New joined clip</strong> above or paste{' '}
          <code className="font-mono-tabular">{`{"label":"highlight","merge":true,"parts":[...]}`}</code>
          .
        </div>
      ) : (
        <div className="space-y-4">
          {joinedClips.map(({ clip, validation, overlapWarnings, partOverlapWarnings }, idx) => {
            const previewOpen = previewOpenIds.has(clip.id);
            const hasErrors = !validation.valid;
            const seqParts: SequencePreviewPart[] = validation.evaluatedParts
              .filter((p) => p.valid && p.end > p.start)
              .map((p, pIdx) => ({
                id: p.part.id,
                label: p.source?.name || p.part.sourceHint || `Part ${pIdx + 1}`,
                source: p.source,
                start: p.start,
                end: p.end,
              }));

            return (
              <div
                key={clip.id}
                data-testid={`joined-clip-card-${clip.id}`}
                className={`rounded-3xl border p-4 space-y-3 ${
                  hasErrors
                    ? 'border-[var(--status-err-text)]/45 bg-[var(--status-err-bg)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-input)]'
                }`}
              >
                {/* Joined Clip Header */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-tabular shrink-0 text-xs font-bold text-[var(--text-muted)]">
                    JOIN #{idx + 1}
                  </span>
                  <input
                    type="text"
                    value={clip.name}
                    onChange={(e) => onUpdateJoinedClipName(clip.id, e.target.value)}
                    aria-label={`Joined clip ${idx + 1} name`}
                    className="min-h-[34px] min-w-[140px] flex-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 text-xs font-bold text-[var(--text-primary)]"
                  />

                  <span className="font-mono-tabular shrink-0 text-xs font-bold text-[var(--text-primary)]">
                    {clip.parts.length} {clip.parts.length === 1 ? 'part' : 'parts'} ·{' '}
                    {validation.totalDuration > 0
                      ? formatDurationHuman(validation.totalDuration)
                      : '--'}
                  </span>

                  <button
                    type="button"
                    onClick={() => togglePreview(clip.id)}
                    aria-pressed={previewOpen}
                    className={`inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors ${
                      previewOpen
                        ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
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
                        <span>Preview order</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onDuplicateJoinedClip(clip.id)}
                    aria-label={`Duplicate joined clip ${clip.name}`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveJoinedClip(clip.id)}
                    aria-label={`Delete joined clip ${clip.name}`}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--status-err-text)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {/* Spec Notice (if differing stream formats/sizes/FPS) */}
                {validation.specInspection.anyMismatch && (
                  <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#F26B35]/35 bg-[var(--accent-soft)] px-3.5 py-2 text-xs text-[var(--accent-text)]">
                    <Film className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="font-semibold">
                      Mixed specs across parts ({validation.specInspection.reasons.join(' · ')}) — Exact re-encode required.
                    </span>
                  </div>
                )}

                {/* Non-blocking overlap warnings */}
                {overlapWarnings.length > 0 && (
                  <div className="flex flex-wrap items-start gap-2 rounded-2xl border border-[#F59E0B]/40 bg-[var(--status-warn-bg)] px-3.5 py-2 text-xs text-[var(--status-warn-text)]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <div className="space-y-0.5 font-medium">
                      {overlapWarnings.map((w, wIdx) => (
                        <div key={wIdx}>{w}</div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Merged sequence player */}
                {previewOpen && (
                  <MergedSequencePreview
                    title={clip.name}
                    parts={seqParts}
                    onClose={() => togglePreview(clip.id)}
                  />
                )}

                {/* Ordered Parts Rows */}
                <div className="space-y-2">
                  {clip.parts.map((part, pIdx) => {
                    const evalPart = validation.evaluatedParts[pIdx];
                    const partErr = evalPart?.error;
                    const pWarns = partOverlapWarnings.get(`${clip.id}:${part.id}`) ?? [];
                    const selectedSrc = evalPart?.source;

                    return (
                      <div
                        key={part.id}
                        className={`rounded-2xl border bg-[var(--bg-card)] p-3 space-y-2 ${
                          partErr
                            ? 'border-[var(--status-err-text)]/45'
                            : 'border-[var(--border-hairline)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-tabular shrink-0 text-[11px] font-bold text-[var(--text-muted)]">
                            #{pIdx + 1}
                          </span>

                          <Select
                            value={part.sourceVideoId}
                            onChange={(e) =>
                              onUpdateJoinedPart(clip.id, part.id, {
                                sourceVideoId: e.target.value,
                                matchStatus: 'manual',
                                matchReason: 'Picked manually',
                              })
                            }
                            aria-label={`Source video for part ${pIdx + 1}`}
                            className="min-h-[32px] min-w-[160px] flex-1 max-w-[240px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 text-xs font-medium text-[var(--text-primary)]"
                          >
                            {!part.sourceVideoId && (
                              <option value="">
                                {part.sourceHint
                                  ? `Unresolved: ${part.sourceHint}`
                                  : focusedSource
                                    ? `Choose file (e.g. ${focusedSource.name})…`
                                    : 'Choose source video…'}
                              </option>
                            )}
                            {selectedSrc &&
                              !sourcePickerOptions.some((o) => o.id === selectedSrc.id) && (
                                <option value={selectedSrc.id}>
                                  {selectedSrc.relativePath}
                                </option>
                              )}
                            {sourcePickerOptions.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.relativePath}
                              </option>
                            ))}
                          </Select>

                          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)]">
                            <input
                              type="checkbox"
                              checked={Boolean(part.fullVideo)}
                              onChange={(e) =>
                                onUpdateJoinedPart(clip.id, part.id, {
                                  fullVideo: e.target.checked,
                                })
                              }
                              className="h-3 w-3 accent-[#F26B35]"
                            />
                            <span>Full file</span>
                          </label>

                          {part.fullVideo ? (
                            <span className="font-mono-tabular text-xs font-medium text-[var(--text-secondary)]">
                              00:00:00 →{' '}
                              {selectedSrc?.duration
                                ? formatDurationHuman(selectedSrc.duration)
                                : 'full length'}
                            </span>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={part.startText}
                                onChange={(e) =>
                                  onUpdateJoinedPart(clip.id, part.id, {
                                    startText: e.target.value,
                                  })
                                }
                                aria-label={`Part ${pIdx + 1} start`}
                                className="font-mono-tabular min-h-[30px] w-[104px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)]"
                              />
                              <span className="text-xs text-[var(--text-muted)]">→</span>
                              <input
                                type="text"
                                value={part.endText}
                                onChange={(e) =>
                                  onUpdateJoinedPart(clip.id, part.id, {
                                    endText: e.target.value,
                                  })
                                }
                                aria-label={`Part ${pIdx + 1} end`}
                                className="font-mono-tabular min-h-[30px] w-[104px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)]"
                              />
                            </div>
                          )}

                          <div className="ml-auto flex items-center gap-1">
                            <button
                              type="button"
                              disabled={pIdx === 0}
                              onClick={() => onMoveJoinedPart(clip.id, part.id, -1)}
                              aria-label={`Move part ${pIdx + 1} up`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
                            >
                              <ArrowUp className="h-3 w-3" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              disabled={pIdx === clip.parts.length - 1}
                              onClick={() => onMoveJoinedPart(clip.id, part.id, 1)}
                              aria-label={`Move part ${pIdx + 1} down`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35"
                            >
                              <ArrowDown className="h-3 w-3" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDuplicateJoinedPart(clip.id, part.id)}
                              aria-label={`Duplicate part ${pIdx + 1}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                              <Copy className="h-3 w-3" aria-hidden="true" />
                            </button>
                            {clip.parts.length > 1 && (
                              <button
                                type="button"
                                onClick={() => onRemoveJoinedPart(clip.id, part.id)}
                                aria-label={`Delete part ${pIdx + 1}`}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--status-err-text)]"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>

                        {pWarns.length > 0 && (
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--status-warn-text)]">
                            <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{pWarns.join(' · ')}</span>
                          </div>
                        )}

                        {partErr && (
                          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--status-err-text)]">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span>{partErr}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => onAddJoinedPart(clip.id, false)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-text)] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add range part</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onAddJoinedPart(clip.id, true)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-primary)] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add full video</span>
                  </button>
                </div>

                {hasErrors && validation.errors.length > 0 && !clip.parts.some((_, i) => validation.evaluatedParts[i]?.error) && (
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--status-err-text)]">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{validation.errors[0]}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
