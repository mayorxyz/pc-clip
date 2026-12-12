import ratiosData from '../../config/ratios.json';

export type RatioId =
  | 'original'
  | '9:16'
  | '16:9'
  | '1:1'
  | '4:3'
  | '3:4'
  | '5.8in'
  | '2:1'
  | '2.35:1'
  | '1.85:1';

export interface RatioConfig {
  id: RatioId;
  label: string;
  width: number;
  height: number;
  useCase: string;
}

function toEven(n: number): number {
  if (n <= 0) return 0;
  return Math.max(2, Math.floor(n / 2) * 2);
}

export const RATIOS: RatioConfig[] = (ratiosData as RatioConfig[]).map((r) => ({
  ...r,
  width: toEven(r.width),
  height: toEven(r.height),
}));

const RATIO_MAP = new Map<string, RatioConfig>(RATIOS.map((r) => [r.id, r]));

export function getRatioConfig(ratioId: string): RatioConfig {
  return RATIO_MAP.get(ratioId) ?? RATIOS[0];
}

export function getDimensions(
  ratioId: string,
  sourceWidth = 1920,
  sourceHeight = 1080,
): { width: number; height: number } {
  const found = RATIO_MAP.get(ratioId);
  if (!found || found.id === 'original' || found.width <= 0 || found.height <= 0) {
    return {
      width: toEven(sourceWidth) || 1280,
      height: toEven(sourceHeight) || 720,
    };
  }
  return {
    width: toEven(found.width),
    height: toEven(found.height),
  };
}

export interface TargetDimensionsResult {
  width: number;
  height: number;
  upscaled: boolean;
  sourceWidth: number;
  sourceHeight: number;
}

export function resolveTargetDimensions(
  ratioId: string,
  _fitMode: string,
  sourceWidth = 1920,
  sourceHeight = 1080,
  preset: 'highest' | '1080p' | '720p' | '480p' | 'custom' = 'highest',
  customWidth?: number,
  customHeight?: number,
): TargetDimensionsResult {
  const sw = toEven(sourceWidth) || 1920;
  const sh = toEven(sourceHeight) || 1080;
  const keepSourceShape = ratioId === 'original';

  const ratioDims = getDimensions(ratioId, sw, sh);
  const baseW = keepSourceShape ? sw : ratioDims.width;
  const baseH = keepSourceShape ? sh : ratioDims.height;
  const targetAspect = baseW / Math.max(2, baseH);

  let width = baseW;
  let height = baseH;

  if (preset === 'custom') {
    width = toEven(customWidth && customWidth >= 64 ? customWidth : baseW);
    height = toEven(customHeight && customHeight >= 64 ? customHeight : baseH);
  } else if (preset === '1080p' || preset === '720p' || preset === '480p') {
    const shortEdge = preset === '1080p' ? 1080 : preset === '720p' ? 720 : 480;
    if (targetAspect >= 1) {
      height = shortEdge;
      width = toEven(shortEdge * targetAspect);
    } else {
      width = shortEdge;
      height = toEven(shortEdge / targetAspect);
    }
  } else {
    // 'highest': match source ceiling without upscaling
    if (keepSourceShape) {
      width = sw;
      height = sh;
    } else {
      const srcShort = Math.min(sw, sh);
      const baseShort = Math.min(baseW, baseH);
      if (srcShort > baseShort && baseShort > 0) {
        // 4K+ source: preserve higher quality short edge
        if (targetAspect >= 1) {
          height = srcShort;
          width = toEven(srcShort * targetAspect);
        } else {
          width = srcShort;
          height = toEven(srcShort / targetAspect);
        }
      } else if (srcShort < baseShort) {
        // Smaller than 1080p source: avoid unwanted upscaling on Highest
        if (targetAspect >= 1) {
          height = srcShort;
          width = toEven(srcShort * targetAspect);
        } else {
          width = srcShort;
          height = toEven(srcShort / targetAspect);
        }
      } else {
        width = baseW;
        height = baseH;
      }
    }
  }

  const srcMax = Math.max(sw, sh);
  const srcMin = Math.min(sw, sh);
  const dstMax = Math.max(width, height);
  const dstMin = Math.min(width, height);

  const upscaled = keepSourceShape
    ? width > sw || height > sh
    : dstMax > srcMax * 1.02 || dstMin > srcMin * 1.02;

  return {
    width: Math.max(2, width),
    height: Math.max(2, height),
    upscaled,
    sourceWidth: sw,
    sourceHeight: sh,
  };
}

