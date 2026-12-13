import { IndexedSourceFile, Segment } from '../engine';
import { CutPartDraft, EditableCut, JoinedClipDraft } from './cutsParser';
import { formatTimecode, parseTimestamp } from './time';

export const MIN_TRAILING_SPLIT_SECONDS = 3;

/**
 * Generates remaining kept segments after removing one or more [start, end] ranges from [0, duration].
 * Overlapping or adjacent removal ranges are normalized and merged automatically.
 */
export function generateRemoveSectionRanges(
  duration: number,
  removeRanges: Array<{ start: number; end: number }>,
): { keepRanges: Segment[]; error?: string } {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { keepRanges: [], error: 'Video duration is unknown or 0 seconds.' };
  }
  if (!removeRanges || removeRanges.length === 0) {
    return { keepRanges: [], error: 'Add at least one range to remove.' };
  }

  const normalized: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < removeRanges.length; i++) {
    const r = removeRanges[i];
    if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) {
      return { keepRanges: [], error: `Removed range #${i + 1} has an invalid timestamp.` };
    }
    if (r.start < 0) {
      return { keepRanges: [], error: `Removed range #${i + 1} cannot start before 00:00:00.` };
    }
    if (r.end <= r.start) {
      return { keepRanges: [], error: `Removed range #${i + 1}: end must be after start.` };
    }
    if (r.end > duration + 0.1) {
      return {
        keepRanges: [],
        error: `Removed range #${i + 1} end (${formatTimecode(r.end, false)}) exceeds video length (${formatTimecode(duration, false)}).`,
      };
    }
    normalized.push({
      start: Math.max(0, r.start),
      end: Math.min(duration, r.end),
    });
  }

  normalized.sort((a, b) => a.start - b.start || a.end - b.end);

  const mergedRemovals: Array<{ start: number; end: number }> = [];
  for (const r of normalized) {
    const prev = mergedRemovals[mergedRemovals.length - 1];
    if (prev && r.start <= prev.end + 0.001) {
      prev.end = Math.max(prev.end, r.end);
    } else {
      mergedRemovals.push({ ...r });
    }
  }

  const keepRanges: Segment[] = [];
  let cursor = 0;

  for (const rem of mergedRemovals) {
    if (rem.start - cursor >= 0.05) {
      keepRanges.push({
        start: Number(cursor.toFixed(3)),
        end: Number(rem.start.toFixed(3)),
      });
    }
    cursor = Math.max(cursor, rem.end);
  }

  if (duration - cursor >= 0.05) {
    keepRanges.push({
      start: Number(cursor.toFixed(3)),
      end: Number(duration.toFixed(3)),
    });
  }

  if (keepRanges.length === 0) {
    return {
      keepRanges: [],
      error: 'Removed ranges cover the entire video. Leave some footage to keep.',
    };
  }

  return { keepRanges };
}

/**
 * Splits [0, duration] at one or more interior split points into N+1 consecutive segments.
 */
export function generateSplitAtPoints(
  duration: number,
  splitPoints: number[],
): { pieces: Segment[]; error?: string } {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { pieces: [], error: 'Video duration is unknown or 0 seconds.' };
  }
  if (!splitPoints || splitPoints.length === 0) {
    return { pieces: [], error: 'Enter at least one split timestamp.' };
  }

  const validUnique = Array.from(
    new Set(
      splitPoints
        .filter((p) => Number.isFinite(p) && p > 0.05 && p < duration - 0.05)
        .map((p) => Number(p.toFixed(3))),
    ),
  ).sort((a, b) => a - b);

  if (validUnique.length === 0) {
    return {
      pieces: [],
      error: `Split points must fall strictly between 00:00:00 and ${formatTimecode(duration, false)}.`,
    };
  }

  const pieces: Segment[] = [];
  let cursor = 0;
  for (const pt of validUnique) {
    pieces.push({ start: cursor, end: pt });
    cursor = pt;
  }
  pieces.push({ start: cursor, end: Number(duration.toFixed(3)) });

  return { pieces };
}

