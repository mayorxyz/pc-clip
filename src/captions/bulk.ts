import { DEFAULT_BRANDING } from './branding';
import { DEFAULT_CAPTION_STYLE } from './presets';
import {
  BrandingConfig,
  BulkBatchState,
  BulkCaptionClip,
  BulkClipStatus,
  CaptionStyle,
  TitleOverlay,
} from './types';

export const BULK_BATCH_STORAGE_KEY = 'clipper_caption_bulk_batch_v1';

export function cloneBranding(b: BrandingConfig): BrandingConfig {
  return {
    logo: { ...b.logo },
    watermark: { ...b.watermark },
  };
}

export function cloneTitles(titles: TitleOverlay[]): TitleOverlay[] {
  return titles.map((t) => ({
    ...t,
    style: { ...t.style },
  }));
}

export function cloneClip(clip: BulkCaptionClip): BulkCaptionClip {
  return {
    ...clip,
    cues: clip.cues.map((c) => ({
      ...c,
      words: c.words ? c.words.map((w) => ({ ...w })) : undefined,
    })),
    titles: cloneTitles(clip.titles),
    style: { ...clip.style },
    branding: cloneBranding(clip.branding),
  };
}

export function createEmptyBulkBatch(): BulkBatchState {
  return {
    version: 1,
    selectedClipId: null,
    language: 'auto',
    defaultCaptionPresetId: null,
    defaultBrandPresetId: null,
    clips: [],
    updatedAt: Date.now(),
  };
}

