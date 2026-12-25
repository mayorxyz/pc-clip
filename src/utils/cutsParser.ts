import {
  CropAlign,
  CutJobMetadata,
  CutLayout,
  CutModeSetting,
  FitModeSetting,
  IndexedSourceFile,
  ResolutionPreset,
  Segment,
} from '../engine';
import { formatTimecode, parseTimestamp } from './time';

export interface EditableSegment {
  id: string;
  startText: string;
  endText: string;
}

export interface EditableCut {
  id: string;
  name: string;
  inputHint?: string;
  sourceVideoId: string;
  matchStatus?: 'matched' | 'ambiguous' | 'missing' | 'manual' | 'none';
  matchReason?: string;
  matchCandidateIds?: string[];
  segments: EditableSegment[];
  mode: CutModeSetting;
  layout: CutLayout;
  fitMode: FitModeSetting;
  cropAlign?: CropAlign;
  letterboxColor?: string;
  resolutionPreset?: ResolutionPreset;
  customWidth?: number;
  customHeight?: number;
  metadata?: CutJobMetadata;
  parseError?: string;
}

export interface CutPartDraft {
  id: string;
  sourceVideoId: string;
  sourceHint?: string;
  matchStatus?: 'matched' | 'ambiguous' | 'missing' | 'manual' | 'none';
  matchReason?: string;
  matchCandidateIds?: string[];
  startText: string;
  endText: string;
  fullVideo?: boolean;
}

export interface JoinedClipDraft {
  id: string;
  name: string;
  parts: CutPartDraft[];
  mode: CutModeSetting;
  layout: CutLayout;
  fitMode: FitModeSetting;
  cropAlign?: CropAlign;
  letterboxColor?: string;
  resolutionPreset?: ResolutionPreset;
  customWidth?: number;
  customHeight?: number;
  metadata?: CutJobMetadata;
  parseError?: string;
}

export interface SrtCue {
  id: string;
  index: number;
  start: number;
  end: number;
  startRaw: string;
  endRaw: string;
  text: string;
}

export type DetectedCutsParseResult =
  | { kind: 'empty' }
  | {
      kind: 'json';
      cuts: Omit<EditableCut, 'sourceVideoId'>[];
      joinedClips?: JoinedClipDraft[];
      detectedLabel: string;
      error?: string;
    }
  | { kind: 'lines'; cuts: Omit<EditableCut, 'sourceVideoId'>[]; detectedLabel: string }
  | { kind: 'srt'; cues: SrtCue[]; detectedLabel: string }
  | { kind: 'error'; message: string };

