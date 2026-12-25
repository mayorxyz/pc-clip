import JASSUB from 'jassub';
import { RefObject, useEffect, useRef, useState } from 'react';
import {
  getAllBundledCaptionFontUrls,
  getAvailableFontsMap,
  getBundledJassubAssets,
} from '../../captions/fontLoader';

interface JassubOverlayProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  assContent: string;
  videoKey: string;
  /** When provided, runs JASSUB in canvas-only mode driven by this timestamp (seconds). */
  manualTime?: number;
  manualWidth?: number;
  manualHeight?: number;
  onError?: (message: string | null) => void;
}

/**
 * Renders an .ass subtitle script directly over the provided HTMLVideoElement (or standalone
 * canvas in sample mode) using the locally bundled JASSUB (libass WASM) runtime and 6 bundled
 * OFL font families. Fully offline with queryFonts disabled.
 */
export function JassubOverlay({
  videoRef,
  assContent,
  videoKey,
  manualTime,
  manualWidth,
  manualHeight,
  onError,
}: JassubOverlayProps) {
  const isManual = manualTime !== undefined;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<JASSUB | null>(null);
  const latestAssRef = useRef(assContent);
  latestAssRef.current = assContent;
  const latestManualRef = useRef({
    time: manualTime ?? 0,
    width: manualWidth ?? 1080,
    height: manualHeight ?? 1920,
  });
  latestManualRef.current = {
    time: manualTime ?? 0,
    width: manualWidth ?? 1080,
    height: manualHeight ?? 1920,
  };
  const [ready, setReady] = useState(false);

  // Initialize JASSUB once per mounted video source or canvas-only session
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!canvas || !videoKey || (!isManual && !video)) {
      setReady(false);
      return;
    }

    let cancelled = false;
    let instance: JASSUB | null = null;
    setReady(false);
    onError?.(null);

    try {
      const assets = getBundledJassubAssets();
      const fontUrls = getAllBundledCaptionFontUrls();
      const availableFonts = getAvailableFontsMap();

      if (isManual) {
        instance = new JASSUB({
          canvas,
          subContent: latestAssRef.current || '[Script Info]\nScriptType: v4.00+\n',
          workerUrl: assets.workerUrl,
          wasmUrl: assets.wasmUrl,
          modernWasmUrl: assets.modernWasmUrl,
          wasmWorkerUrl: assets.wasmWorkerUrl,
          modernWasmWorkerUrl: assets.modernWasmWorkerUrl,
          fonts: fontUrls,
          availableFonts,
          defaultFont: 'poppins',
          queryFonts: false,
          prescaleFactor: 1,
          prescaleHeightLimit: 1080,
        });
      } else {
        instance = new JASSUB({
          video: video!,
          canvas,
          subContent: latestAssRef.current || '[Script Info]\nScriptType: v4.00+\n',
          workerUrl: assets.workerUrl,
          wasmUrl: assets.wasmUrl,
          modernWasmUrl: assets.modernWasmUrl,
          wasmWorkerUrl: assets.wasmWorkerUrl,
          modernWasmWorkerUrl: assets.modernWasmWorkerUrl,
          fonts: fontUrls,
          availableFonts,
          defaultFont: 'poppins',
          queryFonts: false,
          prescaleFactor: 1,
          prescaleHeightLimit: 1080,
        });
      }

      instanceRef.current = instance;

      instance.ready
        .then(() => {
          if (cancelled || !instance) return;
          setReady(true);
          // Sync latest track in case style/text changed during worker boot
          return instance.renderer.setTrack(latestAssRef.current);
        })
        .then(() => {
          if (cancelled || !instance) return;
          if (isManual) {
            const m = latestManualRef.current;
            return instance
              .manualRender(
                {
                  mediaTime: m.time,
                  expectedDisplayTime: performance.now(),
                  width: m.width,
                  height: m.height,
                },
                true,
              )
              .catch(() => {});
          }
          instance.resize(true);
          return instance._demandRender(true).catch(() => {});
        })
        .catch((err) => {
          if (cancelled) return;
          const msg =
            err instanceof Error
              ? err.message
              : 'Could not initialize live caption preview engine.';
          onError?.(msg);
        });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Could not initialize live caption preview engine.';
      onError?.(msg);
    }

    const handleSeekOrPause = () => {
      if (instanceRef.current && !cancelled) {
        instanceRef.current._demandRender(true).catch(() => {});
      }
    };

    const handleResize = () => {
      if (instanceRef.current && !cancelled) {
        instanceRef.current.resize(true).catch(() => {});
      }
    };

    if (!isManual && video) {
      video.addEventListener('seeked', handleSeekOrPause);
      video.addEventListener('pause', handleSeekOrPause);
      video.addEventListener('loadedmetadata', handleResize);
      video.addEventListener('resize', handleResize);
    }

    return () => {
      cancelled = true;
      setReady(false);
      if (!isManual && video) {
        video.removeEventListener('seeked', handleSeekOrPause);
        video.removeEventListener('pause', handleSeekOrPause);
        video.removeEventListener('loadedmetadata', handleResize);
        video.removeEventListener('resize', handleResize);
      }
      const toDestroy = instanceRef.current ?? instance;
      instanceRef.current = null;
      if (toDestroy) {
        toDestroy.destroy().catch(() => {});
      }
    };
  }, [videoRef, videoKey, isManual, onError]);

  // Update the active ASS track without tearing down the WASM worker
  useEffect(() => {
    const instance = instanceRef.current;
    if (!ready || !instance) return;
    let cancelled = false;
    instance.renderer
      .setTrack(assContent)
      .then(() => {
        if (cancelled || instanceRef.current !== instance) return;
        if (isManual) {
          const m = latestManualRef.current;
          return instance.manualRender(
            {
              mediaTime: m.time,
              expectedDisplayTime: performance.now(),
              width: m.width,
              height: m.height,
            },
            true,
          );
        }
        return instance._demandRender(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [assContent, ready, isManual]);

  // Render updated frames when manualTime changes in sample mode
  useEffect(() => {
    const instance = instanceRef.current;
    if (!ready || !instance || !isManual) return;
    instance
      .manualRender(
        {
          mediaTime: manualTime ?? 0,
          expectedDisplayTime: performance.now(),
          width: manualWidth ?? 1080,
          height: manualHeight ?? 1920,
        },
        true,
      )
      .catch(() => {});
  }, [manualTime, manualWidth, manualHeight, ready, isManual]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
