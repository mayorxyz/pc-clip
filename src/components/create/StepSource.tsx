import {
  AlertCircle,
  ArrowRight,
  Check,
  FileVideo,
  Info,
  Loader2,
  Pause,
  Play,
  Scissors,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SourceVideo } from '../../types/app';
import { EditableCut, TargetCutParseItem } from '../../utils/cutsParser';
import { formatTimecode, parseTimestamp } from '../../utils/time';
import { SourceZone } from '../SourceZone';
import { VideoCutsEntryTabs } from './VideoCutsEntryTabs';

export interface QuickAddedEntry {
  id: string;
  clipName: string;
  sourceName: string;
  startSeconds: number;
  endSeconds: number;
  destination: 'cuts' | 'queue';
}

interface StepSourceProps {
  sources: SourceVideo[];
  usedSourceIds: Set<string>;
  selectedSourceIds: string[];
  focusedSourceId: string | null;
  includeSubfolders: boolean;
  savedVideosFolder: string;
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
  onEnsureProxy?: (sourceId: string) => void;
  onCancelProxy?: (sourceId: string) => void;
  cuts: EditableCut[];
  quickEntries: QuickAddedEntry[];
  onQuickAddToCuts: (source: SourceVideo, start: number, end: number, name: string) => void;
  onQuickCutNow: (source: SourceVideo, start: number, end: number, name: string) => void;
  onQuickAddPastedToCuts: (source: SourceVideo, items: TargetCutParseItem[]) => void;
  onQuickCutNowPasted: (source: SourceVideo, items: TargetCutParseItem[]) => void;
  onNext: () => void;
}

const HIDE_SCROLLBAR = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