/**
 * Splits [0, duration] into equal intervals (e.g. every 60s).
 * Rule: if the final piece is strictly under 3 seconds, merge it into the previous piece.
 */
export function generateEqualSplits(
  duration: number,
  intervalSeconds: number,
): { pieces: Segment[]; mergedTrailing: boolean; error?: string } {
  if (!Number.isFinite(duration) || duration <= 0) {
    return { pieces: [], mergedTrailing: false, error: 'Video duration is unknown or 0 seconds.' };
  }
  if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) {
    return { pieces: [], mergedTrailing: false, error: 'Interval length must be greater than 0s.' };
  }

  const safeInterval = Math.max(1, intervalSeconds);
  const pieces: Segment[] = [];
  let cursor = 0;

  while (cursor < duration - 0.001) {
    const nextEnd = Math.min(duration, cursor + safeInterval);
    pieces.push({
      start: Number(cursor.toFixed(3)),
      end: Number(nextEnd.toFixed(3)),
    });
    cursor = nextEnd;
    if (pieces.length >= 2000) break;
  }

  let mergedTrailing = false;
  if (pieces.length >= 2) {
    const last = pieces[pieces.length - 1];
    const lastLen = last.end - last.start;
    if (lastLen > 0 && lastLen < MIN_TRAILING_SPLIT_SECONDS) {
      pieces[pieces.length - 2].end = last.end;
      pieces.pop();
      mergedTrailing = true;
    }
  }

  return { pieces, mergedTrailing };
}

export type MixedSpecField =
  | 'dimensions'
  | 'fps'
  | 'codec'
  | 'pixelFormat'
  | 'rotation'
  | 'hasAudio'
  | 'audioCodec'
  | 'audioSampleRate'
  | 'audioChannels';

export interface MixedSpecDetail {
  field: MixedSpecField;
  label: string;
  values: string[];
}

export interface MixedSpecInspection {
  anyMismatch: boolean;
  dimensionOrFpsMismatch: boolean;
  reasons: string[];
  details: MixedSpecDetail[];
}

/**
 * Deep stream-level spec comparison across all sources combined in a merged/joined clip.
 * Compares: width×height, FPS, video codec, pixel format, rotation, missing audio vs audio,
 * audio codec, sample rate, and channel count. Any mismatch forces re-encoding (Exact mode).
 */
export function inspectJoinedSpecs(sources: IndexedSourceFile[]): MixedSpecInspection {
  if (sources.length <= 1) {
    return {
      anyMismatch: false,
      dimensionOrFpsMismatch: false,
      reasons: [],
      details: [],
    };
  }

  const dimsSet = new Set<string>();
  const fpsSet = new Set<string>();
  const codecSet = new Set<string>();
  const pixFmtSet = new Set<string>();
  const rotationSet = new Set<string>();
  const hasAudioSet = new Set<string>();
  const audioCodecSet = new Set<string>();
  const sampleRateSet = new Set<string>();
  const channelsSet = new Set<string>();

  for (const s of sources) {
    const w = s.width ?? 1920;
    const h = s.height ?? 1080;
    dimsSet.add(`${w}×${h}`);
    fpsSet.add(`${s.fps ?? 30} fps`);
    codecSet.add((s.codec ?? 'h264').toLowerCase());
    pixFmtSet.add((s.pixelFormat ?? 'yuv420p').toLowerCase());
    rotationSet.add(`${s.rotation ?? 0}°`);

    const hasAud = s.hasAudio !== false;
    hasAudioSet.add(hasAud ? 'Audio track' : 'Silent (no audio)');
    if (hasAud) {
      audioCodecSet.add((s.audioCodec ?? 'aac').toLowerCase());
      sampleRateSet.add(`${s.audioSampleRate ?? 48000} Hz`);
      channelsSet.add(`${s.audioChannels ?? 2} ch`);
    }
  }

  const details: MixedSpecDetail[] = [];

  if (dimsSet.size > 1) {
    details.push({ field: 'dimensions', label: 'Frame size', values: Array.from(dimsSet) });
  }
  if (fpsSet.size > 1) {
    details.push({ field: 'fps', label: 'Frame rate', values: Array.from(fpsSet) });
  }
  if (codecSet.size > 1) {
    details.push({ field: 'codec', label: 'Video codec', values: Array.from(codecSet) });
  }
  if (pixFmtSet.size > 1) {
    details.push({ field: 'pixelFormat', label: 'Pixel format', values: Array.from(pixFmtSet) });
  }
  if (rotationSet.size > 1) {
    details.push({ field: 'rotation', label: 'Rotation', values: Array.from(rotationSet) });
  }
  if (hasAudioSet.size > 1) {
    details.push({ field: 'hasAudio', label: 'Audio presence', values: Array.from(hasAudioSet) });
  }
  if (audioCodecSet.size > 1) {
    details.push({ field: 'audioCodec', label: 'Audio codec', values: Array.from(audioCodecSet) });
  }
  if (sampleRateSet.size > 1) {
    details.push({ field: 'audioSampleRate', label: 'Sample rate', values: Array.from(sampleRateSet) });
  }
  if (channelsSet.size > 1) {
    details.push({ field: 'audioChannels', label: 'Audio channels', values: Array.from(channelsSet) });
  }

  const dimensionOrFpsMismatch = dimsSet.size > 1 || fpsSet.size > 1;
  const anyMismatch = details.length > 0;
  const reasons = details.map((d) => `${d.label}: ${d.values.join(' vs ')}`);

  return {
    anyMismatch,
    dimensionOrFpsMismatch,
    reasons,
    details,
  };
}

