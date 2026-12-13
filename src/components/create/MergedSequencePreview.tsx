import { Film, Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SourceVideo } from '../../types/app';
import { formatDurationHuman, formatTimecode } from '../../utils/time';

export interface SequencePreviewPart {
  id: string;
  label: string;
  source: SourceVideo | null;
  start: number;
  end: number;
}

interface MergedSequencePreviewProps {
  title: string;
  parts: SequencePreviewPart[];
  onClose?: () => void;
}

interface IndexedSlice extends SequencePreviewPart {
  index: number;
  duration: number;
  offsetStart: number;
  offsetEnd: number;
}

export function MergedSequencePreview({
  title,
  parts,
  onClose,
}: MergedSequencePreviewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [globalTime, setGlobalTime] = useState(0);

  const { slices, totalDuration } = useMemo(() => {
    const out: IndexedSlice[] = [];
    let cursor = 0;
    parts.forEach((p, idx) => {
      const dur = Math.max(0.1, p.end - p.start);
      out.push({
        ...p,
        index: idx,
        duration: dur,
        offsetStart: cursor,
        offsetEnd: cursor + dur,
      });
      cursor += dur;
    });
    return { slices: out, totalDuration: cursor };
  }, [parts]);

  useEffect(() => {
    setIsPlaying(false);
    setGlobalTime(0);
  }, [title, parts.length, totalDuration]);

  const activeSlice = useMemo(() => {
    if (slices.length === 0) return null;
    for (const s of slices) {
      if (globalTime < s.offsetEnd - 0.005) return s;
    }
    return slices[slices.length - 1];
  }, [slices, globalTime]);

  const localSourceTime = useMemo(() => {
    if (!activeSlice) return 0;
    const offsetInPart = Math.max(0, Math.min(activeSlice.duration, globalTime - activeSlice.offsetStart));
    return activeSlice.start + offsetInPart;
  }, [activeSlice, globalTime]);

  // Continuous playback clock across sequential parts (syncs <video> if playable, otherwise proxy frame)
  useEffect(() => {
    if (!isPlaying || slices.length === 0 || totalDuration <= 0) return;
    let last = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setGlobalTime((prev) => {
        const next = prev + dt;
        if (next >= totalDuration) {
          setIsPlaying(false);
          return 0;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, slices.length, totalDuration]);

  const activePlayUrl =
    activeSlice?.source?.proxyUrl ||
    (activeSlice?.source?.objectUrl && activeSlice.source.browserPlayable !== false
      ? activeSlice.source.objectUrl
      : null);
  const activeHasRealVideo = Boolean(activePlayUrl);

  // Keep real <video> element aligned to activeSlice.start + offset
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !activeHasRealVideo) return;
    if (Math.abs(el.currentTime - localSourceTime) > 0.35) {
      try {
        el.currentTime = localSourceTime;
      } catch {
        // ignore seek timing exceptions
      }
    }
    if (isPlaying && el.paused) {
      el.play().catch(() => {});
    } else if (!isPlaying && !el.paused) {
      el.pause();
    }
  }, [activeHasRealVideo, activeSlice?.id, isPlaying, localSourceTime]);

  if (slices.length === 0) {
    return (
      <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 text-center text-xs text-[var(--text-secondary)]">
        Add valid parts to preview the merged sequence.
      </div>
    );
  }

  return (
    <div
      data-testid="merged-sequence-preview"
      className="overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[#141414] p-5 text-white shadow-xl space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-[#F26B35] font-semibold">
            <Film className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Merged sequence preview</span>
          </div>
          <h3 className="font-display mt-0.5 truncate text-base font-bold text-white">
            {title || 'merged_output'}
          </h3>
        </div>

        <div className="flex items-center gap-3">
          <div className="text-right">
            <div className="text-[11px] text-[#A8A39B]">Total combined length</div>
            <div className="font-mono-tabular text-sm font-bold text-white">
              {formatTimecode(totalDuration, true)}{' '}
              <span className="text-[#A8A39B] font-normal">
                ({formatDurationHuman(totalDuration)} · {slices.length}{' '}
                {slices.length === 1 ? 'part' : 'parts'})
              </span>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close merged preview"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/20 text-[#D8D3CA] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Viewport */}
      <div className="relative overflow-hidden rounded-2xl bg-black">
        {activeHasRealVideo && activePlayUrl && activeSlice?.source ? (
          <video
            ref={videoRef}
            key={activeSlice.source.id}
            src={activePlayUrl}
            playsInline
            muted={false}
            onClick={() => setIsPlaying((p) => !p)}
            className="aspect-video max-h-[280px] w-full cursor-pointer object-contain bg-black"
          />
        ) : (
          <div
            onClick={() => setIsPlaying((p) => !p)}
            role="button"
            tabIndex={0}
            aria-label="Toggle merged preview playback"
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsPlaying((p) => !p);
              }
            }}
            className="flex aspect-video max-h-[250px] w-full cursor-pointer flex-col justify-between bg-[#141414] p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#D8D3CA]">
              <span className="font-mono-tabular font-bold text-[#F26B35]">
                Part {activeSlice ? activeSlice.index + 1 : 1} of {slices.length}
              </span>
              <span className="truncate font-semibold">
                {activeSlice?.source?.name ?? activeSlice?.label}
              </span>
              <span className="font-mono-tabular text-[#A8A39B]">
                {activeSlice?.source?.width ?? 1920}×{activeSlice?.source?.height ?? 1080} ·{' '}
                {activeSlice?.source?.fps ?? 30} fps
              </span>
            </div>

            <div className="my-auto text-center">
              <div className="font-mono-tabular text-3xl font-bold text-white">
                {formatTimecode(globalTime, true)}
              </div>
              <div className="font-mono-tabular mt-1 text-xs text-[#A8A39B]">
                Source frame: {formatTimecode(localSourceTime, true)} (
                {formatTimecode(activeSlice?.start ?? 0, false)} →{' '}
                {formatTimecode(activeSlice?.end ?? 0, false)})
              </div>
            </div>

            <div className="text-center text-[11px] text-[#A8A39B]">
              {isPlaying ? 'Playing sequential parts…' : 'Click viewport or press Play to preview sequence'}
            </div>
          </div>
        )}
      </div>

      {/* Multi-part proportional timeline scrubber */}
      <div className="space-y-2">
        <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#262626]">
          {slices.map((s) => {
            const pct = totalDuration > 0 ? (s.duration / totalDuration) * 100 : 0;
            const isActive = activeSlice?.id === s.id;
            return (
              <button
                key={s.id}
                type="button"
                title={`Jump to Part ${s.index + 1}: ${s.label} (${formatDurationHuman(s.duration)})`}
                onClick={() => setGlobalTime(s.offsetStart)}
                style={{ width: `${Math.max(2, pct)}%` }}
                className={`h-full border-r border-[#141414] transition-colors ${
                  isActive ? 'bg-[#F26B35]' : 'bg-[#45423E] hover:bg-[#6A655E]'
                }`}
              />
            );
          })}
        </div>

        <input
          type="range"
          min={0}
          max={totalDuration > 0 ? totalDuration : 1}
          step={0.01}
          value={Math.min(globalTime, totalDuration || 1)}
          onChange={(e) => setGlobalTime(parseFloat(e.target.value))}
          aria-label="Merged sequence timeline"
          style={{ '--range-progress': `${totalDuration > 0 ? (Math.min(globalTime, totalDuration) / totalDuration) * 100 : 0}%` } as any}
          className="themed-range h-5 w-full"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (!activeSlice) return;
                const prevIdx = Math.max(0, activeSlice.index - 1);
                setGlobalTime(slices[prevIdx].offsetStart);
              }}
              aria-label="Previous part"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20"
            >
              <SkipBack className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="inline-flex min-h-[36px] min-w-[96px] items-center justify-center gap-1.5 rounded-full bg-[#F26B35] px-4 text-xs font-bold text-[#141414] hover:bg-[#E05A24]"
            >
              {isPlaying ? (
                <>
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Play all</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!activeSlice) return;
                const nextIdx = Math.min(slices.length - 1, activeSlice.index + 1);
                setGlobalTime(slices[nextIdx].offsetStart);
              }}
              aria-label="Next part"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20"
            >
              <SkipForward className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <span className="font-mono-tabular text-xs text-[#D8D3CA]">
            {formatTimecode(globalTime, true)} / {formatTimecode(totalDuration, true)}
          </span>
        </div>
      </div>

      {/* Ordered sequence parts strip */}
      <ol className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {slices.map((s) => {
          const isCurrent = activeSlice?.id === s.id;
          return (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => setGlobalTime(s.offsetStart)}
                className={`flex w-full items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-left text-xs transition-colors ${
                  isCurrent
                    ? 'border-[#F26B35] bg-[#F26B35]/15 text-white'
                    : 'border-white/10 bg-white/5 text-[#D8D3CA] hover:border-white/30'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">
                    <span className="font-mono-tabular mr-1.5 text-[#F26B35]">
                      {String(s.index + 1).padStart(2, '0')}
                    </span>
                    {s.label}
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px] text-[#A8A39B]">
                    {formatTimecode(s.start, false)} → {formatTimecode(s.end, false)}
                  </div>
                </div>
                <span className="font-mono-tabular shrink-0 text-[11px] font-bold text-white">
                  {formatDurationHuman(s.duration)}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