export function StepSource({
  sources,
  usedSourceIds,
  selectedSourceIds,
  focusedSourceId,
  includeSubfolders,
  savedVideosFolder,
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
  cuts,
  quickEntries,
  onQuickAddToCuts,
  onQuickCutNow,
  onQuickAddPastedToCuts,
  onQuickCutNowPasted,
  onNext,
}: StepSourceProps) {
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

  const showQuickCut = selectedSources.length >= 1 && selectedSources.length <= 3;

  const activeQuickSource = useMemo(() => {
    if (!showQuickCut) return null;
    if (focusedSourceId) {
      const found = selectedSources.find((s) => s.id === focusedSourceId);
      if (found) return found;
    }
    return selectedSources[0] ?? null;
  }, [showQuickCut, focusedSourceId, selectedSources]);

  const quickVideoRef = useRef<HTMLVideoElement | null>(null);
  const [quickPlaying, setQuickPlaying] = useState(false);
  const [quickCurrentTime, setQuickCurrentTime] = useState(0);
  const [quickDetectedDuration, setQuickDetectedDuration] = useState(0);
  const [quickStartText, setQuickStartText] = useState('00:00:00');
  const [quickEndText, setQuickEndText] = useState('00:00:10');
  const [quickName, setQuickName] = useState('');
  const [quickError, setQuickError] = useState<string | null>(null);

  const quickDuration =
    quickDetectedDuration > 0 ? quickDetectedDuration : (activeQuickSource?.duration ?? 0);

  useEffect(() => {
    setQuickPlaying(false);
    setQuickCurrentTime(0);
    const dur = activeQuickSource?.duration ?? 0;
    setQuickDetectedDuration(dur);
    const defaultEnd = dur > 0 ? Math.min(12, Math.max(1, Number((dur / 3).toFixed(1)))) : 8;
    setQuickStartText('00:00:00');
    setQuickEndText(formatTimecode(defaultEnd, false));
    setQuickError(null);
  }, [activeQuickSource?.id, activeQuickSource?.duration]);

  const quickPlayUrl =
    activeQuickSource?.proxyUrl ||
    (activeQuickSource?.objectUrl && activeQuickSource?.browserPlayable !== false
      ? activeQuickSource.objectUrl
      : null);
  const hasPlayableVideo = Boolean(quickPlayUrl);

  const toggleQuickPlay = () => {
    if (!activeQuickSource || activeQuickSource.status === 'unreadable') return;
    const el = quickVideoRef.current;
    if (el && hasPlayableVideo) {
      if (el.paused) {
        el.play().catch(() => setQuickPlaying(false));
      } else {
        el.pause();
      }
    }
  };

  const seekQuick = (t: number) => {
    const clamped = Math.max(0, quickDuration > 0 ? Math.min(quickDuration, t) : t);
    setQuickCurrentTime(clamped);
    if (quickVideoRef.current && hasPlayableVideo) {
      try {
        quickVideoRef.current.currentTime = clamped;
      } catch {
        // ignore seek errors before metadata is ready
      }
    }
  };

  const validateQuickInput = (): { start: number; end: number; source: SourceVideo } | null => {
    if (!activeQuickSource) {
      setQuickError('Select a video above first.');
      return null;
    }
    if (activeQuickSource.status === 'unreadable') {
      setQuickError(`"${activeQuickSource.name}" is unreadable.`);
      return null;
    }
    const start = parseTimestamp(quickStartText);
    const end = parseTimestamp(quickEndText);
    if (start === null) {
      setQuickError('Enter a valid start time (e.g. 00:15, 1:10.5, or 75).');
      return null;
    }
    if (end === null) {
      setQuickError('Enter a valid end time (e.g. 00:45, 1:55, or 115).');
      return null;
    }
    if (end <= start) {
      setQuickError('End time must be after start time.');
      return null;
    }
    if (quickDuration > 0 && end > quickDuration + 0.1) {
      setQuickError(`End time exceeds video length (${formatTimecode(quickDuration, false)}).`);
      return null;
    }
    setQuickError(null);
    return { start, end, source: activeQuickSource };
  };

  const handleQuickAdd = () => {
    const parsed = validateQuickInput();
    if (!parsed) return;
    onQuickAddToCuts(parsed.source, parsed.start, parsed.end, quickName);
    setQuickName('');
  };

  const handleCutNow = () => {
    const parsed = validateQuickInput();
    if (!parsed) return;
    onQuickCutNow(parsed.source, parsed.start, parsed.end, quickName);
    setQuickName('');
  };

  const existingCutsForSelected = useMemo(() => {
    const selSet = new Set(selectedSourceIds);
    return cuts.filter((c) => selSet.has(c.sourceVideoId));
  }, [cuts, selectedSourceIds]);

  return (
    <div className="min-w-0 space-y-5 overflow-x-clip">
      {/* Main Virtualized Source Index */}
      <SourceZone
        sources={sources}
        usedSourceIds={usedSourceIds}
        selectedSourceIds={selectedSourceIds}
        focusedSourceId={focusedSourceId}
        includeSubfolders={includeSubfolders}
        savedVideosFolder={savedVideosFolder}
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
      />

      {/* Quick Cut Panel (1 to 3 videos selected) */}
      {showQuickCut && activeQuickSource && (
        <section
          aria-label="Quick cut"
          className="min-w-0 space-y-5 overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] sm:p-6"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Quick cut</h2>
                <span className="text-xs font-medium text-[var(--text-muted)]">
                  Cut straight from Step 1 or stage into Step 2
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                &ldquo;Cut now&rdquo; runs immediately with Original ratio, Fast copy, and no padding.
              </p>
            </div>

            {selectedSources.length > 1 && (
              <div
                className={`flex max-w-full items-center gap-1.5 overflow-x-auto pb-0.5 ${HIDE_SCROLLBAR}`}
                role="tablist"
                aria-label="Selected videos for quick cut"
              >
                {selectedSources.map((src) => {
                  const isActive = src.id === activeQuickSource.id;
                  return (
                    <button
                      key={src.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => onFocusSource(src.id)}
                      className={`inline-flex min-h-[34px] max-w-[190px] shrink-0 items-center truncate rounded-full px-3.5 text-xs font-semibold transition-colors ${
                        isActive
                          ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="truncate">{src.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            {/* Large Quick Preview */}
            <div className="min-w-0 space-y-3 lg:col-span-7">
              <div className="relative overflow-hidden rounded-2xl bg-[#141414]">
                {activeQuickSource.status === 'unreadable' ? (
                  <div className="flex min-h-[260px] flex-col items-center justify-center p-6 text-center text-white">
                    <FileVideo className="h-9 w-9 text-[#F04438]" aria-hidden="true" />
                    <p className="mt-2.5 text-sm font-semibold">
                      {activeQuickSource.name} is unreadable
                    </p>
                    <p className="mt-1 text-xs text-[#A8A39B]">
                      {activeQuickSource.errorReason ?? 'Container header could not be parsed.'}
                    </p>
                  </div>
                ) : hasPlayableVideo && quickPlayUrl ? (
                  <video
                    ref={quickVideoRef}
                    src={quickPlayUrl}
                    playsInline
                    onLoadedMetadata={(e) => {
                      const d = e.currentTarget.duration;
                      if (Number.isFinite(d) && d > 0) setQuickDetectedDuration(d);
                    }}
                    onTimeUpdate={(e) => setQuickCurrentTime(e.currentTarget.currentTime)}
                    onPlay={() => setQuickPlaying(true)}
                    onPause={() => setQuickPlaying(false)}
                    onEnded={() => setQuickPlaying(false)}
                    onClick={toggleQuickPlay}
                    className="aspect-video max-h-[360px] w-full cursor-pointer bg-black object-contain"
                  />
                ) : (
                  <div className="flex min-h-[280px] flex-col justify-between bg-[#141414] p-5 text-white">
                    <div className="flex min-w-0 items-center justify-between gap-3 text-xs text-[#E5E1DA]">
                      <span className="min-w-0 truncate font-semibold">
                        {activeQuickSource.relativePath}
                      </span>
                      <span className="font-mono-tabular shrink-0 text-[#A8A39B]">
                        {activeQuickSource.width ?? '--'}×{activeQuickSource.height ?? '--'} ·{' '}
                        {activeQuickSource.codec?.toUpperCase() ?? 'VIDEO'}
                        {activeQuickSource.isHdr ? ' · HDR' : ''}
                      </span>
                    </div>

                    <div className="my-auto flex flex-col items-center py-4 text-center">
                      {activeQuickSource.proxyStatus === 'building' ? (
                        <>
                          <Loader2 className="h-7 w-7 animate-spin text-[#F26B35]" aria-hidden="true" />
                          <p className="mt-2.5 text-sm font-semibold">
                            Building preview proxy ({activeQuickSource.proxyProgress ?? 0}%)
                          </p>
                          <div className="mt-2 h-1.5 w-52 overflow-hidden rounded-full bg-white/15">
                            <div
                              className="h-full rounded-full bg-[#F26B35] transition-[width] duration-150"
                              style={{ width: `${Math.max(4, activeQuickSource.proxyProgress ?? 0)}%` }}
                            />
                          </div>
                          {onCancelProxy && (
                            <button
                              type="button"
                              onClick={() => onCancelProxy(activeQuickSource.id)}
                              className="mt-3 inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/20"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Cancel proxy</span>
                            </button>
                          )}
                        </>
                      ) : activeQuickSource.proxyStatus === 'error' ? (
                        <>
                          <AlertCircle className="h-7 w-7 text-[#F04438]" aria-hidden="true" />
                          <p className="mt-2 text-xs font-semibold text-[#FCA5A5]">
                            {activeQuickSource.proxyError ?? 'Preview proxy failed.'}
                          </p>
                          {onEnsureProxy && window.clipperDesktop && (
                            <button
                              type="button"
                              onClick={() => onEnsureProxy(activeQuickSource.id)}
                              className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#F26B35] px-4 text-xs font-bold text-[#141414] hover:bg-[#E05A24]"
                            >
                              <span>Retry preview proxy</span>
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <FileVideo className="h-7 w-7 text-[#F26B35]" aria-hidden="true" />
                          <p className="mt-2 text-sm font-semibold">
                            {activeQuickSource.codec?.toUpperCase() || 'Container'} requires a proxy for live playback
                          </p>
                          <p className="mt-1 max-w-md text-xs text-[#A8A39B]">
                            Quick Cut and Queue exports run directly without waiting for a proxy.
                          </p>
                          {onEnsureProxy && window.clipperDesktop ? (
                            <button
                              type="button"
                              onClick={() => onEnsureProxy(activeQuickSource.id)}
                              className="mt-3 inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#F26B35] px-4 text-xs font-bold text-[#141414] hover:bg-[#E05A24]"
                            >
                              <span>Build fast preview proxy</span>
                            </button>
                          ) : (
                            <p className="mt-2 text-[11px] text-[#78746E]">
                              Desktop FFmpeg app builds low-res proxies for MKV/AVI/HEVC/HDR.
                            </p>
                          )}
                        </>
                      )}
                    </div>

                    <div className="font-mono-tabular flex items-center justify-between gap-2 text-[11px] text-[#A8A39B]">
                      <span>Start {quickStartText || '00:00:00'}</span>
                      <span>End {quickEndText || '--'}</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={!hasPlayableVideo || activeQuickSource.status === 'unreadable'}
                  onClick={toggleQuickPlay}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-4 text-xs font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {quickPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
                      <span>Play</span>
                    </>
                  )}
                </button>

                <input
                  type="range"
                  min={0}
                  max={quickDuration > 0 ? quickDuration : 1}
                  step={0.05}
                  value={Math.min(quickCurrentTime, quickDuration || 1)}
                  disabled={quickDuration <= 0}
                  onChange={(e) => seekQuick(parseFloat(e.target.value))}
                  aria-label="Quick cut timeline scrubber"
                  style={{ '--range-progress': `${quickDuration > 0 ? (Math.min(quickCurrentTime, quickDuration) / quickDuration) * 100 : 0}%` } as any}
                  className="themed-range h-5 min-w-0 flex-1 disabled:cursor-not-allowed disabled:opacity-40"
                />

                <span className="font-mono-tabular shrink-0 text-xs font-semibold text-[var(--text-secondary)]">
                  {formatTimecode(quickCurrentTime, false)} / {formatTimecode(quickDuration, false)}
                </span>
              </div>
            </div>

            {/* Quick Cut Type/Paste Tabs & Actions */}
            <div className="min-w-0 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 sm:p-5 lg:col-span-5">
              <VideoCutsEntryTabs
                videoName={activeQuickSource.name}
                videoDuration={quickDuration > 0 ? quickDuration : activeQuickSource.duration}
                currentTime={quickCurrentTime}
                startText={quickStartText}
                endText={quickEndText}
                nameText={quickName}
                onStartTextChange={(v) => {
                  setQuickStartText(v);
                  setQuickError(null);
                }}
                onEndTextChange={(v) => {
                  setQuickEndText(v);
                  setQuickError(null);
                }}
                onNameTextChange={setQuickName}
                typeError={quickError}
                onSubmitTyped={handleQuickAdd}
                primaryTypeLabel="Add to cuts"
                secondaryTypeLabel="Cut now"
                onSecondaryTyped={handleCutNow}
                onAddPastedItems={(items) => onQuickAddPastedToCuts(activeQuickSource, items)}
                secondaryPasteLabel="Cut all now"
                onSecondaryPasteItems={(items) => onQuickCutNowPasted(activeQuickSource, items)}
                disabled={activeQuickSource.status === 'unreadable'}
              />
            </div>
          </div>

          {/* Added Quick Cuts Under Panel */}
          {(quickEntries.length > 0 || existingCutsForSelected.length > 0) && (
            <div className="space-y-2.5 border-t border-[var(--border-hairline)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">
                  Added quick cuts (
                  {quickEntries.length > 0 ? quickEntries.length : existingCutsForSelected.length})
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Staged cuts continue into Step 2 &amp; Step 3
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {quickEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex min-w-0 items-center justify-between gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[var(--text-primary)]">
                        {entry.clipName}
                      </div>
                      <div className="font-mono-tabular truncate text-[11px] text-[var(--text-secondary)]">
                        {entry.sourceName} · {formatTimecode(entry.startSeconds, false)} →{' '}
                        {formatTimecode(entry.endSeconds, false)}
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        entry.destination === 'queue'
                          ? 'bg-[var(--status-ok-bg)] text-[var(--status-ok-text)]'
                          : 'bg-[var(--bg-card)] text-[var(--text-primary)]'
                      }`}
                    >
                      {entry.destination === 'queue' ? (
                        <>
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>Queued</span>
                        </>
                      ) : (
                        <>
                          <Scissors className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
                          <span>In cuts</span>
                        </>
                      )}
                    </span>
                  </div>
                ))}

                {quickEntries.length === 0 &&
                  existingCutsForSelected.slice(0, 6).map((c) => (
                    <div
                      key={c.id}
                      className="flex min-w-0 items-center justify-between gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-[var(--text-primary)]">{c.name}</div>
                        <div className="font-mono-tabular truncate text-[11px] text-[var(--text-secondary)]">
                          {c.segments[0]?.startText} → {c.segments[0]?.endText}
                        </div>
                      </div>
                      <span className="shrink-0 rounded-full bg-[var(--bg-card)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                        In cuts
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Note when >3 videos selected */}
      {selectedSources.length > 3 && (
        <div className="flex items-start gap-3 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-4 text-xs leading-relaxed text-[var(--text-secondary)] shadow-[var(--shadow-card)]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
          <div className="min-w-0">
            <span className="font-semibold text-[var(--text-primary)]">
              {selectedSources.length.toLocaleString()} videos selected for batch workflow.
            </span>{' '}
            Quick cut is hidden when more than 3 videos are selected — continue to{' '}
            <strong className="text-[var(--text-primary)]">Step 2: Cuts</strong> to paste multi-file cuts or
            expand any video card to add timestamps.
          </div>
        </div>
      )}

      {/* Step Footer Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-4 shadow-[var(--shadow-card)] sm:px-6">
        <div className="min-w-0 text-xs text-[var(--text-secondary)]">
          {selectedSources.length === 0
            ? 'Select at least 1 video above to unlock Step 2.'
            : `${selectedSources.length.toLocaleString()} ${selectedSources.length === 1 ? 'video' : 'videos'} selected and ready for cutting.`}
        </div>

        <button
          type="button"
          disabled={selectedSources.length === 0}
          onClick={onNext}
          className="inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-6 py-2 text-sm font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
        >
          <span>Next: Cuts</span>
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}