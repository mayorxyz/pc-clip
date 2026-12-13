import { AlertTriangle, Check, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SourceVideo } from '../types/app';
import { EditableCut } from '../utils/cutsParser';
import { matchInputToSources } from '../utils/sourceMatcher';
import Select from './Select';

interface NeedsAttentionPanelProps {
  cuts: EditableCut[];
  sources: SourceVideo[];
  onAssignSourceToCut: (cutId: string, sourceId: string, applyToSameInputHint: boolean) => void;
}

export function NeedsAttentionPanel({
  cuts,
  sources,
  onAssignSourceToCut,
}: NeedsAttentionPanelProps) {
  const [applyAllSameHint, setApplyAllSameHint] = useState(true);
  const [quickFilter, setQuickFilter] = useState('');

  const unresolvedCuts = useMemo(
    () =>
      cuts.filter((c) => c.matchStatus === 'ambiguous' || c.matchStatus === 'missing'),
    [cuts],
  );

  // Group by inputHint so 50 cuts with the same typo resolve in 1 click
  const groupedIssues = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        inputHint: string;
        status: 'ambiguous' | 'missing';
        reason: string;
        cutIds: string[];
        sampleCutId: string;
        candidates: SourceVideo[];
      }
    >();

    for (const cut of unresolvedCuts) {
      const hint = (cut.inputHint || '(no input specified)').trim();
      const existing = groups.get(hint);
      if (existing) {
        existing.cutIds.push(cut.id);
      } else {
        const evaluated = matchInputToSources(cut.inputHint, sources);
        groups.set(hint, {
          key: hint,
          inputHint: hint,
          status: cut.matchStatus === 'ambiguous' ? 'ambiguous' : 'missing',
          reason: cut.matchReason || evaluated.reason,
          cutIds: [cut.id],
          sampleCutId: cut.id,
          candidates: evaluated.candidates,
        });
      }
    }

    return Array.from(groups.values());
  }, [unresolvedCuts, sources]);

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

  if (groupedIssues.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Needs attention: unresolved source matches"
      className="rounded-3xl border border-[#F26B35]/40 bg-[#FFF1EB] p-5 space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#C24515]" aria-hidden="true" />
          <div>
            <h3 className="font-display text-sm font-bold text-[#141414]">
              Needs attention ({unresolvedCuts.length}{' '}
              {unresolvedCuts.length === 1 ? 'cut' : 'cuts'} paused before queue)
            </h3>
            <p className="mt-0.5 text-xs text-[#5C5954]">
              Cuts never run against guessed files. Pick the exact source below in one click.
            </p>
          </div>
        </div>

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[#141414] shrink-0">
          <input
            type="checkbox"
            checked={applyAllSameHint}
            onChange={(e) => setApplyAllSameHint(e.target.checked)}
            className="h-4 w-4 accent-[#141414]"
          />
          <span>Apply to all matching input names</span>
        </label>
      </div>

      {sources.length > 15 && (
        <div className="relative max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#78746E]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={quickFilter}
            onChange={(e) => setQuickFilter(e.target.value)}
            placeholder="Search sources for manual pick…"
            className="min-h-[34px] w-full rounded-full border border-[var(--border-hairline)] bg-white pl-8 pr-3 text-xs text-[#141414]"
          />
        </div>
      )}

      <div className="space-y-3">
        {groupedIssues.map((issue) => (
          <div
            key={issue.key}
            className="rounded-2xl border border-[var(--border-hairline)] bg-white p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono-tabular text-xs font-bold text-[#141414]">
                  &ldquo;{issue.inputHint}&rdquo;
                </span>
                <span className="mx-2 text-xs text-[#78746E]">·</span>
                <span className="text-xs font-semibold text-[#C24515]">
                  {issue.cutIds.length} {issue.cutIds.length === 1 ? 'cut' : 'cuts'}
                </span>
                <p className="mt-0.5 text-xs text-[#5C5954]">{issue.reason}</p>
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
                    onClick={() =>
                      onAssignSourceToCut(issue.sampleCutId, cand.id, applyAllSameHint)
                    }
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#141414]/25 bg-[#F6F4F0] px-3 py-1 text-xs font-semibold text-[#141414] hover:border-[#141414] hover:bg-[#EFECE6] disabled:opacity-40"
                  >
                    <Check className="h-3 w-3 text-[#C24515]" aria-hidden="true" />
                    <span>{cand.relativePath}</span>
                    {cand.width ? (
                      <span className="font-mono-tabular text-[11px] text-[#78746E]">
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
                <label className="text-xs text-[#5C5954] shrink-0">Or pick file:</label>
                <Select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) {
                      onAssignSourceToCut(issue.sampleCutId, e.target.value, applyAllSameHint);
                    }
                  }}
                  aria-label={`Assign source for ${issue.inputHint}`}
                  className="min-h-[34px] flex-1 max-w-md rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] px-3 text-xs font-medium text-[#141414]"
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
        ))}
      </div>
    </div>
  );
}