export interface EvaluatedJoinedPart {
  part: CutPartDraft;
  source: SourceVideoLike | null;
  start: number;
  end: number;
  valid: boolean;
  error?: string;
}

type SourceVideoLike = IndexedSourceFile;

export interface JoinedClipValidationResult {
  valid: boolean;
  errors: string[];
  evaluatedParts: EvaluatedJoinedPart[];
  totalDuration: number;
  resolvedSources: SourceVideoLike[];
  specInspection: MixedSpecInspection;
}

export function validateJoinedClip(
  clip: JoinedClipDraft,
  sourceMap: Map<string, IndexedSourceFile>,
): JoinedClipValidationResult {
  const errors: string[] = [];

  if (clip.parseError) {
    errors.push(clip.parseError);
  }
  if (!clip.name.trim()) {
    errors.push('Output name is required.');
  }
  if (clip.parts.length === 0) {
    errors.push('Add at least one video part.');
  }

  const evaluatedParts: EvaluatedJoinedPart[] = [];
  const resolvedSources: IndexedSourceFile[] = [];
  let totalDuration = 0;

  clip.parts.forEach((part, idx) => {
    const prefix = `Part ${idx + 1}`;
    const src = part.sourceVideoId ? (sourceMap.get(part.sourceVideoId) ?? null) : null;

    if (part.matchStatus === 'ambiguous') {
      const msg = `${prefix}: Multiple files share "${part.sourceHint}". Pick the exact file in Needs attention.`;
      errors.push(msg);
      evaluatedParts.push({ part, source: null, start: 0, end: 0, valid: false, error: msg });
      return;
    }
    if (part.matchStatus === 'missing' || !src) {
      const msg = part.sourceHint
        ? `${prefix}: Missing source "${part.sourceHint}".`
        : `${prefix}: Choose a source video.`;
      errors.push(msg);
      evaluatedParts.push({ part, source: null, start: 0, end: 0, valid: false, error: msg });
      return;
    }
    if (src.status === 'unreadable') {
      const msg = `${prefix}: Source "${src.name}" is unreadable.`;
      errors.push(msg);
      evaluatedParts.push({ part, source: src, start: 0, end: 0, valid: false, error: msg });
      return;
    }

    resolvedSources.push(src);

    let start = 0;
    let end = 0;

    if (part.fullVideo) {
      if (!src.duration || src.duration <= 0) {
        const msg = `${prefix}: Waiting for duration of "${src.name}" before using Full video.`;
        errors.push(msg);
        evaluatedParts.push({ part, source: src, start: 0, end: 0, valid: false, error: msg });
        return;
      }
      start = 0;
      end = Number(src.duration.toFixed(3));
    } else {
      const s = parseTimestamp(part.startText);
      const e = parseTimestamp(part.endText);
      if (s === null) {
        const msg = `${prefix}: Invalid start time "${part.startText}".`;
        errors.push(msg);
        evaluatedParts.push({ part, source: src, start: 0, end: 0, valid: false, error: msg });
        return;
      }
      if (e === null) {
        const msg = `${prefix}: Invalid end time "${part.endText}".`;
        errors.push(msg);
        evaluatedParts.push({ part, source: src, start: 0, end: 0, valid: false, error: msg });
        return;
      }
      if (e <= s) {
        const msg = `${prefix}: End time is before start time.`;
        errors.push(msg);
        evaluatedParts.push({ part, source: src, start: s, end: e, valid: false, error: msg });
        return;
      }
      if (src.duration !== undefined && src.duration > 0 && e > src.duration + 0.1) {
        const msg = `${prefix}: End time (${formatTimecode(e, false)}) is past video duration (${formatTimecode(src.duration, false)}).`;
        errors.push(msg);
        evaluatedParts.push({ part, source: src, start: s, end: e, valid: false, error: msg });
        return;
      }
      start = s;
      end = e;
    }

    totalDuration += end - start;
    evaluatedParts.push({ part, source: src, start, end, valid: true });
  });

  const specInspection = inspectJoinedSpecs(resolvedSources);

  return {
    valid: errors.length === 0,
    errors,
    evaluatedParts,
    totalDuration,
    resolvedSources,
    specInspection,
  };
}

