import {
  BrandCorner,
  BrandingConfig,
  BrandLogoOverlay,
  BrandPreset,
  BrandTextWatermark,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export const DEFAULT_LOGO_OVERLAY: BrandLogoOverlay = {
  enabled: false,
  logoPath: undefined,
  logoFileName: undefined,
  logoDataUrl: undefined,
  aspectRatio: 1,
  posX: 88,
  posY: 10,
  sizePercent: 14,
  opacity: 90,
  marginPercent: 4,
  wholeClip: true,
  start: 0,
  end: 5,
};

export const DEFAULT_TEXT_WATERMARK: BrandTextWatermark = {
  enabled: false,
  text: '',
  fontFamily: 'Poppins',
  color: '#FFFFFF',
  posX: 84,
  posY: 92,
  sizePercent: 3.5,
  opacity: 75,
  marginPercent: 4,
  wholeClip: true,
  start: 0,
  end: 5,
};

export const DEFAULT_BRANDING: BrandingConfig = {
  logo: DEFAULT_LOGO_OVERLAY,
  watermark: DEFAULT_TEXT_WATERMARK,
};

export interface CornerSnapPoint {
  corner: BrandCorner;
  posX: number;
  posY: number;
}

export function computeLogoHalfExtentsPercent(params: {
  sizePercent: number;
  aspectRatio?: number;
  videoWidth: number;
  videoHeight: number;
}): { halfW: number; halfH: number } {
  const safeW = Math.max(64, params.videoWidth || 1920);
  const safeH = Math.max(64, params.videoHeight || 1080);
  const ar =
    Number.isFinite(params.aspectRatio) && (params.aspectRatio ?? 0) > 0.05
      ? params.aspectRatio!
      : 1;
  const wPct = clamp(params.sizePercent, 2, 80);
  const hPct = (wPct * safeW) / (ar * safeH);
  return {
    halfW: clamp(wPct / 2, 1, 45),
    halfH: clamp(hPct / 2, 1, 45),
  };
}

export function computeLogoCornerPoint(params: {
  corner: BrandCorner;
  marginPercent: number;
  sizePercent: number;
  aspectRatio?: number;
  videoWidth: number;
  videoHeight: number;
}): CornerSnapPoint {
  const m = clamp(params.marginPercent, 0, 25);
  const { halfW, halfH } = computeLogoHalfExtentsPercent(params);
  const isLeft = params.corner === 'top-left' || params.corner === 'bottom-left';
  const isTop = params.corner === 'top-left' || params.corner === 'top-right';
  const posX = isLeft ? m + halfW : 100 - m - halfW;
  const posY = isTop ? m + halfH : 100 - m - halfH;
  return {
    corner: params.corner,
    posX: Math.round(clamp(posX, 2, 98) * 10) / 10,
    posY: Math.round(clamp(posY, 2, 98) * 10) / 10,
  };
}

export function computeWatermarkHalfExtentsPercent(params: {
  sizePercent: number;
  text: string;
  videoWidth: number;
  videoHeight: number;
}): { halfW: number; halfH: number } {
  const safeW = Math.max(64, params.videoWidth || 1920);
  const safeH = Math.max(64, params.videoHeight || 1080);
  const hPct = clamp(params.sizePercent, 1, 20);
  const charCount = Math.max(2, (params.text || 'Watermark').trim().length);
  const estWidthPx = charCount * ((hPct / 100) * safeH * 0.56);
  const wPct = (estWidthPx / safeW) * 100;
  return {
    halfW: clamp(wPct / 2, 2, 42),
    halfH: clamp(hPct / 2, 1, 20),
  };
}

export function computeWatermarkCornerPoint(params: {
  corner: BrandCorner;
  marginPercent: number;
  sizePercent: number;
  text: string;
  videoWidth: number;
  videoHeight: number;
}): CornerSnapPoint {
  const m = clamp(params.marginPercent, 0, 25);
  const { halfW, halfH } = computeWatermarkHalfExtentsPercent(params);
  const isLeft = params.corner === 'top-left' || params.corner === 'bottom-left';
  const isTop = params.corner === 'top-left' || params.corner === 'top-right';
  const posX = isLeft ? m + halfW : 100 - m - halfW;
  const posY = isTop ? m + halfH : 100 - m - halfH;
  return {
    corner: params.corner,
    posX: Math.round(clamp(posX, 2, 98) * 10) / 10,
    posY: Math.round(clamp(posY, 2, 98) * 10) / 10,
  };
}

export function snapBrandPosition(params: {
  rawX: number;
  rawY: number;
  halfW: number;
  halfH: number;
  marginPercent: number;
  thresholdPct?: number;
}): {
  posX: number;
  posY: number;
  snappedCenterX: boolean;
  snappedCenterY: boolean;
  snappedCorner: BrandCorner | null;
} {
  const t = params.thresholdPct ?? 2.4;
  const m = clamp(params.marginPercent, 0, 25);

  const corners: CornerSnapPoint[] = [
    { corner: 'top-left', posX: clamp(m + params.halfW, 2, 98), posY: clamp(m + params.halfH, 2, 98) },
    { corner: 'top-right', posX: clamp(100 - m - params.halfW, 2, 98), posY: clamp(m + params.halfH, 2, 98) },
    { corner: 'bottom-left', posX: clamp(m + params.halfW, 2, 98), posY: clamp(100 - m - params.halfH, 2, 98) },
    { corner: 'bottom-right', posX: clamp(100 - m - params.halfW, 2, 98), posY: clamp(100 - m - params.halfH, 2, 98) },
  ];

  for (const c of corners) {
    if (Math.abs(params.rawX - c.posX) <= t && Math.abs(params.rawY - c.posY) <= t) {
      return {
        posX: Math.round(c.posX * 10) / 10,
        posY: Math.round(c.posY * 10) / 10,
        snappedCenterX: false,
        snappedCenterY: false,
        snappedCorner: c.corner,
      };
    }
  }

  const snapCenterX = Math.abs(params.rawX - 50) <= 1.8;
  const snapCenterY = Math.abs(params.rawY - 50) <= 1.8;
  return {
    posX: snapCenterX ? 50 : Math.round(clamp(params.rawX, 2, 98) * 10) / 10,
    posY: snapCenterY ? 50 : Math.round(clamp(params.rawY, 2, 98) * 10) / 10,
    snappedCenterX: snapCenterX,
    snappedCenterY: snapCenterY,
    snappedCorner: null,
  };
}

/**
 * Builds the single-pass FFmpeg `-filter_complex` string that composites the
 * transparent PNG/WebP logo overlay (with scaling, opacity, percentage placement,
 * and optional enable time window) and optionally chains into libass for captions,
 * titles, and text watermark.
 */
export function buildBrandingFilterComplex(params: {
  logo: BrandLogoOverlay;
  videoWidth: number;
  videoHeight: number;
  assFilter?: string;
}): string {
  const { logo, videoWidth, videoHeight, assFilter } = params;
  const safeW = Math.max(64, Math.round(videoWidth || 1920));
  const safeH = Math.max(64, Math.round(videoHeight || 1080));
  const logoW = Math.max(8, Math.round((safeW * clamp(logo.sizePercent, 2, 80)) / 100));
  const alpha = clamp(logo.opacity, 0, 100) / 100;
  const px = clamp(logo.posX, 0, 100) / 100;
  const py = clamp(logo.posY, 0, 100) / 100;

  const enableClause =
    !logo.wholeClip && Number.isFinite(logo.start) && Number.isFinite(logo.end)
      ? `:enable='between(t,${Math.max(0, logo.start).toFixed(2)},${Math.max(logo.start + 0.05, logo.end).toFixed(2)})'`
      : '';

  const logoChain = `[1:v]scale=w=${logoW}:h=-1,format=rgba,colorchannelmixer=aa=${alpha.toFixed(3)}[logo]`;
  const overlayExpr = `overlay=x='(W*${px.toFixed(4)}-w/2)':y='(H*${py.toFixed(4)}-h/2)':eof_action=repeat${enableClause}`;

  if (assFilter && assFilter.trim().length > 0) {
    return `${logoChain};[0:v][logo]${overlayExpr}[vbrand];[vbrand]${assFilter}[vout]`;
  }
  return `${logoChain};[0:v][logo]${overlayExpr}[vout]`;
}

/**
 * Returns true if an .ass script contains at least one Dialogue event (captions,
 * titles, or text watermark).
 */
export function assHasDialogueEvents(assContent: string): boolean {
  return /(^|\n)Dialogue:\s*/.test(assContent || '');
}

const BRAND_PRESETS_STORAGE_KEY = 'clipper_brand_presets_v1';

export async function loadUserBrandPresets(): Promise<BrandPreset[]> {
  if (typeof window !== 'undefined' && window.clipperDesktop?.captionEditor?.loadBrandPresets) {
    try {
      const list = await window.clipperDesktop.captionEditor.loadBrandPresets();
      if (Array.isArray(list)) {
        return list.filter((p) => p && typeof p.id === 'string' && p.branding);
      }
    } catch {
      // Fallback to localStorage
    }
  }
  try {
    const raw = localStorage.getItem(BRAND_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveUserBrandPresets(presets: BrandPreset[]): Promise<void> {
  try {
    localStorage.setItem(BRAND_PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // Ignore quota errors
  }
  if (typeof window !== 'undefined' && window.clipperDesktop?.captionEditor?.saveBrandPresets) {
    try {
      await window.clipperDesktop.captionEditor.saveBrandPresets(presets);
    } catch {
      // Ignore write error
    }
  }
}
