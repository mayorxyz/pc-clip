import {
  BaseTextStyle,
  BrandTextWatermark,
  CaptionAlignment,
  CaptionCue,
  CaptionStyle,
  CaptionWord,
  TitleOverlay,
} from './types';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeHex(hex: string): string {
  const cleaned = (hex || '#FFFFFF').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return cleaned
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  return 'FFFFFF';
}

/**
 * Converts a #RRGGBB hex colour and 0..100 opacity percentage into ASS &HAABBGGRR format.
 * Note: ASS alpha is inverted (00 = fully opaque, FF = fully transparent).
 */
export function hexToAssColor(hex: string, opacityPercent = 100): string {
  const rgb = normalizeHex(hex);
  const r = rgb.slice(0, 2);
  const g = rgb.slice(2, 4);
  const b = rgb.slice(4, 6);
  const alphaByte = Math.round(((100 - clamp(opacityPercent, 0, 100)) / 100) * 255);
  const a = alphaByte.toString(16).toUpperCase().padStart(2, '0');
  return `&H${a}${b}${g}${r}`;
}

/** Converts a #RRGGBB hex colour into ASS inline override &HBBGGRR& format. */
export function hexToAssInlineColor(hex: string): string {
  const rgb = normalizeHex(hex);
  const r = rgb.slice(0, 2);
  const g = rgb.slice(2, 4);
  const b = rgb.slice(4, 6);
  return `&H${b}${g}${r}&`;
}

