import { AlertCircle, Plus, Scissors, Split, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { SourceVideo } from '../../types/app';
import {
  generateEqualSplits,
  generateRemoveSectionRanges,
  generateSplitAtPoints,
} from '../../utils/cutGenerators';
import { formatDurationHuman, formatTimecode, parseTimestamp } from '../../utils/time';

export interface GeneratedCutPayload {
  source: SourceVideo;
  name: string;
  segments: Array<{ start: number; end: number }>;
}

interface SmartGeneratorsPanelProps {
  focusedSource: SourceVideo | null;
  selectedSources: SourceVideo[];
  currentTime: number;
  onAddGeneratedCuts: (
    payloads: GeneratedCutPayload[],
    summaryMessage: string,
  ) => void;
}

interface RemoveRangeRow {
  id: string;
  startText: string;
  endText: string;
}

let rowSeq = 0;
function nextRowId(): string {
  rowSeq += 1;
  return `rm_${rowSeq}`;
}

export function SmartGeneratorsPanel({
  focusedSource,
  selectedSources,
  currentTime,
  onAddGeneratedCuts,
}: SmartGeneratorsPanelProps) {
  const [genMode, setGenMode] = useState<'remove' | 'split'>('remove');
  const [applyToAllSelected, setApplyToAllSelected] = useState(false);

  // Remove section (supports multiple removed ranges in one go)
  const [removeRanges, setRemoveRanges] = useState<RemoveRangeRow[]>([
    { id: nextRowId(), startText: '00:00:10', endText: '00:00:25' },
  ]);
  const [removeClipName, setRemoveClipName] = useState('');

  // Split
  const [splitSubMode, setSplitSubMode] = useState<'equal' | 'points'>('equal');
  const [equalIntervalText, setEqualIntervalText] = useState('60');
  const [splitPointsText, setSplitPointsText] = useState('00:00:30');
  const [splitPrefix, setSplitPrefix] = useState('part');

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const canApplyBulk = selectedSources.length > 1;
  const targetVideos = useMemo(() => {
    if (canApplyBulk && applyToAllSelected) {
      return selectedSources;
    }
    return focusedSource ? [focusedSource] : selectedSources.slice(0, 1);
  }, [canApplyBulk, applyToAllSelected, selectedSources, focusedSource]);

  const focusedDuration = focusedSource?.duration ?? 0;

  // Live preview readout for focused single video
  const focusedPreview = useMemo(() => {
    if (!focusedSource || focusedDuration <= 0) return null;

    if (genMode === 'remove') {
      const parsed: Array<{ start: number; end: number }> = [];
      for (const r of removeRanges) {
        const s = parseTimestamp(r.startText);
        const e = parseTimestamp(r.endText);
        if (s === null || e === null) return { valid: false, text: 'Enter valid start & end times.' };
        parsed.push({ start: s, end: e });
      }
      const res = generateRemoveSectionRanges(focusedDuration, parsed);
      if (res.error) return { valid: false, text: res.error };
      const keptSec = res.keepRanges.reduce((sum, k) => sum + (k.end - k.start), 0);
      return {
        valid: true,
        text: `Keeps ${res.keepRanges.length} merged ${
          res.keepRanges.length === 1 ? 'section' : 'sections'
        } (${formatDurationHuman(keptSec)})`,
      };
    }

    if (splitSubMode === 'equal') {
      const interval = parseFloat(equalIntervalText);
      if (!Number.isFinite(interval) || interval <= 0) {
        return { valid: false, text: 'Enter interval in seconds (> 0).' };
      }
      const res = generateEqualSplits(focusedDuration, interval);
      if (res.error) return { valid: false, text: res.error };
      return {
        valid: true,
        text: `Creates ${res.pieces.length} ${res.pieces.length === 1 ? 'clip' : 'clips'}${
          res.mergedTrailing ? ' (last <3s piece merged into previous)' : ''
        }`,
      };
    }

    const pts = splitPointsText
      .split(/[\n,;]+/)
      .map((t) => parseTimestamp(t.trim()))
      .filter((v): v is number => v !== null);
    const res = generateSplitAtPoints(focusedDuration, pts);
    if (res.error) return { valid: false, text: res.error };
    return {
      valid: true,
      text: `Splits into ${res.pieces.length} sequential clips`,
    };
  }, [
    focusedSource,
    focusedDuration,
    genMode,
    removeRanges,
    splitSubMode,
    equalIntervalText,
    splitPointsText,
  ]);

  const handleGenerateRemove = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (targetVideos.length === 0) {
      setErrorMsg('Select at least one video first.');
      return;
    }

    const parsedRemovals: Array<{ start: number; end: number }> = [];
    for (let i = 0; i < removeRanges.length; i++) {
      const s = parseTimestamp(removeRanges[i].startText);
      const e = parseTimestamp(removeRanges[i].endText);
      if (s === null || e === null) {
        setErrorMsg(`Remove range #${i + 1}: enter valid timestamps.`);
        return;
      }
      if (e <= s) {
        setErrorMsg(`Remove range #${i + 1}: end must be after start.`);
        return;
      }
      parsedRemovals.push({ start: s, end: e });
    }

    const payloads: GeneratedCutPayload[] = [];
    const skippedReasons: string[] = [];

    for (const src of targetVideos) {
      if (src.status === 'unreadable' || !src.duration || src.duration <= 0) {
        skippedReasons.push(`${src.name} (unreadable/no duration)`);
        continue;
      }
      const res = generateRemoveSectionRanges(src.duration, parsedRemovals);
      if (res.error || res.keepRanges.length === 0) {
        skippedReasons.push(`${src.name} (${res.error ?? 'empty result'})`);
        continue;
      }
      const baseName = src.name.replace(/\.[^.]+$/, '');
      const label =
        removeClipName.trim()
          ? targetVideos.length > 1
            ? `${baseName}_${removeClipName.trim()}`
            : removeClipName.trim()
          : `${baseName}_trimmed`;
      payloads.push({
        source: src,
        name: label,
        segments: res.keepRanges,
      });
    }

    if (payloads.length === 0) {
      setErrorMsg(skippedReasons[0] || 'No valid ranges generated.');
      return;
    }

    const msg =
      `Added ${payloads.length} trimmed ${payloads.length === 1 ? 'clip' : 'clips'}` +
      (skippedReasons.length > 0 ? ` (${skippedReasons.length} skipped)` : '');
    onAddGeneratedCuts(payloads, msg);
    setStatusMsg(msg);
  };

  const handleGenerateSplit = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (targetVideos.length === 0) {
      setErrorMsg('Select at least one video first.');
      return;
    }

    let parsedPoints: number[] = [];
    let intervalSec = 60;

    if (splitSubMode === 'equal') {
      intervalSec = parseFloat(equalIntervalText);
      if (!Number.isFinite(intervalSec) || intervalSec <= 0) {
        setErrorMsg('Enter an equal chunk duration greater than 0 seconds.');
        return;
      }
    } else {
      const tokens = splitPointsText
        .split(/[\n,;]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      if (tokens.length === 0) {
        setErrorMsg('Enter one or more split timestamps.');
        return;
      }
      for (const tok of tokens) {
        const val = parseTimestamp(tok);
        if (val === null) {
          setErrorMsg(`Invalid split timestamp "${tok}".`);
          return;
        }
        parsedPoints.push(val);
      }
    }

    const payloads: GeneratedCutPayload[] = [];
    const skippedReasons: string[] = [];
    let mergedCount = 0;

    for (const src of targetVideos) {
      if (src.status === 'unreadable' || !src.duration || src.duration <= 0) {
        skippedReasons.push(`${src.name} (unreadable/no duration)`);
        continue;
      }

      const pieces =
        splitSubMode === 'equal'
          ? (() => {
              const r = generateEqualSplits(src.duration, intervalSec);
              if (r.mergedTrailing) mergedCount += 1;
              if (r.error) skippedReasons.push(`${src.name} (${r.error})`);
              return r.pieces;
            })()
          : (() => {
              const r = generateSplitAtPoints(src.duration, parsedPoints);
              if (r.error) skippedReasons.push(`${src.name} (${r.error})`);
              return r.pieces;
            })();

      const baseName = src.name.replace(/\.[^.]+$/, '');
      const prefix = splitPrefix.trim() || 'part';
      pieces.forEach((seg, idx) => {
        const num = String(idx + 1).padStart(2, '0');
        payloads.push({
          source: src,
          name: targetVideos.length > 1 ? `${baseName}_${prefix}_${num}` : `${prefix}_${num}`,
          segments: [seg],
        });
      });
    }

    if (payloads.length === 0) {
      setErrorMsg(skippedReasons[0] || 'Could not split target videos with those settings.');
      return;
    }

    const extra = [
      mergedCount > 0 ? '<3s trailing piece merged' : '',
      skippedReasons.length > 0 ? `${skippedReasons.length} skipped` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const msg = `Generated ${payloads.length} split clips across ${targetVideos.length - skippedReasons.length} ${
      targetVideos.length - skippedReasons.length === 1 ? 'video' : 'videos'
    }${extra ? ` (${extra})` : ''}`;

    onAddGeneratedCuts(payloads, msg);
    setStatusMsg(msg);
  };

  return (
    <div
      data-testid="smart-generators-panel"
      className="overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
            Remove section &amp; Split generators
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Cut out unwanted middles into one kept clip, or split videos at points / equal lengths.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canApplyBulk && (
            <div
              role="group"
              aria-label="Generator target scope"
              className="inline-flex rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5"
            >
              <button
                type="button"
                onClick={() => {
                  setApplyToAllSelected(false);
                  setErrorMsg(null);
                }}
                className={`min-h-[30px] rounded-full px-3 text-xs font-semibold whitespace-nowrap ${
                  !applyToAllSelected
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                This video
              </button>
              <button
                type="button"
                onClick={() => {
                  setApplyToAllSelected(true);
                  setErrorMsg(null);
                }}
                className={`min-h-[30px] rounded-full px-3 text-xs font-semibold whitespace-nowrap ${
                  applyToAllSelected
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                All selected ({selectedSources.length})
              </button>
            </div>
          )}

          <div
            role="tablist"
            aria-label="Generator mode"
            className="inline-flex rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={genMode === 'remove'}
              onClick={() => {
                setGenMode('remove');
                setErrorMsg(null);
                setStatusMsg(null);
              }}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap ${
                genMode === 'remove'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Remove section</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={genMode === 'split'}
              onClick={() => {
                setGenMode('split');
                setErrorMsg(null);
                setStatusMsg(null);
              }}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold whitespace-nowrap ${
                genMode === 'split'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Split className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Split</span>
            </button>
          </div>
        </div>
      </div>

      {genMode === 'remove' ? (
        <div className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--text-primary)]">
              Ranges to remove ({removeRanges.length})
            </span>
            <button
              type="button"
              onClick={() =>
                setRemoveRanges((prev) => [
                  ...prev,
                  {
                    id: nextRowId(),
                    startText: formatTimecode(currentTime, false),
                    endText: formatTimecode(currentTime + 10, false),
                  },
                ])
              }
              className="inline-flex items-center gap-1 font-semibold text-[var(--accent-text)] hover:underline"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add another range to remove</span>
            </button>
          </div>

          <div className="space-y-2">
            {removeRanges.map((row, idx) => (
              <div key={row.id} className="flex flex-wrap items-center gap-2">
                <span className="font-mono-tabular w-6 text-xs font-semibold text-[var(--text-muted)]">
                  #{idx + 1}
                </span>
                <input
                  type="text"
                  value={row.startText}
                  onChange={(e) =>
                    setRemoveRanges((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, startText: e.target.value } : r)),
                    )
                  }
                  aria-label={`Remove range ${idx + 1} start`}
                  placeholder="00:00:10"
                  className="font-mono-tabular min-h-[34px] w-32 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                />
                {!applyToAllSelected && (
                  <button
                    type="button"
                    onClick={() =>
                      setRemoveRanges((prev) =>
                        prev.map((r) =>
                          r.id === row.id
                            ? { ...r, startText: formatTimecode(currentTime, true) }
                            : r,
                        ),
                      )
                    }
                    className="text-[11px] font-semibold text-[var(--accent-text)] hover:underline"
                  >
                    In
                  </button>
                )}
                <span className="text-xs text-[var(--text-muted)]">→</span>
                <input
                  type="text"
                  value={row.endText}
                  onChange={(e) =>
                    setRemoveRanges((prev) =>
                      prev.map((r) => (r.id === row.id ? { ...r, endText: e.target.value } : r)),
                    )
                  }
                  aria-label={`Remove range ${idx + 1} end`}
                  placeholder="00:00:25"
                  className="font-mono-tabular min-h-[34px] w-32 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                />
                {!applyToAllSelected && (
                  <button
                    type="button"
                    onClick={() =>
                      setRemoveRanges((prev) =>
                        prev.map((r) =>
                          r.id === row.id
                            ? { ...r, endText: formatTimecode(currentTime, true) }
                            : r,
                        ),
                      )
                    }
                    className="text-[11px] font-semibold text-[var(--accent-text)] hover:underline"
                  >
                    Out
                  </button>
                )}
                {removeRanges.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setRemoveRanges((prev) => prev.filter((r) => r.id !== row.id))
                    }
                    aria-label={`Delete removed range ${idx + 1}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--status-err-text)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <input
              type="text"
              value={removeClipName}
              onChange={(e) => setRemoveClipName(e.target.value)}
              placeholder="Clip name or suffix (optional)"
              aria-label="Output clip name for kept sections"
              className="min-h-[36px] min-w-[180px] flex-1 max-w-xs rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 text-xs text-[var(--text-primary)]"
            />

            <div className="flex flex-wrap items-center gap-3">
              {!applyToAllSelected && focusedPreview && (
                <span
                  className={`font-mono-tabular text-xs font-medium ${
                    focusedPreview.valid
                      ? 'text-[var(--status-ok-text)]'
                      : 'text-[var(--status-err-text)]'
                  }`}
                >
                  {focusedPreview.text}
                </span>
              )}

              <button
                type="button"
                onClick={handleGenerateRemove}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 py-1.5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
              >
                <Scissors className="h-3.5 w-3.5 text-[var(--btn-primary-accent)]" aria-hidden="true" />
                <span>
                  {applyToAllSelected && selectedSources.length > 1
                    ? `Remove sections (${selectedSources.length} videos)`
                    : 'Keep remaining sections'}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Split mode"
              className="inline-flex rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={splitSubMode === 'equal'}
                onClick={() => {
                  setSplitSubMode('equal');
                  setErrorMsg(null);
                }}
                className={`min-h-[28px] rounded-full px-3 text-xs font-semibold ${
                  splitSubMode === 'equal'
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Equal lengths
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={splitSubMode === 'points'}
                onClick={() => {
                  setSplitSubMode('points');
                  setErrorMsg(null);
                }}
                className={`min-h-[28px] rounded-full px-3 text-xs font-semibold ${
                  splitSubMode === 'points'
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                At points
              </button>
            </div>

            {splitSubMode === 'equal' && (
              <span className="text-[11px] text-[var(--text-secondary)]">
                Last piece under 3s merges into previous
              </span>
            )}
          </div>

          {splitSubMode === 'equal' ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="text-xs font-semibold text-[var(--text-primary)]">Every (seconds):</label>
              <input
                type="number"
                min={1}
                max={36000}
                value={equalIntervalText}
                onChange={(e) => setEqualIntervalText(e.target.value)}
                aria-label="Equal split interval seconds"
                className="font-mono-tabular min-h-[34px] w-24 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-bold text-[var(--text-primary)]"
              />
              {[15, 30, 60, 300].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setEqualIntervalText(String(sec))}
                  className={`font-mono-tabular min-h-[28px] rounded-full border px-2.5 text-xs font-semibold ${
                    equalIntervalText === String(sec)
                      ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {sec >= 60 ? `${sec / 60}m` : `${sec}s`}
                </button>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[var(--text-secondary)]">
                  Comma or line-separated timestamps (e.g. 00:00:30, 00:01:45)
                </span>
                {!applyToAllSelected && (
                  <button
                    type="button"
                    onClick={() => {
                      const marker = formatTimecode(currentTime, true);
                      setSplitPointsText((prev) => (prev.trim() ? `${prev.trim()}, ${marker}` : marker));
                    }}
                    className="font-semibold text-[var(--accent-text)] hover:underline"
                  >
                    + Add split at playhead ({formatTimecode(currentTime, false)})
                  </button>
                )}
              </div>
              <input
                type="text"
                value={splitPointsText}
                onChange={(e) => setSplitPointsText(e.target.value)}
                placeholder="00:00:30, 00:01:15"
                aria-label="Split points timestamps"
                className="font-mono-tabular min-h-[36px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 text-xs text-[var(--text-primary)]"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <input
              type="text"
              value={splitPrefix}
              onChange={(e) => setSplitPrefix(e.target.value)}
              placeholder="Clip name prefix (e.g. part)"
              aria-label="Split clip name prefix"
              className="min-h-[36px] min-w-[160px] max-w-xs rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 text-xs text-[var(--text-primary)]"
            />

            <div className="flex flex-wrap items-center gap-3">
              {!applyToAllSelected && focusedPreview && (
                <span
                  className={`font-mono-tabular text-xs font-medium ${
                    focusedPreview.valid
                      ? 'text-[var(--status-ok-text)]'
                      : 'text-[var(--status-err-text)]'
                  }`}
                >
                  {focusedPreview.text}
                </span>
              )}

              <button
                type="button"
                onClick={handleGenerateSplit}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 py-1.5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
              >
                <Split className="h-3.5 w-3.5 text-[var(--btn-primary-accent)]" aria-hidden="true" />
                <span>
                  {applyToAllSelected && selectedSources.length > 1
                    ? `Split ${selectedSources.length} videos`
                    : 'Generate splits'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-2xl bg-[var(--status-err-bg)] px-3.5 py-2 text-xs font-medium text-[var(--status-err-text)]"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{errorMsg}</span>
        </div>
      )}

      {statusMsg && !errorMsg && (
        <div className="rounded-2xl bg-[var(--status-ok-bg)] px-3.5 py-2 text-xs font-semibold text-[var(--status-ok-text)]">
          {statusMsg}
        </div>
      )}
    </div>
  );
}
