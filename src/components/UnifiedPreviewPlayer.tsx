import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FileVideo,
  Loader2,
  Pause,
  Play,
  Scissors,
  X,
} from 'lucide-react';
import { SourceVideo } from '../types/app';
import { formatTimecode } from '../utils/time';

interface UnifiedPreviewPlayerProps {
  source: SourceVideo | null;
  sourceNavigation?: {
    position: number;
    total: number;
    onPrevious: () => void;
    onNext: () => void;
  };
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
  onSeek: (seconds: number) => void;
  onTogglePlayPause: () => void;
  onNudge: (delta: number) => void;
  onSetStartHere: () => void;
  onSetEndHere: () => void;
  onAddCut: () => void;
  onEnsureProxy?: (sourceId: string) => void;
  onCancelProxy?: (sourceId: string) => void;
  large?: boolean;
}

export function UnifiedPreviewPlayer({
  source,
  sourceNavigation,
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
  onSeek,
  onTogglePlayPause,
  onNudge,
  onSetStartHere,
  onSetEndHere,
  onAddCut,
  onEnsureProxy,
  onCancelProxy,
  large = false,
}: UnifiedPreviewPlayerProps) {
  const playUrl =
    source?.proxyUrl ||
    (source?.objectUrl && source?.browserPlayable !== false ? source.objectUrl : null);
  const hasRealPlayableVideo = Boolean(playUrl);

  const startPercent = duration > 0 ? Math.min(100, (draftStart / duration) * 100) : 0;
  const endPercent = duration > 0 ? Math.min(100, (draftEnd / duration) * 100) : 0;

  return (
    <div className="@container rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] space-y-5">
      {/* Preview Viewport */}
      <div className="relative overflow-hidden rounded-2xl bg-[#141414]">
        {!source ? (
          <div
            className={`flex flex-col items-center justify-center px-6 py-12 text-center text-white ${
              large ? 'min-h-[380px]' : 'min-h-[280px]'
            }`}
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#242424] text-[#F26B35]">
              <FileVideo className="h-6 w-6" aria-hidden="true" />
            </div>
            <h3 className="font-display mt-4 text-base font-bold">
              Select a source file or click any cut row
            </h3>
            <p className="mt-1.5 max-w-md text-xs text-[#A8A39B]">
              Single-video mode automatically expands this player when one source is selected.
            </p>
          </div>
        ) : source.status === 'unreadable' ? (
          <div
            className={`flex flex-col items-center justify-center px-6 py-12 text-center text-white ${
              large ? 'min-h-[360px]' : 'min-h-[260px]'
            }`}
          >
            <FileVideo className="h-10 w-10 text-[#F04438]" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold">{source.name} is unreadable</p>
            <p className="mt-1 max-w-md text-xs text-[#A8A39B]">
              {source.errorReason ?? 'FFmpeg could not parse the container header.'}
            </p>
          </div>
        ) : hasRealPlayableVideo && playUrl ? (
          <video
            ref={videoRef}
            src={playUrl}
            playsInline
            onLoadedMetadata={(e) => {
              const dur = e.currentTarget.duration;
              if (Number.isFinite(dur) && dur > 0) {
                onDurationDetected(dur);
              }
            }}
            onTimeUpdate={(e) => onTimeChange(e.currentTarget.currentTime)}
            onPlay={() => onPlayingChange(true)}
            onPause={() => onPlayingChange(false)}
            onEnded={() => onPlayingChange(false)}
            onClick={onTogglePlayPause}
            className={`w-full cursor-pointer bg-black object-contain ${
              large ? 'aspect-video max-h-[460px]' : 'aspect-video max-h-[320px]'
            }`}
          />
        ) : (
          <div
            className={`relative flex w-full flex-col justify-between overflow-hidden bg-[#141414] p-5 text-white ${
              large ? 'min-h-[340px]' : 'min-h-[250px]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#E5E1DA]">
              <span className="truncate font-semibold">{source.relativePath}</span>
              <span className="font-mono-tabular shrink-0 text-[#A8A39B]">
                {source.width ?? '--'}×{source.height ?? '--'} · {source.codec?.toUpperCase() ?? 'VIDEO'} ·{' '}
                {source.fps ?? 30} fps{source.isHdr ? ' · HDR' : ''}
              </span>
            </div>

            <div className="my-auto flex flex-col items-center py-4 text-center">
              {source.proxyStatus === 'building' ? (
                <>
                  <Loader2 className="h-8 w-8 animate-spin text-[#F26B35]" aria-hidden="true" />
                  <div className="mt-2.5 text-sm font-semibold text-white">
                    Building preview proxy ({source.proxyProgress ?? 0}%)
                  </div>
                  <div className="mt-2 h-1.5 w-56 overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full bg-[#F26B35] transition-[width] duration-150"
                      style={{ width: `${Math.max(4, source.proxyProgress ?? 0)}%` }}
                    />
                  </div>
                  {onCancelProxy && (
                    <button
                      type="button"
                      onClick={() => onCancelProxy(source.id)}
                      className="mt-3 inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/20"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Cancel proxy</span>
                    </button>
                  )}
                </>
              ) : source.proxyStatus === 'error' ? (
                <>
                  <AlertCircle className="h-8 w-8 text-[#F04438]" aria-hidden="true" />
                  <div className="mt-2 text-xs font-semibold text-[#FCA5A5]">
                    {source.proxyError ?? 'Preview proxy creation failed.'}
                  </div>
                  {onEnsureProxy && window.clipperDesktop && (
                    <button
                      type="button"
                      onClick={() => onEnsureProxy(source.id)}
                      className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#F26B35] px-4 text-xs font-bold text-[#141414] hover:bg-[#E05A24]"
                    >
                      <span>Retry preview proxy</span>
                    </button>
                  )}
                </>
              ) : (
                <>
                  <FileVideo className="h-8 w-8 text-[#F26B35]" aria-hidden="true" />
                  <div className="mt-2 text-sm font-semibold text-white">
                    Format requires a temporary preview proxy
                  </div>
                  <div className="mt-1 max-w-md text-xs text-[#A8A39B]">
                    Cutting and queueing still run directly on the original file without waiting.
                  </div>
                  {onEnsureProxy && window.clipperDesktop ? (
                    <button
                      type="button"
                      onClick={() => onEnsureProxy(source.id)}
                      className="mt-3 inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#F26B35] px-4 text-xs font-bold text-[#141414] hover:bg-[#E05A24]"
                    >
                      <span>Build fast preview proxy</span>
                    </button>
                  ) : (
                    <div className="mt-2 text-[11px] text-[#78746E]">
                      Desktop FFmpeg proxy unavailable in browser preview.
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="font-mono-tabular flex items-center justify-between text-[11px] text-[#A8A39B]">
              <span>In {formatTimecode(draftStart, true)}</span>
              <span>Out {formatTimecode(draftEnd, true)}</span>
            </div>
          </div>
        )}
        {source && sourceNavigation && sourceNavigation.total > 1 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-3">
            <button
              type="button"
              disabled={sourceNavigation.position <= 0}
              onClick={sourceNavigation.onPrevious}
              aria-label="Previous selected video"
              title="Previous selected video"
              className="pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white shadow-lg backdrop-blur-sm transition-colors hover:bg-black/80 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={sourceNavigation.position >= sourceNavigation.total - 1}
              onClick={sourceNavigation.onNext}
              aria-label="Next selected video"
              title="Next selected video"
              className="pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white shadow-lg backdrop-blur-sm transition-colors hover:bg-black/80 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Timecode + Scrubber */}
      <div>
        <div className="mb-2 flex flex-col gap-1 @md:flex-row @md:items-end @md:justify-between @md:gap-4">
          <div>
            <div className="text-xs font-medium text-[var(--text-muted)]">Playhead</div>
            <div className="font-mono-tabular text-xl font-bold text-[var(--text-primary)] @md:text-2xl">
              {formatTimecode(currentTime, true)}
              <span className="ml-2 whitespace-nowrap text-xs font-normal text-[var(--text-muted)] @md:text-sm">
                / {formatTimecode(duration, true)}
              </span>
            </div>
          </div>
          {source && (
            <div className="text-right @max-md:text-left">
              <div className="text-xs text-[var(--text-muted)] truncate max-w-[200px]">
                {source.name}
              </div>
              <div className="font-mono-tabular text-xs font-semibold text-[var(--text-secondary)]">
                {source.width ?? '--'}×{source.height ?? '--'}
                {source.hasAudio === false ? ' · Silent' : ''}
              </div>
            </div>
          )}
        </div>

        <div className="relative flex h-7 items-center">
          <div className="pointer-events-none absolute inset-x-0 h-2 rounded-full bg-[var(--bg-subtle)]">
            {duration > 0 && endPercent > startPercent && (
              <div
                className="absolute top-0 h-2 rounded-full bg-[#F26B35]/60"
                style={{
                  left: `${startPercent}%`,
                  width: `${Math.max(0.5, endPercent - startPercent)}%`,
                }}
              />
            )}
          </div>
          <input
            type="range"
            min={0}
            max={duration > 0 ? duration : 1}
            step={0.01}
            value={Math.min(currentTime, duration || 1)}
            disabled={!source || duration <= 0}
            onChange={(e) => onSeek(parseFloat(e.target.value))}
            aria-label="Video timeline position"
            style={{ '--range-progress': `${duration > 0 ? (Math.min(currentTime, duration) / duration) * 100 : 0}%` } as any}
            className="themed-range relative z-10 h-6 w-full disabled:cursor-not-allowed disabled:opacity-40"
          />
        </div>
      </div>

      {/* Transport & Nudge */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!hasRealPlayableVideo || !source || source.status === 'unreadable'}
          onClick={onTogglePlayPause}
          className="inline-flex min-h-[42px] min-w-[110px] items-center justify-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-5 py-2 text-xs font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
        >
          {isPlaying ? (
            <>
              <Pause className="h-4 w-4" aria-hidden="true" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="h-4 w-4" aria-hidden="true" />
              <span>Play</span>
            </>
          )}
        </button>

        <button
          type="button"
          disabled={!source}
          onClick={() => onNudge(-1)}
          title="Nudge -1s (Left Arrow or J)"
          className="inline-flex min-h-[42px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="font-mono-tabular">-1s</span>
        </button>
        <button
          type="button"
          disabled={!source}
          onClick={() => onNudge(-0.1)}
          title="Nudge -0.1s (, or Shift+Left)"
          className="font-mono-tabular inline-flex min-h-[42px] items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
        >
          -0.1s
        </button>
        <button
          type="button"
          disabled={!source}
          onClick={() => onNudge(0.1)}
          title="Nudge +0.1s (. or Shift+Right)"
          className="font-mono-tabular inline-flex min-h-[42px] items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
        >
          +0.1s
        </button>
        <button
          type="button"
          disabled={!source}
          onClick={() => onNudge(1)}
          title="Nudge +1s (Right Arrow or L)"
          className="inline-flex min-h-[42px] items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
        >
          <span className="font-mono-tabular">+1s</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Start / End / Add Cut */}
      <div className="border-t border-[var(--border-hairline)] pt-4">
        <div className="grid grid-cols-1 gap-3 @md:grid-cols-12 @md:items-end">
          <div className="@md:col-span-4 rounded-2xl bg-[var(--bg-input)] p-3">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>In point</span>
              <kbd className="font-mono-tabular rounded bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                I
              </kbd>
            </div>
            <button
              type="button"
              disabled={!source}
              onClick={() => onSeek(draftStart)}
              className="font-mono-tabular mt-1 block text-lg font-bold text-[var(--text-primary)] hover:text-[var(--accent-text)] disabled:opacity-40"
            >
              {formatTimecode(draftStart, true)}
            </button>
            <button
              type="button"
              disabled={!source}
              onClick={onSetStartHere}
              aria-label="Mark In (shortcut I)"
              className="mt-2 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40"
            >
              <span>Mark In</span>
              <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">(I)</span>
            </button>
          </div>

          <div className="@md:col-span-4 rounded-2xl bg-[var(--bg-input)] p-3">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>Out point</span>
              <kbd className="font-mono-tabular rounded bg-[var(--bg-card)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                O
              </kbd>
            </div>
            <button
              type="button"
              disabled={!source}
              onClick={() => onSeek(draftEnd)}
              className="font-mono-tabular mt-1 block text-lg font-bold text-[var(--text-primary)] hover:text-[var(--accent-text)] disabled:opacity-40"
            >
              {formatTimecode(draftEnd, true)}
            </button>
            <button
              type="button"
              disabled={!source}
              onClick={onSetEndHere}
              aria-label="Mark Out (shortcut O)"
              className="mt-2 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-1 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40"
            >
              <span>Mark Out</span>
              <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">(O)</span>
            </button>
          </div>

          <div className="@md:col-span-4 space-y-2">
            <input
              type="text"
              value={draftName}
              onChange={(e) => onDraftNameChange(e.target.value)}
              placeholder="Cut name (optional)"
              aria-label="Manual cut name"
              className="min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--border-strong)] focus:bg-[var(--bg-card)] focus-visible:outline-none"
            />
            <button
              type="button"
              disabled={!source || source.status === 'unreadable'}
              onClick={onAddCut}
              className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-4 py-2 text-sm font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
            >
              <Scissors className="h-4 w-4 text-[var(--btn-primary-accent)]" aria-hidden="true" />
              <span>Add cut</span>
            </button>
          </div>
        </div>

        {draftError && (
          <p className="mt-2.5 text-xs font-medium text-[var(--status-err-text)]" role="alert">
            {draftError}
          </p>
        )}
      </div>
    </div>
  );
}
