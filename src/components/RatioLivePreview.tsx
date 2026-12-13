import { AlertTriangle, Film, Loader2, Pause, Play, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CropAlign,
  CutLayout,
  CutModeSetting,
  describeNoneCrop,
  FitModeSetting,
  formatCutModeLabel,
  formatFitLabel,
  ResolutionPreset,
  resolveCutMode,
  resolveFitMode,
} from '../engine';
import { resolveTargetDimensions } from '../utils/configLoader';
import { SavedClipRecord } from '../utils/storage';
import { formatTimecode } from '../utils/time';

interface RatioLivePreviewProps {
  sourceId?: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
  sourceWidth: number;
  sourceHeight: number;
  browserPlayable: boolean;
  proxyStatus?: 'idle' | 'building' | 'ready' | 'cancelled' | 'error';
  proxyProgress?: number;
  proxyError?: string;
  onEnsureProxy?: (sourceId: string) => void;
  onCancelProxy?: (sourceId: string) => void;
  start: number;
  end: number;
  ratio: CutLayout;
  fitMode: FitModeSetting;
  cropAlign?: CropAlign;
  letterboxColor?: string;
  resolutionPreset?: ResolutionPreset;
  customWidth?: number;
  customHeight?: number;
  cutMode: CutModeSetting;
  finishedClip: SavedClipRecord | null;
  onDismissFinishedClip: () => void;
}

const CROP_OBJECT_POSITION: Record<CropAlign, string> = {
  'top-left': '0% 0%',
  top: '50% 0%',
  'top-right': '100% 0%',
  left: '0% 50%',
  center: '50% 50%',
  right: '100% 50%',
  'bottom-left': '0% 100%',
  bottom: '50% 100%',
  'bottom-right': '100% 100%',
};