export interface OverlapReport {
  cutWarnings: Map<string, string[]>;
  joinedClipWarnings: Map<string, string[]>;
  partWarnings: Map<string, string[]>;
  totalWarningCount: number;
}

/**
 * Computes non-blocking overlap warnings for:
 * 1. Segments within the same cut or across separate cuts targeting the same source video.
 * 2. Parts within a JoinedClip that reference overlapping timestamps on the same source video.
 */
export function detectRangeOverlaps(
  cuts: EditableCut[],
  joinedClips: JoinedClipDraft[],
  sourceMap?: Map<string, IndexedSourceFile>,
): OverlapReport {
  const cutWarnings = new Map<string, string[]>();
  const joinedClipWarnings = new Map<string, string[]>();
  const partWarnings = new Map<string, string[]>();

  const addCutWarn = (cutId: string, msg: string) => {
    const arr = cutWarnings.get(cutId) ?? [];
    if (!arr.includes(msg)) arr.push(msg);
    cutWarnings.set(cutId, arr);
  };

  // Group cut segments by sourceVideoId
  const bySource = new Map<
    string,
    Array<{ cutId: string; name: string; segIdx: number; start: number; end: number }>
  >();

  for (const cut of cuts) {
    if (!cut.sourceVideoId) continue;
    cut.segments.forEach((seg, segIdx) => {
      const s = parseTimestamp(seg.startText);
      const e = parseTimestamp(seg.endText);
      if (s === null || e === null || e <= s) return;
      const list = bySource.get(cut.sourceVideoId) ?? [];
      list.push({
        cutId: cut.id,
        name: cut.name || 'cut',
        segIdx,
        start: s,
        end: e,
      });
      bySource.set(cut.sourceVideoId, list);
    });
  }

  for (const entries of bySource.values()) {
    for (let i = 0; i < entries.length; i++) {
      for (let j = i + 1; j < entries.length; j++) {
        const a = entries[i];
        const b = entries[j];
        const overlapStart = Math.max(a.start, b.start);
        const overlapEnd = Math.min(a.end, b.end);
        if (overlapEnd - overlapStart > 0.005) {
          const rangeText = `${formatTimecode(overlapStart, false)} → ${formatTimecode(overlapEnd, false)}`;
          if (a.cutId === b.cutId) {
            addCutWarn(
              a.cutId,
              `Segment #${a.segIdx + 1} overlaps Segment #${b.segIdx + 1} (${rangeText})`,
            );
          } else {
            addCutWarn(a.cutId, `Overlaps ${rangeText} with "${b.name}"`);
            addCutWarn(b.cutId, `Overlaps ${rangeText} with "${a.name}"`);
          }
        }
      }
    }
  }

  // Check overlapping parts inside each JoinedClip on the same source
  for (const jc of joinedClips) {
    const resolved: Array<{ partId: string; idx: number; sourceId: string; start: number; end: number }> = [];
    jc.parts.forEach((part, idx) => {
      if (!part.sourceVideoId) return;
      const src = sourceMap?.get(part.sourceVideoId);
      const s = part.fullVideo ? 0 : parseTimestamp(part.startText);
      const e = part.fullVideo ? (src?.duration ?? null) : parseTimestamp(part.endText);
      if (s === null || e === null || e <= s) return;
      resolved.push({ partId: part.id, idx, sourceId: part.sourceVideoId, start: s, end: e });
    });

    for (let i = 0; i < resolved.length; i++) {
      for (let j = i + 1; j < resolved.length; j++) {
        const a = resolved[i];
        const b = resolved[j];
        if (a.sourceId !== b.sourceId) continue;
        const overlapStart = Math.max(a.start, b.start);
        const overlapEnd = Math.min(a.end, b.end);
        if (overlapEnd - overlapStart > 0.005) {
          const rangeText = `${formatTimecode(overlapStart, false)} → ${formatTimecode(overlapEnd, false)}`;
          const jcArr = joinedClipWarnings.get(jc.id) ?? [];
          const summaryMsg = `Part #${a.idx + 1} and Part #${b.idx + 1} overlap (${rangeText})`;
          if (!jcArr.includes(summaryMsg)) jcArr.push(summaryMsg);
          joinedClipWarnings.set(jc.id, jcArr);

          const pKeyA = `${jc.id}:${a.partId}`;
          const pArrA = partWarnings.get(pKeyA) ?? [];
          pArrA.push(`Overlaps ${rangeText} with Part #${b.idx + 1}`);
          partWarnings.set(pKeyA, pArrA);

          const pKeyB = `${jc.id}:${b.partId}`;
          const pArrB = partWarnings.get(pKeyB) ?? [];
          pArrB.push(`Overlaps ${rangeText} with Part #${a.idx + 1}`);
          partWarnings.set(pKeyB, pArrB);
        }
      }
    }
  }

  return {
    cutWarnings,
    joinedClipWarnings,
    partWarnings,
    totalWarningCount: cutWarnings.size + joinedClipWarnings.size,
  };
}

function stripVideoExt(name: string): string {
  return name.replace(/\.(mp4|mov|webm|mkv|avi|m4v)$/i, '').trim();
}

/**
 * Guarantees unique output base names so duplicate names in the same batch or existing
 * outputs auto-number (`clip`, `clip_2`, `clip_3`) and never overwrite files.
 */
export function deduplicateOutputNames(
  desiredNames: string[],
  existingOutputNames: Iterable<string> = [],
): string[] {
  const usedLower = new Set<string>();
  for (const existing of existingOutputNames) {
    const clean = stripVideoExt(String(existing || '')).toLowerCase();
    if (clean) usedLower.add(clean);
  }

  return desiredNames.map((raw, idx) => {
    const base = stripVideoExt(raw || '') || `clip_${idx + 1}`;
    const baseLower = base.toLowerCase();
    if (!usedLower.has(baseLower)) {
      usedLower.add(baseLower);
      return base;
    }

    let counter = 2;
    while (usedLower.has(`${baseLower}_${counter}`)) {
      counter += 1;
    }
    const unique = `${base}_${counter}`;
    usedLower.add(unique.toLowerCase());
    return unique;
  });
}