export function createBulkClip(params: {
  filePath: string;
  fileName: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  style?: CaptionStyle;
  branding?: BrandingConfig;
}): BulkCaptionClip {
  const id = `bulk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return {
    id,
    filePath: params.filePath,
    fileName: params.fileName,
    width: params.width && params.width > 0 ? Math.round(params.width) : 0,
    height: params.height && params.height > 0 ? Math.round(params.height) : 0,
    durationSeconds:
      params.durationSeconds && params.durationSeconds > 0 ? params.durationSeconds : 0,
    status: 'waiting',
    progress: 0,
    cues: [],
    titles: [],
    style: { ...(params.style ?? DEFAULT_CAPTION_STYLE) },
    branding: cloneBranding(params.branding ?? DEFAULT_BRANDING),
    customPositions: false,
    customStyle: false,
  };
}

const VALID_STATUSES = new Set<BulkClipStatus>([
  'waiting',
  'transcribing',
  'ready',
  'approved',
  'failed',
]);

/**
 * Validates a loaded batch from disk or localStorage. Any clip interrupted
 * mid-transcription on app restart is safely reset to 'waiting'.
 */
export function normalizeLoadedBulkBatch(raw: unknown): BulkBatchState {
  if (!raw || typeof raw !== 'object') return createEmptyBulkBatch();
  const obj = raw as Partial<BulkBatchState>;
  const rawClips = Array.isArray(obj.clips) ? obj.clips : [];

  const clips: BulkCaptionClip[] = [];
  for (const item of rawClips) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Partial<BulkCaptionClip>;
    if (typeof c.id !== 'string' || typeof c.filePath !== 'string' || !c.filePath.trim()) {
      continue;
    }
    const rawStatus: BulkClipStatus =
      c.status && VALID_STATUSES.has(c.status) ? c.status : 'waiting';
    const status: BulkClipStatus = rawStatus === 'transcribing' ? 'waiting' : rawStatus;

    clips.push({
      id: c.id,
      filePath: c.filePath,
      fileName: typeof c.fileName === 'string' && c.fileName ? c.fileName : c.filePath,
      width: typeof c.width === 'number' && Number.isFinite(c.width) ? c.width : 0,
      height: typeof c.height === 'number' && Number.isFinite(c.height) ? c.height : 0,
      durationSeconds:
        typeof c.durationSeconds === 'number' && Number.isFinite(c.durationSeconds)
          ? c.durationSeconds
          : 0,
      status,
      progress: status === 'ready' || status === 'approved' ? 100 : 0,
      stage: status === 'waiting' && rawStatus === 'transcribing' ? undefined : c.stage,
      error: status === 'failed' ? c.error : undefined,
      cues: Array.isArray(c.cues) ? c.cues : [],
      titles: Array.isArray(c.titles) ? cloneTitles(c.titles) : [],
      style: { ...DEFAULT_CAPTION_STYLE, ...(c.style ?? {}) },
      branding: {
        logo: { ...DEFAULT_BRANDING.logo, ...(c.branding?.logo ?? {}) },
        watermark: { ...DEFAULT_BRANDING.watermark, ...(c.branding?.watermark ?? {}) },
      },
      fromCache: Boolean(c.fromCache),
      customPositions: Boolean(c.customPositions),
      customStyle: Boolean(c.customStyle),
      exportedPath: typeof c.exportedPath === 'string' ? c.exportedPath : undefined,
      exportError: typeof c.exportError === 'string' ? c.exportError : undefined,
    });
  }

  const selectedClipId =
    typeof obj.selectedClipId === 'string' && clips.some((c) => c.id === obj.selectedClipId)
      ? obj.selectedClipId
      : clips[0]?.id ?? null;

  return {
    version: 1,
    selectedClipId,
    language: obj.language === 'en' ? 'en' : 'auto',
    defaultCaptionPresetId:
      typeof obj.defaultCaptionPresetId === 'string' ? obj.defaultCaptionPresetId : null,
    defaultBrandPresetId:
      typeof obj.defaultBrandPresetId === 'string' ? obj.defaultBrandPresetId : null,
    clips,
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
  };
}

/**
 * Determines whether a branding edit changed positions vs styling (ignores watermark text).
 */
export function diffBrandingChanges(
  prev: BrandingConfig,
  next: BrandingConfig,
): { positionsChanged: boolean; styleChanged: boolean } {
  const positionsChanged =
    prev.logo.posX !== next.logo.posX ||
    prev.logo.posY !== next.logo.posY ||
    prev.watermark.posX !== next.watermark.posX ||
    prev.watermark.posY !== next.watermark.posY;

  const styleChanged =
    prev.logo.enabled !== next.logo.enabled ||
    prev.logo.logoPath !== next.logo.logoPath ||
    prev.logo.logoFileName !== next.logo.logoFileName ||
    prev.logo.aspectRatio !== next.logo.aspectRatio ||
    prev.logo.sizePercent !== next.logo.sizePercent ||
    prev.logo.opacity !== next.logo.opacity ||
    prev.logo.marginPercent !== next.logo.marginPercent ||
    prev.logo.wholeClip !== next.logo.wholeClip ||
    prev.logo.start !== next.logo.start ||
    prev.logo.end !== next.logo.end ||
    prev.watermark.enabled !== next.watermark.enabled ||
    prev.watermark.fontFamily !== next.watermark.fontFamily ||
    prev.watermark.color !== next.watermark.color ||
    prev.watermark.sizePercent !== next.watermark.sizePercent ||
    prev.watermark.opacity !== next.watermark.opacity ||
    prev.watermark.marginPercent !== next.watermark.marginPercent ||
    prev.watermark.wholeClip !== next.watermark.wholeClip ||
    prev.watermark.start !== next.watermark.start ||
    prev.watermark.end !== next.watermark.end;

  return { positionsChanged, styleChanged };
}

export type BulkApplyKind = 'positions' | 'style';

export interface BulkApplyResult {
  nextClips: BulkCaptionClip[];
  snapshot: BulkCaptionClip[];
  updatedCount: number;
  skippedCount: number;
}

export function countCustomTargets(
  clips: BulkCaptionClip[],
  sourceClipId: string,
  kind: BulkApplyKind,
): number {
  return clips.filter((c) => {
    if (c.id === sourceClipId) return false;
    return kind === 'positions' ? c.customPositions : c.customStyle;
  }).length;
}

/**
 * One-time copy of ONLY caption, existing title (by index), and branding positions
 * from sourceClipId to other clips. Never touches transcripts, title text, or styling.
 */
export function applyPositionsToAll(
  clips: BulkCaptionClip[],
  sourceClipId: string,
  includeCustom: boolean,
): BulkApplyResult {
  const source = clips.find((c) => c.id === sourceClipId);
  const snapshot = clips.map(cloneClip);
  if (!source) {
    return { nextClips: snapshot, snapshot, updatedCount: 0, skippedCount: 0 };
  }

  let updatedCount = 0;
  let skippedCount = 0;

  const nextClips = clips.map((clip) => {
    if (clip.id === sourceClipId) {
      return cloneClip(clip);
    }
    if (clip.customPositions && !includeCustom) {
      skippedCount += 1;
      return cloneClip(clip);
    }

    const updatedTitles = clip.titles.map((t, idx) => {
      const srcTitle = source.titles[idx];
      if (!srcTitle) return { ...t, style: { ...t.style } };
      return {
        ...t,
        style: {
          ...t.style,
          posX: srcTitle.style.posX,
          posY: srcTitle.style.posY,
        },
      };
    });

    updatedCount += 1;
    return {
      ...cloneClip(clip),
      style: {
        ...clip.style,
        posX: source.style.posX,
        posY: source.style.posY,
      },
      titles: updatedTitles,
      branding: {
        logo: {
          ...clip.branding.logo,
          posX: source.branding.logo.posX,
          posY: source.branding.logo.posY,
        },
        watermark: {
          ...clip.branding.watermark,
          posX: source.branding.watermark.posX,
          posY: source.branding.watermark.posY,
        },
      },
      customPositions: false,
    };
  });

  return { nextClips, snapshot, updatedCount, skippedCount };
}

/**
 * One-time copy of ONLY styling fields (caption style, existing title styles by index,
 * and branding styling) from sourceClipId to other clips. Preserves every clip's own
 * positions, transcript cues, title text, and watermark text.
 */
export function applyStyleToAll(
  clips: BulkCaptionClip[],
  sourceClipId: string,
  includeCustom: boolean,
): BulkApplyResult {
  const source = clips.find((c) => c.id === sourceClipId);
  const snapshot = clips.map(cloneClip);
  if (!source) {
    return { nextClips: snapshot, snapshot, updatedCount: 0, skippedCount: 0 };
  }

  let updatedCount = 0;
  let skippedCount = 0;

  const { posX: _srcCapX, posY: _srcCapY, ...sourceCaptionStyleNoPos } = source.style;

  const nextClips = clips.map((clip) => {
    if (clip.id === sourceClipId) {
      return cloneClip(clip);
    }
    if (clip.customStyle && !includeCustom) {
      skippedCount += 1;
      return cloneClip(clip);
    }

    const updatedTitles = clip.titles.map((t, idx) => {
      const srcTitle = source.titles[idx];
      if (!srcTitle) return { ...t, style: { ...t.style } };
      const { posX: _sx, posY: _sy, ...srcTitleStyleNoPos } = srcTitle.style;
      return {
        ...t,
        style: {
          ...srcTitleStyleNoPos,
          posX: t.style.posX,
          posY: t.style.posY,
        },
      };
    });

    updatedCount += 1;
    return {
      ...cloneClip(clip),
      style: {
        ...sourceCaptionStyleNoPos,
        posX: clip.style.posX,
        posY: clip.style.posY,
      },
      titles: updatedTitles,
      branding: {
        logo: {
          ...source.branding.logo,
          posX: clip.branding.logo.posX,
          posY: clip.branding.logo.posY,
        },
        watermark: {
          ...source.branding.watermark,
          text: clip.branding.watermark.text,
          posX: clip.branding.watermark.posX,
          posY: clip.branding.watermark.posY,
        },
      },
      customStyle: false,
    };
  });

  return { nextClips, snapshot, updatedCount, skippedCount };
}

export function getAdjacentClipId(
  clips: BulkCaptionClip[],
  currentId: string | null,
  delta: -1 | 1,
): string | null {
  if (clips.length === 0) return null;
  const idx = currentId ? clips.findIndex((c) => c.id === currentId) : -1;
  if (idx === -1) return clips[0].id;
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= clips.length) return null;
  return clips[nextIdx].id;
}

export function getNextReviewClipId(
  clips: BulkCaptionClip[],
  currentId: string | null,
): string | null {
  if (clips.length === 0) return null;
  const idx = currentId ? clips.findIndex((c) => c.id === currentId) : -1;
  // Prefer the next Ready clip after current index, wrapping once if needed.
  for (let offset = 1; offset <= clips.length; offset++) {
    const candidate = clips[(idx + offset + clips.length) % clips.length];
    if (candidate.id !== currentId && candidate.status === 'ready') {
      return candidate.id;
    }
  }
  return getAdjacentClipId(clips, currentId, 1);
}

export async function loadBulkBatch(): Promise<BulkBatchState> {
  if (typeof window !== 'undefined' && window.clipperDesktop?.captionEditor?.loadBatch) {
    try {
      const loaded = await window.clipperDesktop.captionEditor.loadBatch();
      if (loaded) return normalizeLoadedBulkBatch(loaded);
    } catch {
      // Fallback to localStorage
    }
  }
  try {
    const raw = localStorage.getItem(BULK_BATCH_STORAGE_KEY);
    if (!raw) return createEmptyBulkBatch();
    return normalizeLoadedBulkBatch(JSON.parse(raw));
  } catch {
    return createEmptyBulkBatch();
  }
}

export async function saveBulkBatch(batch: BulkBatchState): Promise<void> {
  const sanitized: BulkBatchState = {
    ...batch,
    updatedAt: Date.now(),
    clips: batch.clips.map((c) => ({
      ...c,
      branding: {
        logo: {
          ...c.branding.logo,
          logoDataUrl: c.branding.logo.logoPath ? undefined : c.branding.logo.logoDataUrl,
        },
        watermark: { ...c.branding.watermark },
      },
    })),
  };

  try {
    localStorage.setItem(BULK_BATCH_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota errors
  }

  if (typeof window !== 'undefined' && window.clipperDesktop?.captionEditor?.saveBatch) {
    try {
      await window.clipperDesktop.captionEditor.saveBatch(sanitized);
    } catch {
      // Ignore write error
    }
  }
}
