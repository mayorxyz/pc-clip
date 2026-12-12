import { Download, Film, Pause, Play, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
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
    blob.type === 'application/x-clipwright-mock' || blob.size === 0;
  const objectUrl = useMemo(
    () => (isMockBlob ? null : URL.createObjectURL(blob)),
    [blob, isMockBlob],
  );

  const [simPlaying, setSimPlaying] = useState(true);
  const [simTime, setSimTime] = useState(0);

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  useEffect(() => {
    if (!isMockBlob || !simPlaying) return;
    const dur = Math.max(1, durationSeconds || 8);
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setSimTime((t) => (t + dt >= dur ? 0 : t + dt));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isMockBlob, simPlaying, durationSeconds]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="clip-player-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#141414]/70 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl overflow-hidden rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-4">
          <div className="min-w-0">
            <h2 id="clip-player-title" className="font-display truncate text-lg font-bold text-[#141414]">
              {title}
            </h2>
            <p className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#5C5954]">
              <span>{fileName}</span>
              <span aria-hidden="true">·</span>
              <span>{formatDurationHuman(durationSeconds)}</span>
              <span aria-hidden="true">·</span>
              <span>{layout}</span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(sizeBytes)}</span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onDownload}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[#141414] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors hover:bg-[#2A2A2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export file</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close player"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] text-[#5C5954] transition-colors hover:text-[#141414] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center bg-[#141414] p-5">
          {objectUrl ? (
            <video
              src={objectUrl}
              controls
              autoPlay
              playsInline
              className="max-h-[70vh] w-full rounded-2xl bg-black object-contain focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
            />
          ) : (
            <div className="w-full space-y-4">
              <div className="relative flex aspect-video max-h-[58vh] w-full flex-col items-center justify-center overflow-hidden rounded-2xl border border-[#2C2C2C] bg-gradient-to-br from-[#1F1D1B] via-[#161616] to-[#261A14] text-white">
                <Film className="h-10 w-10 text-[#F26B35]" aria-hidden="true" />
                <div className="mt-3 text-sm font-semibold">{fileName}</div>
                <div className="font-mono-tabular mt-1 text-2xl font-bold text-[#F26B35]">
                  {formatTimecode(simTime, true)}
                </div>
                <div className="mt-1 text-xs text-[#A8A39B]">
                  Simulated desktop output preview · {layout}
                </div>
              </div>
              <div className="flex items-center gap-3 px-2">
                <button
                  type="button"
                  onClick={() => setSimPlaying((p) => !p)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-white px-4 text-xs font-semibold text-[#141414]"
                >
                  {simPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  <span>{simPlaying ? 'Pause' : 'Play'}</span>
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(1, durationSeconds || 8)}
                  step={0.05}
                  value={simTime}
                  onChange={(e) => setSimTime(parseFloat(e.target.value))}
                  aria-label="Clip playback position"
                  className="flex-1 accent-[#F26B35]"
                />
                <span className="font-mono-tabular text-xs text-[#A8A39B]">
                  {formatTimecode(durationSeconds || 8, false)}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
