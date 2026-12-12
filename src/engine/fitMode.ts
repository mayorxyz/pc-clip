export type FitModeSetting =
  | 'auto'
  | 'none'
  | 'blur-pad'
  | 'letterbox'
  | 'stretch';

export type ResolvedFitMode =
  | 'none'
  | 'scale'
  | 'blur-pad'
  | 'crop-fill'
  | 'letterbox'
  | 'stretch';

export type CropAlign =
  | 'top-left'
  | 'top'
  | 'top-right'
  | 'left'
  | 'center'
  | 'right'
  | 'bottom-left'
  | 'bottom'
  | 'bottom-right';

export interface FitDecision {
  mode: ResolvedFitMode;
  reason: string;
  aspectDiffRatio: number;
  barCoverageRatio: number;
}

export interface CropSummary {
  crops: boolean;
  axis: 'width' | 'height' | 'none';
  percent: number;
  label: string;
}

/**
 * Computes how much source picture is cropped when scaling to fill a target ratio
 * with no padding (`None` fit mode).
 */
export function describeNoneCrop(
  sourceW: number,
  sourceH: number,
  targetW: number,
  targetH: number,
): CropSummary {
  if (sourceW <= 0 || sourceH <= 0 || targetW <= 0 || targetH <= 0) {
    return {
      crops: false,
      axis: 'none',
      percent: 0,
      label: 'Matches ratio — scales with no crop',
    };
  }

  const srcAspect = sourceW / sourceH;
  const dstAspect = targetW / targetH;
  const aspectDiffRatio = Math.abs(srcAspect - dstAspect) / Math.max(srcAspect, dstAspect);

  if (aspectDiffRatio < 0.03) {
    return {
      crops: false,
      axis: 'none',
      percent: 0,
      label: 'Matches ratio — scales with no crop',
    };
  }

  if (srcAspect > dstAspect) {
    const pct = Math.max(1, Math.round((1 - dstAspect / srcAspect) * 100));
    return {
      crops: true,
      axis: 'width',
      percent: pct,
      label: `Crops ${pct}% of the width`,
    };
  }

  const pct = Math.max(1, Math.round((1 - srcAspect / dstAspect) * 100));
  return {
    crops: true,
    axis: 'height',
    percent: pct,
    label: `Crops ${pct}% of the height`,
  };
}

/**
 * Pure function deciding how Auto fits a source frame (sourceW x sourceH) into
 * a target frame (targetW x targetH):
 * - Auto NEVER selects 'none' by itself.
 * - If aspect ratios differ by less than 3% (or target is 0x0 / Original), scale directly.
 * - Blur-pad when fitted video leaves bars covering at least 12% of the frame.
 * - If bars cover less than 12% (thin sliver), trim gently with crop-fill.
 */
export function chooseFit(
  sourceW: number,
  sourceH: number,
  targetW: number,
  targetH: number,
): FitDecision {
  if (targetW <= 0 || targetH <= 0 || sourceW <= 0 || sourceH <= 0) {
    return {
      mode: 'scale',
      reason: 'Source frame aspect preserved; no padding needed.',
      aspectDiffRatio: 0,
      barCoverageRatio: 0,
    };
  }

  const sourceAspect = sourceW / sourceH;
  const targetAspect = targetW / targetH;

  const aspectDiffRatio =
    Math.abs(sourceAspect - targetAspect) / Math.max(sourceAspect, targetAspect);

  const fitCoverage = Math.min(sourceAspect / targetAspect, targetAspect / sourceAspect);
  const barCoverageRatio = Math.max(0, 1 - fitCoverage);

  if (aspectDiffRatio < 0.03) {
    return {
      mode: 'scale',
      reason: 'Aspect ratio differs by less than 3%; scaling directly without crop or padding.',
      aspectDiffRatio,
      barCoverageRatio,
    };
  }

  if (barCoverageRatio >= 0.12) {
    return {
      mode: 'blur-pad',
      reason: 'Fitted video leaves at least 12% bar area; Auto selected blur-pad.',
      aspectDiffRatio,
      barCoverageRatio,
    };
  }

  return {
    mode: 'crop-fill',
    reason: 'Bars would cover less than 12% of the frame; Auto trims thin slivers.',
    aspectDiffRatio,
    barCoverageRatio,
  };
}

export function resolveFitMode(
  requested: FitModeSetting | string,
  sourceW: number,
  sourceH: number,
  targetW: number,
  targetH: number,
  layout?: string,
): FitDecision {
  // Gracefully map any legacy 'crop-fill' preference into 'none'
  const normalized: FitModeSetting =
    requested === 'crop-fill' ? 'none' : (requested as FitModeSetting);

  if (normalized === 'none') {
    const base = chooseFit(sourceW, sourceH, targetW, targetH);
    const cropInfo = describeNoneCrop(sourceW, sourceH, targetW, targetH);
    if (!cropInfo.crops || layout === 'original') {
      return {
        mode: 'scale',
        reason: 'None: source shape matches ratio (within 3%); scales with no crop.',
        aspectDiffRatio: base.aspectDiffRatio,
        barCoverageRatio: base.barCoverageRatio,
      };
    }
    return {
      mode: 'none',
      reason: `None (fill frame, no padding) — ${cropInfo.label}.`,
      aspectDiffRatio: base.aspectDiffRatio,
      barCoverageRatio: base.barCoverageRatio,
    };
  }

  if (normalized === 'auto') {
    if (layout === 'original') {
      return {
        mode: 'scale',
        reason: 'Auto: keeps Original frame shape.',
        aspectDiffRatio: 0,
        barCoverageRatio: 0,
      };
    }
    return chooseFit(sourceW, sourceH, targetW, targetH);
  }

  const base = chooseFit(sourceW, sourceH, targetW, targetH);
  return {
    ...base,
    mode: normalized,
    reason:
      normalized === 'stretch'
        ? 'Stretch (distorts the picture to fill target frame)'
        : normalized === 'letterbox'
          ? 'Letterbox (pads remaining bars with solid color)'
          : 'Blur-pad (soft blurred backdrop)',
  };
}

export function formatFitLabel(
  requested: FitModeSetting | string,
  resolved: ResolvedFitMode,
): string {
  const norm = requested === 'crop-fill' ? 'none' : requested;
  if (norm === 'auto') {
    if (resolved === 'scale') return 'Auto: scale';
    if (resolved === 'blur-pad') return 'Auto: blur-pad';
    if (resolved === 'crop-fill') return 'Auto: trim';
    if (resolved === 'stretch') return 'Auto: stretch';
    return 'Auto: letterbox';
  }
  if (norm === 'none') {
    return resolved === 'scale' ? 'None (scales cleanly)' : 'None (crops edges)';
  }
  if (norm === 'blur-pad') return 'Blur-pad';
  if (norm === 'letterbox') return 'Letterbox';
  return 'Stretch';
}
