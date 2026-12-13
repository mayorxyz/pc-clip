import { AlertTriangle, Check, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SourceVideo } from '../types/app';
import { EditableCut, JoinedClipDraft } from '../utils/cutsParser';
import { matchInputToSources } from '../utils/sourceMatcher';
import Select from './Select';

interface NeedsAttentionPanelProps {
  cuts: EditableCut[];
  joinedClips?: JoinedClipDraft[];
  sources: SourceVideo[];
  onAssignSourceToCut: (cutId: string, sourceId: string, applyToSameInputHint: boolean) => void;
  onAssignSourceToJoinedPart?: (
    joinedClipId: string,
    partId: string,
    sourceId: string,
    applyToSameInputHint: boolean,
  ) => void;
}

interface GroupedIssue {
  key: string;
  inputHint: string;
  status: 'ambiguous' | 'missing';
  reason: string;
  cutCount: number;
  partCount: number;
  sampleCutId?: string;
  sampleJoinedClipId?: string;
  samplePartId?: string;
  candidates: SourceVideo[];
}

export function NeedsAttentionPanel({
  cuts,
  joinedClips = [],
  sources,
  onAssignSourceToCut,
  onAssignSourceToJoinedPart,
}: NeedsAttentionPanelProps) {
  const [applyAllSameHint, setApplyAllSameHint] = useState(true);
  const [quickFilter, setQuickFilter] = useState('');

  const unresolvedCuts = useMemo(
    () =>
      cuts.filter((c) => c.matchStatus === 'ambiguous' || c.matchStatus === 'missing'),
    [cuts],
  );

  const unresolvedParts = useMemo(() => {
    const items: Array<{
      joinedClipId: string;
      joinedClipName: string;
      part: JoinedClipDraft['parts'][number];
    }> = [];
    for (const jc of joinedClips) {
      for (const p of jc.parts) {
        if (p.matchStatus === 'ambiguous' || p.matchStatus === 'missing') {
          items.push({ joinedClipId: jc.id, joinedClipName: jc.name, part: p });
        }
      }
    }
    return items;
  }, [joinedClips]);

  // Group by inputHint/sourceHint so 50 cuts/parts with the same filename/typo resolve in 1 click
  const groupedIssues = useMemo(() => {
    const groups = new Map<string, GroupedIssue>();

    for (const cut of unresolvedCuts) {
      const hint = (cut.inputHint || '(no input specified)').trim();
      const existing = groups.get(hint);
      if (existing) {
        existing.cutCount += 1;
        if (!existing.sampleCutId) existing.sampleCutId = cut.id;
      } else {
        const evaluated = matchInputToSources(cut.inputHint, sources);
        groups.set(hint, {
          key: hint,
          inputHint: hint,
          status: cut.matchStatus === 'ambiguous' ? 'ambiguous' : 'missing',
          reason: cut.matchReason || evaluated.reason,
          cutCount: 1,
          partCount: 0,
          sampleCutId: cut.id,
          candidates: evaluated.candidates,
        });
      }
    }

    for (const entry of unresolvedParts) {
      const { part, joinedClipId } = entry;
      const hint = (part.sourceHint || '(no source specified)').trim();
      const existing = groups.get(hint);
      if (existing) {
        existing.partCount += 1;
        if (!existing.samplePartId) {
          existing.sampleJoinedClipId = joinedClipId;
          existing.samplePartId = part.id;
        }
      } else {
        const evaluated = matchInputToSources(part.sourceHint, sources);
        groups.set(hint, {
          key: hint,
          inputHint: hint,
          status: part.matchStatus === 'ambiguous' ? 'ambiguous' : 'missing',
          reason: part.matchReason || evaluated.reason,
          cutCount: 0,
          partCount: 1,
          sampleJoinedClipId: joinedClipId,
          samplePartId: part.id,
          candidates: evaluated.candidates,
        });
      }
    }

    return Array.from(groups.values());
  }, [unresolvedCuts, unresolvedParts, sources]);

  const searchableSources = useMemo(() => {
    const q = quickFilter.trim().toLowerCase();
    const valid = sources.filter((s) => s.status !== 'unreadable');
    if (!q) return valid.slice(0, 40);
    return valid
      .filter(
        (s) =>
          s.name.toLowerCase().includes(q) || s.relativePath.toLowerCase().includes(q),
      )
      .slice(0, 40);
  }, [sources, quickFilter]);

  const totalUnresolved = unresolvedCuts.length + unresolvedParts.length;
  if (groupedIssues.length === 0) return null;

  const resolveIssue = (issue: GroupedIssue, sourceId: string) => {
    if (issue.sampleCutId) {
      onAssignSourceToCut(issue.sampleCutId, sourceId, applyAllSameHint);
    }
    if (issue.sampleJoinedClipId && issue.samplePartId && onAssignSourceToJoinedPart) {
      onAssignSourceToJoinedPart(
        issue.sampleJoinedClipId,
        issue.samplePartId,
        sourceId,
        applyAllSameHint,
      );
    }
  };

  return (
    <div
      role="region"
      aria-label="Needs attention: unresolved source matches"
      className="rounded-3xl border border-[#F26B35]/40 bg-[var(--accent-soft)] p-5 space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <AlertTriangle
            className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-text)]"
            aria-hidden="true"
          />
          <div>
            <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
              Needs attention ({totalUnresolved}{' '}
              {totalUnresolved === 1 ? 'reference' : 'references'} paused before queue)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Cuts and joined parts never run against guessed files. Pick the exact file path below.
            </p>
          </div>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--text-primary)] shrink-0">
          <input
            type="checkbox"
            checked={applyAllSameHint}
            onChange={(e) => setApplyAllSameHint(e.target.checked)}
            className="h-4 w-4 accent-[#F26B35]"
          />
          <span>Apply to all matching filenames</span>
        </label>
      </div>

      {sources.length > 15 && (
        <div className="relative max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={quickFilter}
            onChange={(e) => setQuickFilter(e.target.value)}
            placeholder="Search sources for manual pick…"
            className="min-h-[34px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] pl-8 pr-3 text-xs text-[var(--text-primary)]"
          />
        </div>
      )}

      <div className="space-y-3">
        {groupedIssues.map((issue) => {
          const descParts: string[] = [];
          if (issue.cutCount > 0) {
            descParts.push(`${issue.cutCount} ${issue.cutCount === 1 ? 'cut' : 'cuts'}`);
          }
          if (issue.partCount > 0) {
            descParts.push(`${issue.partCount} joined ${issue.partCount === 1 ? 'part' : 'parts'}`);
          }

          return (
            <div
              key={issue.key}
              className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono-tabular text-xs font-bold text-[var(--text-primary)]">
                    &ldquo;{issue.inputHint}&rdquo;
                  </span>
                  <span className="mx-2 text-xs text-[var(--text-muted)]">·</span>
                  <span className="text-xs font-semibold text-[var(--accent-text)]">
                    {descParts.join(', ')}
                  </span>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{issue.reason}</p>
                </div>
              </div>

              {/* One-click candidate picks */}
              {issue.candidates.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {issue.candidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      disabled={cand.status === 'unreadable'}
                      onClick={() => resolveIssue(issue, cand.id)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                    >
                      <Check className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
                      <span>{cand.relativePath}</span>
                      {cand.width ? (
                        <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                          {cand.width}×{cand.height}
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}

              {/* Direct pick from loaded sources */}
              {sources.length > 0 && (
                <div className="flex items-center gap-2 pt-1">
                  <label className="text-xs text-[var(--text-secondary)] shrink-0">
                    Or pick file:
                  </label>
                  <Select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) {
                        resolveIssue(issue, e.target.value);
                      }
                    }}
                    aria-label={`Assign source for ${issue.inputHint}`}
                    className="min-h-[34px] flex-1 max-w-md rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-medium text-[var(--text-primary)]"
                  >
                    <option value="" disabled>
                      Choose from {sources.length.toLocaleString()} indexed files…
                    </option>
                    {searchableSources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.relativePath} {s.width ? `(${s.width}×${s.height})` : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