export function RatioLivePreview({
  sourceId,
  sourceName,
  sourceUrl,
  sourceWidth,
  sourceHeight,
  browserPlayable,
  proxyStatus,
  proxyProgress,
  proxyError,
  onEnsureProxy,
  onCancelProxy,
  start,
  end,
  ratio,
  fitMode,
  cropAlign = 'center',
  letterboxColor = '#000000',
  resolutionPreset = 'highest',
  customWidth,
  customHeight,
  cutMode,
  finishedClip,
  onDismissFinishedClip,
}: RatioLivePreviewProps) {
  const fgVideoRef = useRef<HTMLVideoElement | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const [segmentPlaying, setSegmentPlaying] = useState(false);

  const safeW = sourceWidth || 1920;
  const safeH = sourceHeight || 1080;

  const targetDims = useMemo(
    () =>
      resolveTargetDimensions(
        ratio,
        fitMode,
        safeW,
        safeH,
        resolutionPreset,
        customWidth,
        customHeight,
      ),
    [ratio, fitMode, safeW, safeH, resolutionPreset, customWidth, customHeight],
  );

  const fitDecision = useMemo(
    () =>
      resolveFitMode(
        fitMode,
        safeW,
        safeH,
        targetDims.width,
        targetDims.height,
        ratio,
      ),
    [fitMode, safeW, safeH, targetDims.width, targetDims.height, ratio],
  );

  const cutModeDecision = useMemo(
    () => resolveCutMode(cutMode, ratio, 'keep', fitMode, resolutionPreset),
    [cutMode, ratio, fitMode, resolutionPreset],
  );

  const noneCropInfo = useMemo(
    () => describeNoneCrop(safeW, safeH, targetDims.width, targetDims.height),
    [safeW, safeH, targetDims.width, targetDims.height],
  );

  const { finishedUrl, finishedIsBlob } = useMemo(() => {
    if (!finishedClip) return { finishedUrl: null, finishedIsBlob: false };
    if (finishedClip.blob && finishedClip.blob.size > 0) {
      return { finishedUrl: URL.createObjectURL(finishedClip.blob), finishedIsBlob: true };
    }
    if (finishedClip.filePath && window.clipperDesktop) {
      return {
        finishedUrl: window.clipperDesktop.files.getMediaUrl(finishedClip.filePath),
        finishedIsBlob: false,
      };
    }
    return { finishedUrl: null, finishedIsBlob: false };
  }, [finishedClip]);

  useEffect(() => {
    return () => {
      if (finishedIsBlob && finishedUrl) URL.revokeObjectURL(finishedUrl);
    };
  }, [finishedIsBlob, finishedUrl]);

  useEffect(() => {
    if (finishedClip) return;
    setSegmentPlaying(false);
    const safeStart = Math.max(0, start);
    if (fgVideoRef.current) {
      fgVideoRef.current.pause();
      try {
        fgVideoRef.current.currentTime = safeStart;
      } catch {
        // ignore
      }
    }
    if (bgVideoRef.current) {
      bgVideoRef.current.pause();
      try {
        bgVideoRef.current.currentTime = safeStart;
      } catch {
        // ignore
      }
    }
  }, [sourceUrl, start, end, ratio, finishedClip]);

  const toggleSegmentPlayback = () => {
    const fg = fgVideoRef.current;
    const bg = bgVideoRef.current;
    if (!fg) return;
    if (fg.paused) {
      if (fg.currentTime < start || fg.currentTime >= end) {
        fg.currentTime = Math.max(0, start);
        if (bg) bg.currentTime = Math.max(0, start);
      }
      fg.play().catch(() => {});
      bg?.play().catch(() => {});
      setSegmentPlaying(true);
    } else {
      fg.pause();
      bg?.pause();
      setSegmentPlaying(false);
    }
  };

  const handleTimeUpdate = () => {
    const fg = fgVideoRef.current;
    const bg = bgVideoRef.current;
    if (!fg) return;
    if (end > start && fg.currentTime >= end) {
      fg.currentTime = Math.max(0, start);
      if (bg) bg.currentTime = Math.max(0, start);
    }
  };

  if (finishedClip) {
    return (
      <div className="rounded-2xl border border-[#136F3E]/30 bg-[var(--bg-input)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-[11px] font-semibold text-[var(--status-ok-text)]">
              Output clip complete
            </span>
            <h3 className="text-sm font-bold text-[var(--text-primary)]">{finishedClip.fileName}</h3>
          </div>
          <button
            type="button"
            onClick={onDismissFinishedClip}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>Back to draft preview</span>
          </button>
        </div>

        <div className="flex items-center justify-center overflow-hidden rounded-xl bg-[#141414] p-3">
          {finishedUrl ? (
            <video
              src={finishedUrl}
              controls
              playsInline
              className="max-h-[260px] w-full rounded-lg bg-black object-contain"
            />
          ) : (
            <div className="flex aspect-video max-h-[220px] w-full flex-col items-center justify-center rounded-lg border border-[#2C2C2C] text-white">
              <Film className="h-8 w-8 text-[#F26B35]" aria-hidden="true" />
              <div className="mt-2 text-xs font-semibold">{finishedClip.fileName}</div>
              <div className="font-mono-tabular mt-1 text-[11px] text-[#A8A39B]">
                {finishedClip.width}×{finishedClip.height} · {finishedClip.layout}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  const effectiveRatioText =
    ratio === 'original'
      ? `Original (${targetDims.width}×${targetDims.height})`
      : `${ratio} (${targetDims.width}×${targetDims.height})`;

  const aspectRatioCss = `${targetDims.width} / ${targetDims.height}`;
  const srcAspectCss = `${safeW} / ${safeH}`;
  const fitLabel = formatFitLabel(fitMode, fitDecision.mode);
  const modeLabel = formatCutModeLabel(cutMode, cutModeDecision.mode);
  const isCropping = fitDecision.mode === 'none' || fitDecision.mode === 'crop-fill';
  const containerBg =
    fitDecision.mode === 'letterbox' ? letterboxColor || '#000000' : '#000000';
  const objectPos = isCropping ? CROP_OBJECT_POSITION[cropAlign] : '50% 50%';

  return (
    <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            Live output preview ·{' '}
            <span className="font-mono-tabular text-[var(--accent-text)]">{effectiveRatioText}</span>
          </div>
          <div className="font-mono-tabular mt-0.5 text-[11px] text-[var(--text-secondary)]">
            {fitLabel}
            {isCropping ? ` (${cropAlign})` : ''} · {modeLabel}
            {sourceName ? ` · ${sourceName}` : ''} · {formatTimecode(start, false)} →{' '}
            {formatTimecode(end, false)}
          </div>
        </div>

        {sourceUrl && browserPlayable && (
          <button
            type="button"
            onClick={toggleSegmentPlayback}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-3.5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
          >
            {segmentPlaying ? (
              <>
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5 text-[var(--btn-primary-accent)]" aria-hidden="true" />
                <span>Preview segment</span>
              </>
            )}
          </button>
        )}
      </div>

      {(fitMode === 'none' || isCropping) && (
        <div
          data-testid="preview-crop-notice"
          className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-xs font-semibold ${
            noneCropInfo.crops
              ? 'border-[#F26B35]/35 bg-[var(--accent-soft)] text-[var(--accent-text)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-secondary)]'
          }`}
        >
          <span>{noneCropInfo.label}</span>
          {noneCropInfo.crops && (
            <span className="font-mono-tabular text-[11px]">Anchor: {cropAlign}</span>
          )}
        </div>
      )}

      {targetDims.upscaled && (
        <div className="flex items-center gap-2 rounded-2xl border border-[#F26B35]/35 bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--accent-text)]">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            Upscaling from{' '}
            <strong className="font-mono-tabular">
              {safeW}×{safeH}
            </strong>{' '}
            to{' '}
            <strong className="font-mono-tabular">
              {targetDims.width}×{targetDims.height}
            </strong>{' '}
            will enlarge pixels without adding detail.
          </span>
        </div>
      )}

      {/* Aspect & Fit Container */}
      <div className="flex items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[#141414] p-3">
        {sourceUrl && browserPlayable ? (
          <div
            className="relative max-h-[260px] overflow-hidden rounded-lg shadow-inner"
            style={{
              aspectRatio: aspectRatioCss,
              width: targetDims.width >= targetDims.height ? '100%' : 'auto',
              height: targetDims.width < targetDims.height ? '250px' : 'auto',
              maxWidth: '100%',
              backgroundColor: containerBg,
            }}
          >
            {fitDecision.mode === 'blur-pad' && (
              <video
                ref={bgVideoRef}
                src={sourceUrl}
                muted
                playsInline
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover blur-xl brightness-75"
              />
            )}

            <video
              ref={fgVideoRef}
              src={sourceUrl}
              muted
              playsInline
              onTimeUpdate={handleTimeUpdate}
              onClick={toggleSegmentPlayback}
              style={{ objectPosition: objectPos }}
              className={`relative z-10 h-full w-full cursor-pointer ${
                isCropping
                  ? 'object-cover'
                  : fitDecision.mode === 'scale'
                    ? 'object-fill'
                    : 'object-contain'
              }`}
            />
          </div>
        ) : (
          <div
            className="relative flex items-center justify-center overflow-hidden rounded-lg shadow-inner"
            style={{
              aspectRatio: aspectRatioCss,
              width: targetDims.width >= targetDims.height ? '100%' : 'auto',
              height: targetDims.width < targetDims.height ? '250px' : 'auto',
              maxWidth: '100%',
              backgroundColor: containerBg,
            }}
          >
            {fitDecision.mode === 'blur-pad' && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[#242424] opacity-80"
              />
            )}

            <div
              className="relative z-10 flex flex-col items-center justify-center overflow-hidden border border-white/15 bg-[#1B1B1B] px-3 text-center text-white"
              style={
                isCropping || fitDecision.mode === 'scale'
                  ? { width: '100%', height: '100%' }
                  : {
                      aspectRatio: srcAspectCss,
                      maxWidth: '100%',
                      maxHeight: '100%',
                      width:
                        safeW / safeH >= targetDims.width / targetDims.height ? '100%' : 'auto',
                      height:
                        safeW / safeH < targetDims.width / targetDims.height ? '100%' : 'auto',
                    }
              }
            >
              <div className="font-mono-tabular text-[11px] font-bold text-[#F26B35]">
                {targetDims.width}×{targetDims.height}
              </div>
              <div className="mt-0.5 max-w-full truncate px-2 text-[10px] text-white/80">
                {isCropping ? `none · ${cropAlign}` : fitDecision.mode}
              </div>
              {sourceId && proxyStatus === 'building' && (
                <div className="mt-2 flex items-center gap-1.5 text-[10px] text-white/85">
                  <Loader2 className="h-3 w-3 animate-spin text-[#F26B35]" aria-hidden="true" />
                  <span>{proxyProgress ?? 0}%</span>
                  {onCancelProxy && (
                    <button
                      type="button"
                      onClick={() => onCancelProxy(sourceId)}
                      className="rounded-full bg-white/15 p-0.5 text-white hover:bg-white/25"
                      aria-label="Cancel proxy"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>
              )}
              {sourceId &&
                proxyStatus !== 'building' &&
                onEnsureProxy &&
                window.clipperDesktop && (
                  <button
                    type="button"
                    onClick={() => onEnsureProxy(sourceId)}
                    className="mt-2 rounded-full bg-[#F26B35] px-2.5 py-1 text-[10px] font-bold text-[#141414] hover:bg-[#E05A24]"
                  >
                    {proxyStatus === 'error' ? 'Retry proxy' : 'Build preview proxy'}
                  </button>
                )}
              {proxyError && (
                <div className="mt-1 max-w-full truncate px-2 text-[10px] text-[#FCA5A5]">
                  {proxyError}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