/** Formats seconds as ASS timestamp `H:MM:SS.cc` (centiseconds). */
export function formatAssTimestamp(seconds: number): string {
  const totalCs = Math.max(0, Math.round(seconds * 100));
  const hrs = Math.floor(totalCs / 360000);
  const mins = Math.floor((totalCs % 360000) / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/** Formats seconds as SRT timestamp `HH:MM:SS,mmm`. */
export function formatSrtTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/** Escapes characters that have special meaning inside ASS Dialogue text. */
export function escapeAssText(text: string): string {
  return (text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\u29F5') // avoid breaking ASS override tags with raw backslashes
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\n/g, '\\N');
}

/**
 * Escapes a filesystem path for FFmpeg's `ass` filter option syntax on Windows/POSIX.
 * Windows drive colons (`C:\...`), backslashes, single quotes, and special filter chars
 * must be escaped carefully so libass opens the exact file.
 */
export function escapeFfmpegFilterPath(filePath: string): string {
  const clean = (filePath || '')
    .replace(/^\\\\\?\\UNC\\/, '\\\\')
    .replace(/^\\\\\?\\/, '');
  return clean
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "'\\''")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function buildFfmpegAssFilter(assFilePath: string, fontsDir?: string): string {
  const escapedAss = escapeFfmpegFilterPath(assFilePath);
  if (fontsDir && fontsDir.trim()) {
    const escapedFonts = escapeFfmpegFilterPath(fontsDir);
    return `ass=filename='${escapedAss}':fontsdir='${escapedFonts}'`;
  }
  return `ass=filename='${escapedAss}'`;
}

/**
 * Maps horizontal alignment into ASS middle-row anchor (\an4 / \an5 / \an6)
 * so dragged `(posX%, posY%)` coordinates represent the visual anchor center vertically.
 */
function alignmentToAssNum(alignment: CaptionAlignment): number {
  if (alignment === 'left') return 4;
  if (alignment === 'right') return 6;
  return 5;
}

/**
 * Evenly distributes word timestamps across a cue's duration when explicit
 * per-word timestamps are absent (e.g., imported SRT or manually edited lines).
 */
export function synthesizeWordTimings(text: string, start: number, end: number): CaptionWord[] {
  const tokens = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  if (tokens.length === 0) return [];
  const safeStart = Math.max(0, start);
  const safeEnd = Math.max(safeStart + 0.1, end);
  const totalDur = safeEnd - safeStart;
  const totalWeight = tokens.reduce((acc, w) => acc + Math.max(1, w.length), 0);

  let cursor = safeStart;
  return tokens.map((word, idx) => {
    const weight = Math.max(1, word.length);
    const dur = idx === tokens.length - 1 ? safeEnd - cursor : (weight / totalWeight) * totalDur;
    const item: CaptionWord = {
      text: word,
      start: cursor,
      end: Math.min(safeEnd, cursor + Math.max(0.04, dur)),
    };
    cursor = item.end;
    return item;
  });
}

function getCueWords(cue: CaptionCue): CaptionWord[] {
  if (cue.words && cue.words.length > 0) {
    return cue.words
      .filter((w) => w.text.trim().length > 0)
      .map((w) => ({
        text: w.text.trim(),
        start: Math.max(cue.start, w.start),
        end: Math.max(w.start + 0.03, w.end),
      }));
  }
  return synthesizeWordTimings(cue.text, cue.start, cue.end);
}

/**
 * Splits or groups transcript cues so each displayed caption contains at most
 * `wordsPerCaption` words (1..8), preserving word-level timing accurately.
 */
export function regroupCuesByWordsPerCaption(
  cues: CaptionCue[],
  wordsPerCaption: number,
): CaptionCue[] {
  const maxWords = clamp(Math.round(wordsPerCaption || 5), 1, 8);
  const result: CaptionCue[] = [];

  for (const cue of cues) {
    const cleaned = cue.text.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const words = getCueWords({ ...cue, text: cleaned });
    if (words.length <= maxWords) {
      result.push({
        id: cue.id,
        start: cue.start,
        end: Math.max(cue.start + 0.05, cue.end),
        text: cleaned,
        words,
      });
      continue;
    }

    for (let i = 0; i < words.length; i += maxWords) {
      const slice = words.slice(i, i + maxWords);
      const start = slice[0].start;
      const end = Math.max(start + 0.08, slice[slice.length - 1].end);
      result.push({
        id: `${cue.id}_g${i}`,
        start,
        end,
        text: slice.map((w) => w.text).join(' '),
        words: slice,
      });
    }
  }

  return result;
}

/**
 * Wraps words into lines that approximate `maxCharsPerLine` for consistent width
 * matching between JASSUB preview and FFmpeg libass export.
 */
export function wrapWordsIntoLines(
  words: string[],
  maxCharsPerLine: number,
): number[] {
  if (words.length === 0) return [];
  const limit = Math.max(8, Math.round(maxCharsPerLine));
  const breaks: number[] = [];
  let lineLen = 0;

  for (let i = 0; i < words.length; i++) {
    const wLen = words[i].length;
    if (lineLen === 0) {
      lineLen = wLen;
    } else if (lineLen + 1 + wLen > limit) {
      breaks.push(i);
      lineLen = wLen;
    } else {
      lineLen += 1 + wLen;
    }
  }
  return breaks;
}

function estimateMaxCharsPerLine(
  videoWidth: number,
  scaledFontSize: number,
  lineWidthPercent: number,
  uppercase: boolean,
): number {
  const usablePx = videoWidth * (clamp(lineWidthPercent, 30, 96) / 100);
  const avgGlyphFactor = uppercase ? 0.62 : 0.52;
  const approxCharPx = Math.max(6, scaledFontSize * avgGlyphFactor);
  return Math.max(10, Math.floor(usablePx / approxCharPx));
}

function buildStyleLine(
  name: string,
  style: BaseTextStyle,
  scale: number,
  primaryColorHex: string,
  secondaryColorHex: string,
): string {
  const scaledSize = Math.max(12, Math.round(style.fontSize * scale));
  const scaledOutline = Math.max(0, +(style.outlineWidth * scale).toFixed(2));
  const scaledShadow = Math.max(0, +(style.shadowDepth * scale).toFixed(2));

  const primary = hexToAssColor(primaryColorHex, 100);
  const secondary = hexToAssColor(secondaryColorHex, 100);
  const borderStyle = style.bgBoxEnabled ? 3 : 1;
  const outlineCol = style.bgBoxEnabled
    ? hexToAssColor(style.bgBoxColor, style.bgBoxOpacity)
    : hexToAssColor(style.outlineColor, 100);
  const backCol = style.bgBoxEnabled
    ? hexToAssColor(style.bgBoxColor, style.bgBoxOpacity)
    : hexToAssColor('#000000', 65);

  const boldFlag = style.bold ? -1 : 0;
  const italicFlag = style.italic ? -1 : 0;
  const alignNum = alignmentToAssNum(style.alignment);
  const effectiveOutline = style.bgBoxEnabled
    ? Math.max(Math.round(8 * scale), scaledOutline)
    : scaledOutline;
  const effectiveShadow = style.bgBoxEnabled ? 0 : scaledShadow;

  // Format:
  // Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour,
  // Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle,
  // BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
  return `Style: ${name},${style.fontFamily},${scaledSize},${primary},${secondary},${outlineCol},${backCol},${boldFlag},${italicFlag},0,0,100,100,0,0,${borderStyle},${effectiveOutline},${effectiveShadow},${alignNum},20,20,20,1`;
}

function buildMotionPrefix(params: {
  animation: 'none' | 'fade' | 'pop' | 'slide-up' | 'bounce';
  speed: number;
  x: number;
  y: number;
  videoHeight: number;
  alignment: CaptionAlignment;
  durationMs: number;
}): string {
  const align = alignmentToAssNum(params.alignment);
  const speed = clamp(params.speed || 1, 0.5, 2.0);
  const x = Math.round(params.x);
  const y = Math.round(params.y);
  const maxDur = Math.max(80, Math.round(params.durationMs));
  const scaled = (baseMs: number) => Math.max(30, Math.min(maxDur, Math.round(baseMs / speed)));

  switch (params.animation) {
    case 'fade': {
      const inMs = scaled(180);
      const outMs = scaled(140);
      return `{\\an${align}\\pos(${x},${y})\\fad(${inMs},${outMs})}`;
    }
    case 'pop': {
      const d1 = scaled(110);
      const d2 = scaled(200);
      return `{\\an${align}\\pos(${x},${y})\\fscx65\\fscy65\\t(0,${d1},\\fscx110\\fscy110)\\t(${d1},${d2},\\fscx100\\fscy100)}`;
    }
    case 'slide-up': {
      const offset = Math.round(Math.max(16, params.videoHeight * 0.04));
      const moveMs = scaled(220);
      const fadeIn = scaled(160);
      const fadeOut = scaled(100);
      return `{\\an${align}\\move(${x},${y + offset},${x},${y},0,${moveMs})\\fad(${fadeIn},${fadeOut})}`;
    }
    case 'bounce': {
      const d1 = scaled(110);
      const d2 = scaled(200);
      const d3 = scaled(290);
      return `{\\an${align}\\pos(${x},${y})\\fscx60\\fscy60\\t(0,${d1},\\fscx120\\fscy120)\\t(${d1},${d2},\\fscx92\\fscy92)\\t(${d2},${d3},\\fscx100\\fscy100)}`;
    }
    case 'none':
    default:
      return `{\\an${align}\\pos(${x},${y})}`;
  }
}

function formatTextCase(text: string, uppercase: boolean): string {
  return uppercase ? text.toUpperCase() : text;
}

function renderCueDialogueLines(
  cue: CaptionCue,
  style: CaptionStyle,
  videoWidth: number,
  videoHeight: number,
  scale: number,
): string[] {
  const start = Math.max(0, cue.start);
  const end = Math.max(start + 0.05, cue.end);
  const durMs = (end - start) * 1000;
  const x = (clamp(style.posX, 0, 100) / 100) * videoWidth;
  const y = (clamp(style.posY, 0, 100) / 100) * videoHeight;
  const scaledFont = Math.max(12, Math.round(style.fontSize * scale));
  const align = alignmentToAssNum(style.alignment);

  const words = getCueWords(cue);
  if (words.length === 0) return [];

  const displayWords = words.map((w) => formatTextCase(w.text, style.uppercase));
  const maxChars = estimateMaxCharsPerLine(
    videoWidth,
    scaledFont,
    style.lineWidthPercent,
    style.uppercase,
  );
  const lineBreakIndices = new Set(wrapWordsIntoLines(displayWords, maxChars));

  const joinWords = (renderWord: (wordText: string, idx: number) => string): string => {
    const parts: string[] = [];
    for (let i = 0; i < displayWords.length; i++) {
      if (i > 0) {
        parts.push(lineBreakIndices.has(i) ? '\\N' : ' ');
      }
      parts.push(renderWord(displayWords[i], i));
    }
    return parts.join('');
  };

  if (style.animation === 'word-highlight') {
    const hi = hexToAssInlineColor(style.highlightColor);
    const base = hexToAssInlineColor(style.textColor);
    const lines: string[] = [];

    for (let activeIdx = 0; activeIdx < words.length; activeIdx++) {
      const segStart = activeIdx === 0 ? start : words[activeIdx].start;
      const segEnd =
        activeIdx === words.length - 1
          ? end
          : Math.max(segStart + 0.04, words[activeIdx + 1].start);
      if (segEnd <= segStart) continue;

      const textBody = joinWords((wt, idx) => {
        const escaped = escapeAssText(wt);
        if (idx === activeIdx) {
          return `{\\c${hi}}${escaped}{\\c${base}}`;
        }
        return escaped;
      });
      lines.push(
        `Dialogue: 0,${formatAssTimestamp(segStart)},${formatAssTimestamp(segEnd)},Caption,,0,0,0,,{\\an${align}\\pos(${Math.round(x)},${Math.round(y)})}${textBody}`,
      );
    }
    return lines;
  }

  if (style.animation === 'karaoke') {
    const speed = clamp(style.animationSpeed || 1, 0.5, 2.0);
    // Uses Karaoke style where PrimaryColour = highlightColor and SecondaryColour = textColor.
    const textBody = joinWords((wt, idx) => {
      const w = words[idx];
      const rawCs = Math.max(1, Math.round((w.end - w.start) * 100));
      const adjustedCs = Math.max(1, Math.round(rawCs / speed));
      return `{\\kf${adjustedCs}}${escapeAssText(wt)}`;
    });
    return [
      `Dialogue: 0,${formatAssTimestamp(start)},${formatAssTimestamp(end)},CaptionKaraoke,,0,0,0,,{\\an${align}\\pos(${Math.round(x)},${Math.round(y)})}${textBody}`,
    ];
  }

  if (style.animation === 'word-by-word') {
    const lines: string[] = [];
    const speed = clamp(style.animationSpeed || 1, 0.5, 2.0);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const wStart = w.start;
      const wEnd = i === words.length - 1 ? end : Math.max(wStart + 0.05, words[i + 1].start);
      const wDurMs = Math.max(60, (wEnd - wStart) * 1000);
      const d1 = Math.max(25, Math.min(wDurMs, Math.round(90 / speed)));
      const d2 = Math.max(d1 + 15, Math.min(wDurMs, Math.round(160 / speed)));
      const tag = `{\\an${align}\\pos(${Math.round(x)},${Math.round(y)})\\fscx72\\fscy72\\t(0,${d1},\\fscx108\\fscy108)\\t(${d1},${d2},\\fscx100\\fscy100)}`;
      lines.push(
        `Dialogue: 0,${formatAssTimestamp(wStart)},${formatAssTimestamp(wEnd)},Caption,,0,0,0,,${tag}${escapeAssText(displayWords[i])}`,
      );
    }
    return lines;
  }

  const tag = buildMotionPrefix({
    animation: style.animation,
    speed: style.animationSpeed,
    x,
    y,
    videoHeight,
    alignment: style.alignment,
    durationMs: durMs,
  });
  const textBody = joinWords((wt) => escapeAssText(wt));
  return [
    `Dialogue: 0,${formatAssTimestamp(start)},${formatAssTimestamp(end)},Caption,,0,0,0,,${tag}${textBody}`,
  ];
}

function renderTitleDialogueLine(
  title: TitleOverlay,
  index: number,
  videoWidth: number,
  videoHeight: number,
  clipDuration: number,
): string | null {
  const raw = (title.text || '').trim();
  if (!raw) return null;
  const start = title.wholeClip ? 0 : Math.max(0, title.start);
  const end = title.wholeClip
    ? Math.max(0.5, clipDuration || 10)
    : Math.max(start + 0.1, title.end);
  if (end <= start) return null;

  const x = (clamp(title.style.posX, 0, 100) / 100) * videoWidth;
  const y = (clamp(title.style.posY, 0, 100) / 100) * videoHeight;
  const tag = buildMotionPrefix({
    animation: title.style.animation,
    speed: title.style.animationSpeed,
    x,
    y,
    videoHeight,
    alignment: title.style.alignment,
    durationMs: (end - start) * 1000,
  });

  const formatted = escapeAssText(formatTextCase(raw, title.style.uppercase));
  return `Dialogue: 1,${formatAssTimestamp(start)},${formatAssTimestamp(end)},Title_${index},,0,0,0,,${tag}${formatted}`;
}

/**
 * Shared typography scale factor used identically by ASS generation and
 * interactive preview hit-box bounds estimation.
 */
export function computeAssEffectiveScale(videoWidth: number, videoHeight: number): number {
  const safeW = Math.max(64, Math.round(videoWidth || 1920));
  const safeH = Math.max(64, Math.round(videoHeight || 1080));
  const scale = Math.min(safeW, safeH) >= 900
    ? safeH / 1080
    : (Math.min(safeW, safeH) / 1080) * 1.15;
  return Math.max(0.35, Math.min(4, safeH >= safeW ? (safeW / 1080) * 1.1 : scale));
}

export interface OverlayTextBoundsPercent {
  widthPercent: number;
  heightPercent: number;
  transform: string;
  lines: string[];
  scaledFontPx: number;
}

/**
 * Computes percentage bounds matching the rendered ASS text block for a
 * caption cue or title overlay so drag hit boxes sit directly over the text.
 */
export function estimateTextOverlayBoundsPercent(params: {
  text: string;
  style: BaseTextStyle;
  videoWidth: number;
  videoHeight: number;
  lineWidthPercent?: number;
  isTitle?: boolean;
  measureLineWidthPx?: (line: string, fontPx: number, style: BaseTextStyle) => number;
}): OverlayTextBoundsPercent {
  const safeW = Math.max(64, Math.round(params.videoWidth || 1920));
  const safeH = Math.max(64, Math.round(params.videoHeight || 1080));
  const effectiveScale = computeAssEffectiveScale(safeW, safeH);
  const scaledFontPx = Math.max(12, Math.round(params.style.fontSize * effectiveScale));
  const displayText = formatTextCase((params.text || '').trim(), params.style.uppercase);

  let lines: string[];
  if (params.isTitle) {
    lines = displayText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) lines = [''];
  } else {
    const words = displayText.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines = [''];
    } else {
      const maxChars = estimateMaxCharsPerLine(
        safeW,
        scaledFontPx,
        params.lineWidthPercent ?? 82,
        params.style.uppercase,
      );
      const breakSet = new Set(wrapWordsIntoLines(words, maxChars));
      lines = [];
      let current = '';
      for (let i = 0; i < words.length; i++) {
        if (i === 0) {
          current = words[i];
        } else if (breakSet.has(i)) {
          lines.push(current);
          current = words[i];
        } else {
          current += ` ${words[i]}`;
        }
      }
      if (current) lines.push(current);
    }
  }

  const avgGlyphFactor = params.style.uppercase ? 0.62 : 0.52;
  const maxLineWidthPx = lines.reduce((max, line) => {
    const measured = params.measureLineWidthPx
      ? params.measureLineWidthPx(line, scaledFontPx, params.style)
      : Math.max(1, line.length) * scaledFontPx * avgGlyphFactor;
    return Math.max(max, Number.isFinite(measured) ? measured : 0);
  }, 0);

  const scaledOutline = Math.max(0, +(params.style.outlineWidth * effectiveScale).toFixed(2));
  const effectivePad = params.style.bgBoxEnabled
    ? Math.max(Math.round(8 * effectiveScale), scaledOutline)
    : scaledOutline;
  const hPadPx = effectivePad + scaledFontPx * 0.22;
  const vPadPx = effectivePad + scaledFontPx * 0.14;

  const boxWidthPx = Math.max(scaledFontPx * 1.2, maxLineWidthPx + hPadPx * 2);
  const lineHeightPx = scaledFontPx * 1.08;
  const boxHeightPx = Math.max(scaledFontPx * 1.1, lines.length * lineHeightPx + vPadPx * 2);

  const transform =
    params.style.alignment === 'left'
      ? 'translate(0%, -50%)'
      : params.style.alignment === 'right'
        ? 'translate(-100%, -50%)'
        : 'translate(-50%, -50%)';

  return {
    widthPercent: Math.round(clamp((boxWidthPx / safeW) * 100, 4, 98) * 10) / 10,
    heightPercent: Math.round(clamp((boxHeightPx / safeH) * 100, 3, 90) * 10) / 10,
    transform,
    lines,
    scaledFontPx,
  };
}