let idCounter = 0;
export function nextLocalId(prefix = 'id'): string {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${idCounter}`;
}

interface RawJsonPart {
  source?: string;
  input?: string;
  start?: string | number;
  end?: string | number;
  full?: boolean;
}

interface RawJsonCut {
  input?: string;
  source?: string;
  start?: string | number;
  end?: string | number;
  output?: string;
  label?: string;
  name?: string;
  title?: string;
  merge?: boolean;
  parts?: RawJsonPart[];
  srt?: string;
  frame_method?: string;
  bucket?: string;
  caption?: string;
  description?: string;
  hashtags?: string;
  segments?: Array<{ start?: string | number; end?: string | number }>;
}

function mapFrameMethod(method: string | undefined, fallback: CutModeSetting): CutModeSetting {
  if (!method) return fallback;
  const lower = method.toLowerCase().trim();
  if (
    lower.includes('exact') ||
    lower.includes('reencode') ||
    lower.includes('re-encode') ||
    lower.includes('accurate')
  ) {
    return 'exact';
  }
  if (lower.includes('fast') || lower.includes('copy') || lower.includes('keyframe')) {
    return 'fast';
  }
  if (lower === 'auto') {
    return 'auto';
  }
  return fallback;
}

function normalizeTimeDisplay(raw: string | number | undefined, fallback: string): string {
  if (raw === undefined || raw === null) return fallback;
  const parsed = parseTimestamp(raw);
  if (parsed !== null) {
    return formatTimecode(parsed, true);
  }
  return String(raw).trim() || fallback;
}

function isWholeFilePart(part: RawJsonPart | null | undefined): boolean {
  if (!part) return false;
  if (part.full === true) return true;
  if (
    (part.start === undefined || part.start === null || String(part.start).trim() === '') &&
    (part.end === undefined || part.end === null || String(part.end).trim() === '')
  ) {
    return true;
  }
  if (typeof part.end === 'string' && part.end.trim().toLowerCase() === 'full') {
    return true;
  }
  return false;
}

function parseSrtBlocks(raw: string): SrtCue[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const blocks = normalized.split(/\n\s*\n/);
  const cues: SrtCue[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;

    let timeLineIdx = -1;
    let indexNum = cues.length + 1;

    for (let j = 0; j < Math.min(2, lines.length); j++) {
      if (lines[j].includes('-->')) {
        timeLineIdx = j;
        if (j === 1 && /^\d+$/.test(lines[0])) {
          indexNum = parseInt(lines[0], 10);
        }
        break;
      }
    }

    if (timeLineIdx === -1) continue;
    const timeMatch = lines[timeLineIdx].match(
      /^(\d{1,4}:\d{2}:\d{2}(?:[.,]\d{1,3})?|\d{1,4}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*(\d{1,4}:\d{2}:\d{2}(?:[.,]\d{1,3})?|\d{1,4}:\d{2}(?:[.,]\d{1,3})?)/,
    );
    if (!timeMatch) continue;

    const start = parseTimestamp(timeMatch[1]);
    const end = parseTimestamp(timeMatch[2]);
    if (start === null || end === null) continue;

    const text = lines
      .slice(timeLineIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .trim();

    cues.push({
      id: nextLocalId('srt'),
      index: indexNum,
      start,
      end,
      startRaw: formatTimecode(start, true),
      endRaw: formatTimecode(end, true),
      text: text || `Subtitle ${indexNum}`,
    });
  }

  return cues;
}

function normalizePastedJsonText(raw: string): string {
  return raw
    .replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u00A0/g, ' ')
    .replace(/,\s*([}\]])/g, '$1')
    .trim();
}

export function autoParseCutsInput(
  rawText: string,
  defaults: {
    mode?: CutModeSetting;
    layout?: CutLayout;
    fitMode?: FitModeSetting;
    cropAlign?: CropAlign;
    letterboxColor?: string;
    resolutionPreset?: ResolutionPreset;
    customWidth?: number;
    customHeight?: number;
  } = {},
): DetectedCutsParseResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { kind: 'empty' };
  }

  const defaultMode: CutModeSetting = defaults.mode ?? 'auto';
  const defaultLayout: CutLayout = defaults.layout ?? 'original';
  const defaultFit: FitModeSetting = defaults.fitMode ?? 'auto';
  const defaultCropAlign: CropAlign = defaults.cropAlign ?? 'center';
  const defaultLetterboxColor = defaults.letterboxColor ?? '#000000';
  const defaultResPreset: ResolutionPreset = defaults.resolutionPreset ?? 'highest';

  // 1. Detect JSON (starts with [ or {)
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const cleaned = normalizePastedJsonText(trimmed);
      let items: RawJsonCut[];

      if (cleaned.startsWith('[')) {
        const parsed = JSON.parse(cleaned) as RawJsonCut | RawJsonCut[];
        items = Array.isArray(parsed) ? parsed : [parsed];
      } else {
        // Support single object OR sequential JSON objects pasted without outer [ ]
        try {
          const single = JSON.parse(cleaned) as RawJsonCut | RawJsonCut[];
          items = Array.isArray(single) ? single : [single];
        } catch {
          const { blocks } = extractTopLevelJsonObjects(cleaned);
          if (blocks.length === 0) {
            throw new Error('Could not parse JSON object.');
          }
          items = blocks.map((b) => JSON.parse(normalizePastedJsonText(b)) as RawJsonCut);
        }
      }

      if (items.length === 0) {
        return { kind: 'error', message: 'JSON array is empty. Add at least one cut object.' };
      }

      const cuts: Omit<EditableCut, 'sourceVideoId'>[] = [];
      const joinedClips: JoinedClipDraft[] = [];

      items.forEach((item, idx) => {
        if (!item || typeof item !== 'object') {
          cuts.push({
            id: nextLocalId('cut'),
            name: `cut_${idx + 1}`,
            segments: [{ id: nextLocalId('seg'), startText: '00:00:00.000', endText: '00:00:00.000' }],
            mode: defaultMode,
            layout: defaultLayout,
            fitMode: defaultFit,
            parseError: 'Item is not a valid JSON object.',
          });
          return;
        }

        const rawName =
          item.output || item.label || item.name || item.caption || `clip_${idx + 1}`;
        const cleanName = String(rawName).replace(/\.[^.]+$/, '').trim() || `clip_${idx + 1}`;

        // Merge / Join JSON format: { "label": "highlight", "merge": true, "parts": [...] }
        if (Array.isArray(item.parts) && item.merge !== false) {
          if (item.parts.length === 0) {
            joinedClips.push({
              id: nextLocalId('join'),
              name: cleanName,
              parts: [],
              mode: mapFrameMethod(item.frame_method, defaultMode),
              layout: defaultLayout,
              fitMode: defaultFit,
              cropAlign: defaultCropAlign,
              letterboxColor: defaultLetterboxColor,
              resolutionPreset: defaultResPreset,
              customWidth: defaults.customWidth,
              customHeight: defaults.customHeight,
              parseError: 'Merged clip has an empty "parts" list.',
            });
            return;
          }

          let partParseError: string | undefined;
          const parts: CutPartDraft[] = item.parts.map((rawPart, pIdx) => {
            const hint = rawPart?.source ?? rawPart?.input ?? item.input ?? item.source;
            const full = isWholeFilePart(rawPart);
            if (full) {
              return {
                id: nextLocalId('part'),
                sourceVideoId: '',
                sourceHint: hint ? String(hint).trim() : undefined,
                startText: '00:00:00.000',
                endText: 'FULL',
                fullVideo: true,
              };
            }
            const s = parseTimestamp(rawPart?.start);
            const e = parseTimestamp(rawPart?.end);
            if (s === null || e === null) {
              partParseError = `Part ${pIdx + 1}: invalid "start" / "end" timestamp.`;
            } else if (e <= s) {
              partParseError = `Part ${pIdx + 1}: end must be after start.`;
            }
            return {
              id: nextLocalId('part'),
              sourceVideoId: '',
              sourceHint: hint ? String(hint).trim() : undefined,
              startText: normalizeTimeDisplay(rawPart?.start, '00:00:00.000'),
              endText: normalizeTimeDisplay(rawPart?.end, '00:00:00.000'),
              fullVideo: false,
            };
          });

          joinedClips.push({
            id: nextLocalId('join'),
            name: cleanName,
            parts,
            mode: mapFrameMethod(item.frame_method, defaultMode),
            layout: defaultLayout,
            fitMode: defaultFit,
            cropAlign: defaultCropAlign,
            letterboxColor: defaultLetterboxColor,
            resolutionPreset: defaultResPreset,
            customWidth: defaults.customWidth,
            customHeight: defaults.customHeight,
            metadata: {
              bucket: item.bucket,
              caption: item.caption,
              description: item.description,
              hashtags: item.hashtags,
              srt: item.srt,
              frame_method: item.frame_method,
              title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : undefined,
            },
            parseError: partParseError,
          });
          return;
        }

        const segments: EditableSegment[] = [];
        let parseError: string | undefined;

        if (Array.isArray(item.segments) && item.segments.length > 0) {
          for (const seg of item.segments) {
            const s = parseTimestamp(seg?.start);
            const e = parseTimestamp(seg?.end);
            if (s === null || e === null) {
              parseError = 'One or more segments have an invalid timestamp.';
            }
            segments.push({
              id: nextLocalId('seg'),
              startText: normalizeTimeDisplay(seg?.start, '00:00:00.000'),
              endText: normalizeTimeDisplay(seg?.end, '00:00:00.000'),
            });
          }
        } else {
          const s = parseTimestamp(item.start);
          const e = parseTimestamp(item.end);
          if (s === null || e === null) {
            parseError = 'Missing or invalid "start" / "end" timestamp.';
          }
          segments.push({
            id: nextLocalId('seg'),
            startText: normalizeTimeDisplay(item.start, '00:00:00.000'),
            endText: normalizeTimeDisplay(item.end, '00:00:00.000'),
          });
        }

        const hintStr = item.input ?? item.source;
        cuts.push({
          id: nextLocalId('cut'),
          name: cleanName,
          inputHint: hintStr ? String(hintStr) : undefined,
          segments,
          mode: mapFrameMethod(item.frame_method, defaultMode),
          layout: defaultLayout,
          fitMode: defaultFit,
          cropAlign: defaultCropAlign,
          letterboxColor: defaultLetterboxColor,
          resolutionPreset: defaultResPreset,
          customWidth: defaults.customWidth,
          customHeight: defaults.customHeight,
          metadata: {
            bucket: item.bucket,
            caption: item.caption,
            description: item.description,
            hashtags: item.hashtags,
            srt: item.srt,
            frame_method: item.frame_method,
            title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : undefined,
          },
          parseError,
        });
      });

      const labelParts: string[] = [];
      if (cuts.length > 0) {
        labelParts.push(`${cuts.length} ${cuts.length === 1 ? 'cut' : 'cuts'}`);
      }
      if (joinedClips.length > 0) {
        labelParts.push(
          `${joinedClips.length} merged ${joinedClips.length === 1 ? 'clip' : 'clips'}`,
        );
      }

      return {
        kind: 'json',
        cuts,
        joinedClips,
        detectedLabel: `JSON (${labelParts.join(', ')})`,
      };
    } catch (err) {
      return {
        kind: 'error',
        message: `Invalid JSON: ${err instanceof Error ? err.message : 'Check brackets and quotes.'}`,
      };
    }
  }

  // 2. Detect SRT subtitle format (contains --> timestamps)
  if (
    /\d{1,4}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?\s*-->\s*\d{1,4}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?/.test(
      trimmed,
    )
  ) {
    const cues = parseSrtBlocks(trimmed);
    if (cues.length === 0) {
      return {
        kind: 'error',
        message: 'Detected SRT arrow (-->), but could not parse valid subtitle timestamps.',
      };
    }
    return {
      kind: 'srt',
      cues,
      detectedLabel: `SRT subtitles (${cues.length} ${cues.length === 1 ? 'line' : 'lines'})`,
    };
  }

  // 3. Plain lines: "00:01:10 - 00:01:55 name"
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const cuts: Omit<EditableCut, 'sourceVideoId'>[] = lines.map((line, idx) => {
    const match = line.match(
      /^(\d{1,4}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?|\d+(?:\.\d+)?)\s*(?:-|–|—|to|->)\s*(\d{1,4}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?|\d+(?:\.\d+)?)(?:\s+(.*))?$/i,
    );

    if (!match) {
      return {
        id: nextLocalId('cut'),
        name: `line_${idx + 1}`,
        segments: [{ id: nextLocalId('seg'), startText: '00:00:00.000', endText: '00:00:00.000' }],
        mode: defaultMode,
        layout: defaultLayout,
        fitMode: defaultFit,
        parseError: `Could not read range on line ${idx + 1}. Expected format: 00:01:10 - 00:01:55 clip_name`,
      };
    }

    const start = parseTimestamp(match[1]);
    const end = parseTimestamp(match[2]);
    const label = (match[3] || '').trim() || `clip_${idx + 1}`;

    return {
      id: nextLocalId('cut'),
      name: label,
      segments: [
        {
          id: nextLocalId('seg'),
          startText: start !== null ? formatTimecode(start, true) : match[1],
          endText: end !== null ? formatTimecode(end, true) : match[2],
        },
      ],
      mode: defaultMode,
      layout: defaultLayout,
      fitMode: defaultFit,
      cropAlign: defaultCropAlign,
      letterboxColor: defaultLetterboxColor,
      resolutionPreset: defaultResPreset,
      customWidth: defaults.customWidth,
      customHeight: defaults.customHeight,
      parseError:
        start === null || end === null
          ? `Invalid timestamp on line ${idx + 1}.`
          : undefined,
    };
  });

  return {
    kind: 'lines',
    cuts,
    detectedLabel: `Plain lines (${cuts.length} ${cuts.length === 1 ? 'line' : 'lines'})`,
  };
}

export interface TargetCutParseItem {
  id: string;
  name: string;
  segments: EditableSegment[];
  startSeconds: number;
  endSeconds: number;
  isMergedParts?: boolean;
  mergedParts?: Array<{
    sourceHint?: string;
    startText: string;
    endText: string;
    fullVideo?: boolean;
  }>;
  error?: string;
  metadata?: CutJobMetadata;
}

export interface TargetCutParseResult {
  items: TargetCutParseItem[];
  validCount: number;
  errorCount: number;
}

function extractTopLevelJsonObjects(raw: string): { blocks: string[]; unclosed: boolean } {
  const blocks: string[] = [];
  let depth = 0;
  let startIdx = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) startIdx = i;
      depth += 1;
    } else if (ch === '}') {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && startIdx !== -1) {
          blocks.push(raw.slice(startIdx, i + 1));
          startIdx = -1;
        }
      }
    }
  }

  return { blocks, unclosed: depth > 0 };
}

function buildTargetItemFromJsonObj(
  obj: Record<string, unknown>,
  idx: number,
  videoDuration?: number,
): TargetCutParseItem {
  const rawName = obj.label ?? obj.name ?? obj.output ?? obj.caption ?? `clip_${idx + 1}`;
  const cleanName = String(rawName).replace(/\.[^.]+$/, '').trim() || `clip_${idx + 1}`;

  const segments: EditableSegment[] = [];
  let itemError: string | undefined;
  let firstStart = 0;
  let lastEnd = 0;

  // Support `{ "label": "highlight", "merge": true, "parts": [...] }` inside Target paste too
  if (Array.isArray(obj.parts) && obj.merge !== false) {
    const rawParts = obj.parts as RawJsonPart[];
    if (rawParts.length === 0) {
      return {
        id: nextLocalId('paste_item'),
        name: cleanName,
        segments: [],
        startSeconds: 0,
        endSeconds: 0,
        isMergedParts: true,
        mergedParts: [],
        error: 'Merged clip "parts" array is empty.',
      };
    }

    const parsedMergedParts: NonNullable<TargetCutParseItem['mergedParts']> = [];
    rawParts.forEach((part, pIdx) => {
      const hint = part?.source ?? part?.input;
      const full = isWholeFilePart(part);
      if (full) {
        parsedMergedParts.push({
          sourceHint: hint ? String(hint).trim() : undefined,
          startText: '00:00:00.000',
          endText:
            videoDuration && videoDuration > 0 && !hint
              ? formatTimecode(videoDuration, true)
              : 'FULL',
          fullVideo: true,
        });
        if (!hint) {
          segments.push({
            id: nextLocalId('seg'),
            startText: '00:00:00.000',
            endText:
              videoDuration && videoDuration > 0
                ? formatTimecode(videoDuration, true)
                : '00:00:00.000',
          });
        }
        return;
      }

      const s = parseTimestamp(part?.start);
      const e = parseTimestamp(part?.end);
      if (s === null || e === null) {
        itemError = `Part ${pIdx + 1}: invalid timestamp.`;
      } else if (e <= s) {
        itemError = `Part ${pIdx + 1}: end must be after start.`;
      } else if (!hint && videoDuration && videoDuration > 0 && e > videoDuration + 0.1) {
        itemError = `Part ${pIdx + 1}: end (${formatTimecode(e, false)}) passes duration (${formatTimecode(videoDuration, false)}).`;
      }
      if (pIdx === 0 && s !== null) firstStart = s;
      if (e !== null) lastEnd = e;

      const sText = normalizeTimeDisplay(part?.start, '00:00:00.000');
      const eText = normalizeTimeDisplay(part?.end, '00:00:00.000');
      parsedMergedParts.push({
        sourceHint: hint ? String(hint).trim() : undefined,
        startText: sText,
        endText: eText,
        fullVideo: false,
      });
      segments.push({ id: nextLocalId('seg'), startText: sText, endText: eText });
    });

    return {
      id: nextLocalId('paste_item'),
      name: cleanName,
      segments,
      startSeconds: firstStart,
      endSeconds: lastEnd,
      isMergedParts: true,
      mergedParts: parsedMergedParts,
      error: itemError,
      metadata: {
        bucket: typeof obj.bucket === 'string' ? obj.bucket : undefined,
        caption: typeof obj.caption === 'string' ? obj.caption : undefined,
        description: typeof obj.description === 'string' ? obj.description : undefined,
        hashtags: typeof obj.hashtags === 'string' ? obj.hashtags : undefined,
        srt: typeof obj.srt === 'string' ? obj.srt : undefined,
        frame_method: typeof obj.frame_method === 'string' ? obj.frame_method : undefined,
        title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : undefined,
      },
    };
  }

  const rawSegments = Array.isArray(obj.segments) ? obj.segments : null;
  if (rawSegments && rawSegments.length > 0) {
    for (let sIdx = 0; sIdx < rawSegments.length; sIdx++) {
      const seg = rawSegments[sIdx] as { start?: string | number; end?: string | number } | null;
      const s = parseTimestamp(seg?.start);
      const e = parseTimestamp(seg?.end);
      if (s === null || e === null) {
        itemError = `Segment ${sIdx + 1}: invalid timestamp.`;
      } else if (e <= s) {
        itemError = `Segment ${sIdx + 1}: end must be after start.`;
      } else if (videoDuration && videoDuration > 0 && e > videoDuration + 0.1) {
        itemError = `Segment ${sIdx + 1}: end (${formatTimecode(e, false)}) passes duration (${formatTimecode(videoDuration, false)}).`;
      }
      if (sIdx === 0 && s !== null) firstStart = s;
      if (e !== null) lastEnd = e;
      segments.push({
        id: nextLocalId('seg'),
        startText: normalizeTimeDisplay(seg?.start, '00:00:00.000'),
        endText: normalizeTimeDisplay(seg?.end, '00:00:00.000'),
      });
    }
  } else {
    const rawStart = obj.start as string | number | undefined;
    const rawEnd = obj.end as string | number | undefined;
    const s = parseTimestamp(rawStart);
    const e = parseTimestamp(rawEnd);
    if (s === null || e === null) {
      itemError = 'Invalid or missing "start" / "end" timestamp.';
    } else if (e <= s) {
      itemError = 'End time must be after start time.';
    } else if (videoDuration && videoDuration > 0 && e > videoDuration + 0.1) {
      itemError = `End time (${formatTimecode(e, false)}) passes duration (${formatTimecode(videoDuration, false)}).`;
    }
    firstStart = s ?? 0;
    lastEnd = e ?? 0;
    segments.push({
      id: nextLocalId('seg'),
      startText: normalizeTimeDisplay(rawStart, '00:00:00.000'),
      endText: normalizeTimeDisplay(rawEnd, '00:00:00.000'),
    });
  }

  return {
    id: nextLocalId('paste_item'),
    name: cleanName,
    segments,
    startSeconds: firstStart,
    endSeconds: lastEnd,
    error: itemError,
    metadata: {
      bucket: typeof obj.bucket === 'string' ? obj.bucket : undefined,
      caption: typeof obj.caption === 'string' ? obj.caption : undefined,
      description: typeof obj.description === 'string' ? obj.description : undefined,
      hashtags: typeof obj.hashtags === 'string' ? obj.hashtags : undefined,
      srt: typeof obj.srt === 'string' ? obj.srt : undefined,
      frame_method: typeof obj.frame_method === 'string' ? obj.frame_method : undefined,
      title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : undefined,
    },
  };
}

/**
 * Parses pasted cuts targeted for a single video (no `input` key needed):
 * - Single JSON object, sequential objects with/without commas, or an array of objects
 * - Accepted name keys: label, name, output (plus caption)
 * - Accepted ranges: start/end, segments: [{start, end}], or {merge: true, parts: [...]}
 * - Tolerates trailing commas, smart quotes, and extra whitespace
 * - Plain lines: "00:00:04 - 00:00:34 cold_open"
 */
export function parseTargetVideoCutsText(
  rawText: string,
  videoDuration?: number,
): TargetCutParseResult {
  const cleaned = normalizePastedJsonText(rawText);
  if (!cleaned) {
    return { items: [], validCount: 0, errorCount: 0 };
  }

  const items: TargetCutParseItem[] = [];

  if (cleaned.startsWith('{') || cleaned.startsWith('[')) {
    let parsedArray: unknown[] | null = null;
    if (cleaned.startsWith('[')) {
      try {
        const res = JSON.parse(cleaned);
        if (Array.isArray(res)) parsedArray = res;
      } catch {
        parsedArray = null;
      }
    }

    if (parsedArray) {
      parsedArray.forEach((entry, idx) => {
        if (!entry || typeof entry !== 'object') {
          items.push({
            id: nextLocalId('paste_item'),
            name: `item_${idx + 1}`,
            segments: [],
            startSeconds: 0,
            endSeconds: 0,
            error: `Item ${idx + 1} is not a JSON object.`,
          });
        } else {
          items.push(
            buildTargetItemFromJsonObj(entry as Record<string, unknown>, idx, videoDuration),
          );
        }
      });
    } else {
      const inner = cleaned.startsWith('[') ? cleaned.slice(1, cleaned.endsWith(']') ? -1 : undefined) : cleaned;
      const { blocks, unclosed } = extractTopLevelJsonObjects(inner);
      if (blocks.length === 0) {
        items.push({
          id: nextLocalId('paste_item'),
          name: 'item_1',
          segments: [],
          startSeconds: 0,
          endSeconds: 0,
          error: 'Could not read JSON object — check braces and quotes.',
        });
      } else {
        blocks.forEach((block, idx) => {
          try {
            const obj = JSON.parse(normalizePastedJsonText(block)) as Record<string, unknown>;
            items.push(buildTargetItemFromJsonObj(obj, idx, videoDuration));
          } catch (err) {
            items.push({
              id: nextLocalId('paste_item'),
              name: `item_${idx + 1}`,
              segments: [],
              startSeconds: 0,
              endSeconds: 0,
              error: `Object #${idx + 1}: ${err instanceof Error ? err.message : 'Invalid JSON syntax.'}`,
            });
          }
        });
        if (unclosed) {
          items.push({
            id: nextLocalId('paste_item'),
            name: `item_${blocks.length + 1}`,
            segments: [],
            startSeconds: 0,
            endSeconds: 0,
            error: 'Trailing object has an unclosed "{" brace.',
          });
        }
      }
    }
  } else {
    const lines = cleaned
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    lines.forEach((line, idx) => {
      const match = line.match(
        /^(\d{1,4}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?|\d+(?:\.\d+)?)\s*(?:-|–|—|to|->)\s*(\d{1,4}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?|\d+(?:\.\d+)?)(?:\s+(.*))?$/i,
      );
      if (!match) {
        items.push({
          id: nextLocalId('paste_item'),
          name: `line_${idx + 1}`,
          segments: [],
          startSeconds: 0,
          endSeconds: 0,
          error: `Line ${idx + 1}: expected "00:00:04 - 00:00:34 label".`,
        });
        return;
      }

      const start = parseTimestamp(match[1]);
      const end = parseTimestamp(match[2]);
      const label = (match[3] || '').trim() || `clip_${idx + 1}`;
      let lineError: string | undefined;

      if (start === null || end === null) {
        lineError = `Line ${idx + 1}: invalid timestamp.`;
      } else if (end <= start) {
        lineError = `Line ${idx + 1}: end time must be after start time.`;
      } else if (videoDuration && videoDuration > 0 && end > videoDuration + 0.1) {
        lineError = `Line ${idx + 1}: end (${formatTimecode(end, false)}) exceeds duration (${formatTimecode(videoDuration, false)}).`;
      }

      items.push({
        id: nextLocalId('paste_item'),
        name: label,
        segments: [
          {
            id: nextLocalId('seg'),
            startText: start !== null ? formatTimecode(start, true) : match[1],
            endText: end !== null ? formatTimecode(end, true) : match[2],
          },
        ],
        startSeconds: start ?? 0,
        endSeconds: end ?? 0,
        error: lineError,
      });
    });
  }

  const validCount = items.filter((i) => !i.error).length;
  const errorCount = items.length - validCount;
  return { items, validCount, errorCount };
}

