import {
  Camera,
  Download,
  Film,
  Maximize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatBytes, formatDurationHuman, formatTimecode } from '../utils/time';

interface VideoModalProps {
  title: string;
  fileName: string;
  blob: Blob;
  durationSeconds: number;
  layout: string;
  sizeBytes: number;
  onClose: () => void;
  onDownload: () => void;
}

const SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const;

export function VideoModal({
  title,
  fileName,
  blob,
  durationSeconds,
  layout,
  sizeBytes,
  onClose,
  onDownload,
}: VideoModalProps) {
  const isMockBlob =
    blob.type === 'application/x-clipper-mock' || blob.size === 0;

  const objectUrl = useMemo(
    () => (isMockBlob ? null : URL.createObjectURL(blob)),
    [blob, isMockBlob],
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(
    durationSeconds > 0 ? durationSeconds : 8,
  );
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [volume, setVolume] = useState<number>(1);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isLooping, setIsLooping] = useState<boolean>(false);
  const [snapshotNotice, setSnapshotNotice] = useState<string | null>(null);

  const effectiveDuration = Math.max(
    0.1,
    mediaDuration > 0 ? mediaDuration : durationSeconds || 8,
  );

  useEffect(() => {
    setCurrentTime(0);
    setMediaDuration(durationSeconds > 0 ? durationSeconds : 8);
    setIsPlaying(!isMockBlob);
    setSnapshotNotice(null);
  }, [objectUrl, durationSeconds, isMockBlob]);

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  // Sync playbackRate, volume, mute, loop onto real <video>
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
  }, [playbackRate, objectUrl]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.volume = Math.max(0, Math.min(1, volume));
    el.muted = isMuted;
  }, [volume, isMuted, objectUrl]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.loop = isLooping;
  }, [isLooping, objectUrl]);

  // Auto-play real video when URL is ready
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !objectUrl) return;
    el.play()
      .then(() => setIsPlaying(true))
      .catch(() => setIsPlaying(false));
  }, [objectUrl]);

  // Simulated clock for mock blobs
  useEffect(() => {
    if (!isMockBlob || !isPlaying) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = ((now - last) / 1000) * playbackRate;
      last = now;
      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= effectiveDuration) {
          if (isLooping) return 0;
          setIsPlaying(false);
          return effectiveDuration;
        }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isMockBlob, isPlaying, playbackRate, effectiveDuration, isLooping]);

  const togglePlay = useCallback(() => {
    if (isMockBlob) {
      setIsPlaying((prev) => {
        if (!prev && currentTime >= effectiveDuration - 0.05) {
          setCurrentTime(0);
        }
        return !prev;
      });
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => setIsPlaying(false));
    } else {
      el.pause();
    }
  }, [isMockBlob, currentTime, effectiveDuration]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(effectiveDuration, timeSec));
      setCurrentTime(clamped);
      if (videoRef.current && objectUrl) {
        try {
          videoRef.current.currentTime = clamped;
        } catch {
          // ignore if metadata not yet seekable
        }
      }
    },
    [effectiveDuration, objectUrl],
  );

  const nudgeBy = useCallback(
    (deltaSec: number) => {
      seekTo(currentTime + deltaSec);
    },
    [currentTime, seekTo],
  );

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (!next && volume === 0) setVolume(0.75);
      return next;
    });
  }, [volume]);

  const handleVolumeChange = (nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolume(clamped);
    setIsMuted(clamped === 0);
  };

  const toggleFullscreen = useCallback(async () => {
    const target = stageRef.current;
    if (!target) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (target.requestFullscreen) {
        await target.requestFullscreen();
      }
    } catch {
      // ignore if fullscreen is blocked
    }
  }, []);

  const handleSnapshot = useCallback(() => {
    const baseName = fileName.replace(/\.[^.]+$/, '') || 'frame';
    if (videoRef.current && objectUrl) {
      const el = videoRef.current;
      const w = el.videoWidth || 1280;
      const h = el.videoHeight || 720;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        try {
          ctx.drawImage(el, 0, 0, w, h);
          canvas.toBlob((pngBlob) => {
            if (!pngBlob) return;
            const url = URL.createObjectURL(pngBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${baseName}_${Math.floor(currentTime)}s.png`;
            a.click();
            URL.revokeObjectURL(url);
            setSnapshotNotice('Frame saved as PNG');
            window.setTimeout(() => setSnapshotNotice(null), 2200);
          }, 'image/png');
          return;
        } catch {
          // fallback below
        }
      }
    }
    setSnapshotNotice('Snapshot unavailable for simulated clip');
    window.setTimeout(() => setSnapshotNotice(null), 2200);
  }, [fileName, objectUrl, currentTime]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        nudgeBy(-5);
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        nudgeBy(5);
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, togglePlay, nudgeBy, toggleMute, toggleFullscreen]);

  const progressPct = Math.max(
    0,
    Math.min(100, (currentTime / effectiveDuration) * 100),
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="clip-player-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141414]/75 p-3 backdrop-blur-sm sm:p-5"
      onClick={onClose}
    >
      <div
        className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-5 py-3.5 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2
                id="clip-player-title"
                className="font-display truncate text-base font-bold text-[var(--text-primary)] sm:text-lg"
              >
                {title}
              </h2>
              {snapshotNotice && (
                <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                  {snapshotNotice}
                </span>
              )}
            </div>
            <p className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span className="truncate">{fileName}</span>
              <span aria-hidden="true">·</span>
              <span>{formatDurationHuman(effectiveDuration)}</span>
              <span aria-hidden="true">·</span>
              <span>{layout}</span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(sizeBytes)}</span>
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleSnapshot}
              disabled={isMockBlob}
              title={isMockBlob ? 'Available on rendered video files' : 'Capture frame PNG'}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Snapshot</span>
            </button>

            <button
              type="button"
              onClick={onDownload}
              className="inline-flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-full bg-[var(--btn-primary-bg)] px-4 text-xs font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export file</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close player"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-strong)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Stage + Unified Controls */}
        <div
          ref={stageRef}
          className="flex flex-1 flex-col justify-between bg-[#141414] p-4 text-white sm:p-5"
        >
          <div className="relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden rounded-2xl bg-black">
            {objectUrl ? (
              <video
                ref={videoRef}
                src={objectUrl}
                playsInline
                onClick={togglePlay}
                onLoadedMetadata={(e) => {
                  const d = e.currentTarget.duration;
                  if (Number.isFinite(d) && d > 0) setMediaDuration(d);
                }}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => {
                  if (!isLooping) setIsPlaying(false);
                }}
                className="max-h-[58vh] w-full cursor-pointer object-contain focus-visible:outline-none"
              />
            ) : (
              <div
                onClick={togglePlay}
                className="flex h-full min-h-[260px] w-full cursor-pointer flex-col items-center justify-center bg-gradient-to-br from-[#1F1D1B] via-[#161616] to-[#261A14] p-6 text-center"
              >
                <Film className="h-10 w-10 text-[#F26B35]" aria-hidden="true" />
                <div className="mt-3 text-sm font-semibold">{fileName}</div>
                <div className="font-mono-tabular mt-1 text-2xl font-bold text-[#F26B35]">
                  {formatTimecode(currentTime, true)}
                </div>
                <div className="mt-1 text-xs text-[#A8A39B]">
                  Simulated desktop output preview · {layout}
                </div>
              </div>
            )}
          </div>

          {/* Scrubber Bar */}
          <div className="mt-4 space-y-3.5">
            <div className="flex items-center gap-3">
              <span className="font-mono-tabular w-16 shrink-0 text-xs font-semibold text-white">
                {formatTimecode(currentTime, false)}
              </span>

              <div className="group relative flex h-5 flex-1 items-center">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15 transition-[height] duration-200 ease-out group-hover:h-2">
                  <div
                    className="h-full rounded-full bg-[#F26B35] transition-[width] duration-75 ease-linear"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div
                  className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 scale-90 rounded-full bg-white shadow transition-transform duration-150 ease-out group-hover:scale-100"
                  style={{ left: `${progressPct}%` }}
                />
                <input
                  type="range"
                  min={0}
                  max={effectiveDuration}
                  step={0.05}
                  value={Math.min(currentTime, effectiveDuration)}
                  onChange={(e) => seekTo(parseFloat(e.target.value))}
                  aria-label="Clip playback position"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </div>

              <span className="font-mono-tabular w-16 shrink-0 text-right text-xs text-[#A8A39B]">
                {formatTimecode(effectiveDuration, false)}
              </span>
            </div>

            {/* Bottom Transport & Utility Bar */}
            <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-3">
              {/* Left: Speed Pills */}
              <div className="flex justify-center lg:justify-start">
                <div
                  role="group"
                  aria-label="Playback speed"
                  className="inline-flex items-center gap-0.5 rounded-full border border-white/15 bg-white/5 p-0.5"
                >
                  {SPEEDS.map((spd) => {
                    const active = playbackRate === spd;
                    return (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setPlaybackRate(spd)}
                        className={`font-mono-tabular min-h-[30px] rounded-full px-2.5 text-[11px] font-semibold transition-all duration-200 ease-out active:scale-95 ${
                          active
                            ? 'bg-[#F26B35] text-[#141414] shadow-sm'
                            : 'text-[#D8D3CA] hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {spd}x
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Center: Rewind (-5s) · Play/Pause · Forward (+5s) */}
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => nudgeBy(-5)}
                  title="Back 5s (J / Left arrow)"
                  aria-label="Rewind 5 seconds"
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 text-xs font-medium text-white transition-all duration-200 ease-out hover:-translate-x-0.5 hover:bg-white/20 active:scale-95"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="font-mono-tabular text-[11px]">5s</span>
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  className="inline-flex min-h-[40px] min-w-[104px] items-center justify-center gap-1.5 rounded-full bg-white px-5 text-xs font-bold text-[#141414] shadow-sm transition-all duration-200 ease-out hover:scale-[1.03] hover:bg-[#EFECE6] active:scale-95"
                >
                  <span
                    key={isPlaying ? 'pause' : 'play'}
                    className="inline-flex items-center gap-1.5 animate-[fadeIn_160ms_ease-out]"
                  >
                    {isPlaying ? (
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
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => nudgeBy(5)}
                  title="Forward 5s (L / Right arrow)"
                  aria-label="Forward 5 seconds"
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-white/15 bg-white/10 px-3 text-xs font-medium text-white transition-all duration-200 ease-out hover:translate-x-0.5 hover:bg-white/20 active:scale-95"
                >
                  <span className="font-mono-tabular text-[11px]">5s</span>
                  <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              {/* Right: Loop, Volume, Fullscreen */}
              <div className="flex items-center justify-center gap-1.5 lg:justify-end">
                <button
                  type="button"
                  onClick={() => setIsLooping((l) => !l)}
                  aria-pressed={isLooping}
                  title="Toggle loop"
                  aria-label="Toggle loop"
                  className={`inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full border transition-all duration-200 ease-out active:scale-95 ${
                    isLooping
                      ? 'border-[#F26B35] bg-[#F26B35]/20 text-[#F26B35]'
                      : 'border-white/15 bg-white/10 text-white hover:bg-white/20'
                  }`}
                >
                  <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                <div className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 transition-colors duration-200 hover:bg-white/15">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={isMuted || volume === 0 ? 'Unmute' : 'Mute'}
                    className="text-white transition-transform duration-150 active:scale-90 hover:text-[#F26B35]"
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                    aria-label="Volume"
                    className="h-1 w-16 cursor-pointer accent-[#F26B35]"
                  />
                </div>

                <button
                  type="button"
                  onClick={toggleFullscreen}
                  title="Fullscreen (F)"
                  aria-label="Toggle fullscreen"
                  className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full border border-white/15 bg-white/10 text-white transition-all duration-200 ease-out hover:scale-105 hover:bg-white/20 active:scale-95"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}