/**
 * Generates the single authoritative .ass script used identically for both
 * JASSUB live preview and FFmpeg libass burned export.
 */
export function generateAssScript(params: {
  cues: CaptionCue[];
  titles: TitleOverlay[];
  style: CaptionStyle;
  videoWidth: number;
  videoHeight: number;
  durationSeconds?: number;
  watermark?: BrandTextWatermark;
  captionsEnabled?: boolean;
  titlesEnabled?: boolean;
}): string {
  const videoWidth = Math.max(64, Math.round(params.videoWidth || 1920));
  const videoHeight = Math.max(64, Math.round(params.videoHeight || 1080));
  const duration = Math.max(0.5, params.durationSeconds || 10);
  const captionsEnabled = params.captionsEnabled !== false;
  const titlesEnabled = params.titlesEnabled !== false;
  // Scale typography relative to a 1080px reference height (min axis capped gently for vertical videos)
  const effectiveScale = computeAssEffectiveScale(videoWidth, videoHeight);

  const styles: string[] = [
    buildStyleLine(
      'Caption',
      params.style,
      effectiveScale,
      params.style.textColor,
      params.style.highlightColor,
    ),
    buildStyleLine(
      'CaptionKaraoke',
      params.style,
      effectiveScale,
      params.style.highlightColor,
      params.style.textColor,
    ),
  ];

  const activeTitles = titlesEnabled
    ? params.titles.filter((t) => t.text.trim().length > 0)
    : [];
  activeTitles.forEach((title, idx) => {
    styles.push(
      buildStyleLine(
        `Title_${idx}`,
        title.style,
        effectiveScale,
        title.style.textColor,
        title.style.textColor,
      ),
    );
  });

  const wm = params.watermark;
  const hasWatermark = Boolean(wm && wm.enabled && wm.text.trim().length > 0);
  if (hasWatermark && wm) {
    const wmFontSize = Math.max(12, Math.round((clamp(wm.sizePercent, 1, 20) / 100) * videoHeight));
    const wmPrimary = hexToAssColor(wm.color, clamp(wm.opacity, 0, 100));
    const wmOutline = hexToAssColor('#000000', Math.round(clamp(wm.opacity, 0, 100) * 0.45));
    const wmBack = hexToAssColor('#000000', 0);
    const wmOutlineWidth = Math.max(0, +(wmFontSize * 0.045).toFixed(2));
    styles.push(
      `Style: BrandWatermark,${wm.fontFamily},${wmFontSize},${wmPrimary},${wmPrimary},${wmOutline},${wmBack},-1,0,0,0,100,100,0,0,1,${wmOutlineWidth},0,5,10,10,10,1`,
    );
  }

  const regroupedCues = captionsEnabled
    ? regroupCuesByWordsPerCaption(params.cues, params.style.wordsPerCaption)
    : [];

  const events: string[] = [];
  if (captionsEnabled) {
    for (const cue of regroupedCues) {
      events.push(
        ...renderCueDialogueLines(cue, params.style, videoWidth, videoHeight, effectiveScale),
      );
    }
  }
  activeTitles.forEach((title, idx) => {
    const line = renderTitleDialogueLine(title, idx, videoWidth, videoHeight, duration);
    if (line) events.push(line);
  });

  if (hasWatermark && wm) {
    const wmStart = wm.wholeClip ? 0 : Math.max(0, wm.start);
    const wmEnd = wm.wholeClip ? duration : Math.max(wmStart + 0.1, wm.end);
    if (wmEnd > wmStart) {
      const wx = Math.round((clamp(wm.posX, 0, 100) / 100) * videoWidth);
      const wy = Math.round((clamp(wm.posY, 0, 100) / 100) * videoHeight);
      events.push(
        `Dialogue: 2,${formatAssTimestamp(wmStart)},${formatAssTimestamp(wmEnd)},BrandWatermark,,0,0,0,,{\\an5\\pos(${wx},${wy})}${escapeAssText(wm.text.trim())}`,
      );
    }
  }

  return [
    '[Script Info]',
    'Title: Clipper Captions',
    'ScriptType: v4.00+',
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    `PlayResX: ${videoWidth}`,
    `PlayResY: ${videoHeight}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

function parseSrtTimeToSeconds(raw: string): number {
  const m = raw.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return 0;
  const hrs = parseInt(m[1], 10);
  const mins = parseInt(m[2], 10);
  const secs = parseInt(m[3], 10);
  const ms = parseInt(m[4].padEnd(3, '0').slice(0, 3), 10);
  return hrs * 3600 + mins * 60 + secs + ms / 1000;
}

/** Parses standard SRT subtitle files into CaptionCue[] with synthesized word timings. */
export function parseSrtToCues(srtText: string): CaptionCue[] {
  const normalized = (srtText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: CaptionCue[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split('\n').map((l) => l.trimEnd()).filter((l) => l.length > 0);
    if (lines.length < 2) continue;
    const timeLineIdx = lines[0].includes('-->') ? 0 : 1;
    if (!lines[timeLineIdx]?.includes('-->')) continue;

    const [startRaw, endRaw] = lines[timeLineIdx].split('-->');
    const start = parseSrtTimeToSeconds(startRaw);
    const end = Math.max(start + 0.1, parseSrtTimeToSeconds(endRaw));
    const text = lines
      .slice(timeLineIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (!text) continue;
    cues.push({
      id: `srt_${i}_${Math.round(start * 1000)}`,
      start,
      end,
      text,
      words: synthesizeWordTimings(text, start, end),
    });
  }

  return cues;
}

/** Serializes CaptionCue[] back to standard .srt subtitle format. */
export function cuesToSrt(cues: CaptionCue[]): string {
  return cues
    .filter((c) => c.text.trim().length > 0)
    .map((cue, idx) => {
      const start = formatSrtTimestamp(cue.start);
      const end = formatSrtTimestamp(Math.max(cue.start + 0.05, cue.end));
      return `${idx + 1}\n${start} --> ${end}\n${cue.text.trim()}`;
    })
    .join('\n\n')
    .concat(cues.length > 0 ? '\n' : '');
}

interface WhisperTokenRaw {
  text?: string;
  offsets?: { from?: number; to?: number };
}

interface WhisperSegmentRaw {
  offsets?: { from?: number; to?: number };
  text?: string;
  tokens?: WhisperTokenRaw[];
}

/**
 * Parses `whisper-cli -ojf` full JSON output into CaptionCue[] with word-level timestamps.
 * Merges BPE subword tokens cleanly (tokens starting with a space begin a new word;
 * special tokens like `[_BEG_]`, `[_TT_123]` are ignored).
 */
export function parseWhisperFullJson(jsonData: unknown): CaptionCue[] {
  if (!jsonData || typeof jsonData !== 'object') return [];
  const transcription = (jsonData as { transcription?: WhisperSegmentRaw[] }).transcription;
  if (!Array.isArray(transcription)) return [];

  const cues: CaptionCue[] = [];
  for (let i = 0; i < transcription.length; i++) {
    const seg = transcription[i];
    if (!seg || typeof seg !== 'object') continue;
    const segStart = Math.max(0, (seg.offsets?.from ?? 0) / 1000);
    const segEnd = Math.max(segStart + 0.1, (seg.offsets?.to ?? 0) / 1000);
    const segText = (seg.text || '').replace(/\s+/g, ' ').trim();
    if (!segText) continue;

    let words: CaptionWord[] = [];
    if (Array.isArray(seg.tokens) && seg.tokens.length > 0) {
      for (const tok of seg.tokens) {
        const rawTok = tok.text ?? '';
        // Skip whisper special control tokens like [_BEG_], [_TT_50], [BLANK_AUDIO]
        if (!rawTok || /^\[_.*\]$/.test(rawTok.trim()) || rawTok.trim() === '[BLANK_AUDIO]') {
          continue;
        }
        const tokStart = Math.max(segStart, (tok.offsets?.from ?? segStart * 1000) / 1000);
        const tokEnd = Math.max(tokStart + 0.02, (tok.offsets?.to ?? tokStart * 1000 + 80) / 1000);
        const startsNewWord = /^\s/.test(rawTok) || words.length === 0;
        const cleanPiece = rawTok.trim();
        if (!cleanPiece) continue;

        if (startsNewWord) {
          words.push({ text: cleanPiece, start: tokStart, end: tokEnd });
        } else {
          const prev = words[words.length - 1];
          prev.text += cleanPiece;
          prev.end = Math.max(prev.end, tokEnd);
        }
      }
    }

    if (words.length === 0) {
      words = synthesizeWordTimings(segText, segStart, segEnd);
    }

    const finalStart = words[0]?.start ?? segStart;
    const finalEnd = Math.max(finalStart + 0.08, words[words.length - 1]?.end ?? segEnd);
    cues.push({
      id: `cue_${i}_${Math.round(finalStart * 1000)}`,
      start: finalStart,
      end: finalEnd,
      text: words.map((w) => w.text).join(' '),
      words,
    });
  }

  return cues;
}