export function validateEditableCut(
  cut: EditableCut,
  source: IndexedSourceFile | null,
): { valid: boolean; errors: string[]; parsedSegments: Segment[]; totalDuration: number } {
  const errors: string[] = [];

  if (cut.parseError) {
    errors.push(cut.parseError);
  }
  if (!cut.name.trim()) {
    errors.push('Output name is required.');
  }

  if (cut.matchStatus === 'ambiguous') {
    errors.push(`Ambiguous match for "${cut.inputHint}". Confirm exact file above.`);
  } else if (cut.matchStatus === 'missing') {
    errors.push(`Missing source "${cut.inputHint}". Assign a file in Needs attention.`);
  } else if (!source) {
    errors.push('No source assigned.');
  } else if (source.status === 'unreadable') {
    errors.push(`Source "${source.name}" is unreadable (${source.errorReason ?? 'invalid container'}).`);
  }

  if (cut.segments.length === 0) {
    errors.push('Add at least one segment.');
  }

  const videoDuration = source?.duration;
  const parsedSegments: Segment[] = [];
  let totalDuration = 0;

  cut.segments.forEach((seg, idx) => {
    const start = parseTimestamp(seg.startText);
    const end = parseTimestamp(seg.endText);
    const prefix = cut.segments.length > 1 ? `Segment ${idx + 1}: ` : '';

    if (start === null) {
      errors.push(`${prefix}Invalid start time "${seg.startText}".`);
      return;
    }
    if (end === null) {
      errors.push(`${prefix}Invalid end time "${seg.endText}".`);
      return;
    }
    if (end <= start) {
      errors.push(`${prefix}End time is before start time.`);
      return;
    }
    if (videoDuration !== undefined && videoDuration > 0 && end > videoDuration + 0.1) {
      errors.push(
        `${prefix}End time (${formatTimecode(end, false)}) is past video duration (${formatTimecode(videoDuration, false)}).`,
      );
      return;
    }
    parsedSegments.push({ start, end });
    totalDuration += end - start;
  });

  return {
    valid: errors.length === 0,
    errors,
    parsedSegments,
    totalDuration,
  };
}
