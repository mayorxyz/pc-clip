import { CropAlign, describeNoneCrop, ResolvedFitMode } from './fitMode';

export interface FilterGraphParams {
  sourceW: number;
  sourceH: number;
  targetW: number;
  targetH: number;
  fitMode: ResolvedFitMode;
  cropAlign?: CropAlign;
  letterboxColor?: string;
}

function getCropOffsetExpressions(align: CropAlign): { xExpr: string; yExpr: string } {
  let xExpr = '(iw-ow)/2';
  if (align === 'top-left' || align === 'left' || align === 'bottom-left') {
    xExpr = '0';
  } else if (align === 'top-right' || align === 'right' || align === 'bottom-right') {
    xExpr = 'iw-ow';
  }

  let yExpr = '(ih-oh)/2';
  if (align === 'top-left' || align === 'top' || align === 'top-right') {
    yExpr = '0';
  } else if (align === 'bottom-left' || align === 'bottom' || align === 'bottom-right') {
    yExpr = 'ih-oh';
  }

  return { xExpr, yExpr };
}

function normalizeFfmpegColor(color?: string): string {
  const raw = (color || '#000000').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
    return `0x${raw.slice(1)}`;
  }
  if (/^0x[0-9a-fA-F]{6}$/.test(raw)) {
    return raw;
  }
  return 'black';
}

/**
 * Builds the FFmpeg `-vf` / `-filter_complex` expression for a cut job.
 * - `none`: no padding of any kind; scales to fill targetW:targetH and crops edges via `cropAlign`
 *   (or scales directly with no crop if source shape matches target within 3%).
 * - `scale`: proportional/direct scale without padding or crop (returns `null` when dimensions unchanged).
 * - `crop-fill`: internal Auto trim for <12% sliver bars, using `cropAlign`.
 * - `blur-pad`: overlays crisp centered fit over blurred background copy.
 * - `letterbox`: pads fitted frame using `letterboxColor`.
 * - `stretch`: scales non-proportionally directly to targetW:targetH.
 */
export function buildVideoFilterGraph(params: FilterGraphParams): string | null {
  const {
    sourceW,
    sourceH,
    targetW,
    targetH,
    fitMode,
    cropAlign = 'center',
    letterboxColor = '#000000',
  } = params;

  const sameDimensions =
    sourceW > 0 && sourceH > 0 && targetW === sourceW && targetH === sourceH;

  if (fitMode === 'scale') {
    if (sameDimensions || targetW <= 0 || targetH <= 0) return null;
    return `scale=${targetW}:${targetH}:flags=lanczos,setsar=1`;
  }

  if (fitMode === 'none') {
    if (targetW <= 0 || targetH <= 0) return null;
    const cropInfo = describeNoneCrop(sourceW, sourceH, targetW, targetH);
    if (!cropInfo.crops) {
      if (sameDimensions) return null;
      return `scale=${targetW}:${targetH}:flags=lanczos,setsar=1`;
    }
    const { xExpr, yExpr } = getCropOffsetExpressions(cropAlign);
    return `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH}:${xExpr}:${yExpr},setsar=1`;
  }

  if (fitMode === 'stretch') {
    if (sameDimensions) return null;
    return `scale=${targetW}:${targetH}:flags=lanczos,setsar=1`;
  }

  if (fitMode === 'letterbox') {
    const padColor = normalizeFfmpegColor(letterboxColor);
    return `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=${padColor},setsar=1`;
  }

  if (fitMode === 'crop-fill') {
    const { xExpr, yExpr } = getCropOffsetExpressions(cropAlign);
    return `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH}:${xExpr}:${yExpr},setsar=1`;
  }

  // blur-pad
  return `[0:v]split=2[fg][bg];[bg]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},boxblur=24:2[bgblur];[fg]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease[fgfit];[bgblur][fgfit]overlay=(W-w)/2:(H-h)/2,setsar=1`;
}
