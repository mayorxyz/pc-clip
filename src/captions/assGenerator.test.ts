import assert from 'node:assert/strict';
import {
  buildFfmpegAssFilter,
  computeAssEffectiveScale,
  cuesToSrt,
  escapeAssText,
  escapeFfmpegFilterPath,
  estimateTextOverlayBoundsPercent,
  formatAssTimestamp,
  formatSrtTimestamp,
  generateAssScript,
  hexToAssColor,
  hexToAssInlineColor,
  parseSrtToCues,
  parseWhisperFullJson,
  regroupCuesByWordsPerCaption,
  synthesizeWordTimings,
  wrapWordsIntoLines,
} from './assGenerator';
import {
  assHasDialogueEvents,
  buildBrandingFilterComplex,
  computeLogoCornerPoint,
  computeWatermarkCornerPoint,
  DEFAULT_LOGO_OVERLAY,
  DEFAULT_TEXT_WATERMARK,
  snapBrandPosition,
} from './branding';
import { BUILT_IN_CAPTION_PRESETS, DEFAULT_CAPTION_STYLE, DEFAULT_TITLE_STYLE } from './presets';
import type { BrandTextWatermark, CaptionAnimation, CaptionCue, TitleAnimation, TitleOverlay } from './types';

function makeCue(overrides?: Partial<CaptionCue>): CaptionCue {
  const start = overrides?.start ?? 1.0;
  const end = overrides?.end ?? 4.0;
  const text = overrides?.text ?? 'Hello world from offline clipper captions';
  return {
    id: overrides?.id ?? 'c1',
    start,
    end,
    text,
    words: overrides?.words ?? synthesizeWordTimings(text, start, end),
  };
}

// 1. Colour conversions
assert.equal(hexToAssColor('#FF0000', 100), '&H000000FF');
assert.equal(hexToAssColor('#00FF00', 50), '&H8000FF00');
assert.equal(hexToAssColor('#112233', 0), '&HFF332211');
assert.equal(hexToAssColor('#F0A', 100), '&H00AA00FF');
assert.equal(hexToAssInlineColor('#F26B35'), '&H356BF2&');

// 2. Timestamps
assert.equal(formatAssTimestamp(0), '0:00:00.00');
assert.equal(formatAssTimestamp(3661.25), '1:01:01.25');
assert.equal(formatSrtTimestamp(3661.254), '01:01:01,254');

// 3. Escaping ASS text and Windows FFmpeg filter paths
assert.equal(escapeAssText('Line 1\nLine 2 {tag}'), 'Line 1\\NLine 2 (tag)');
assert.ok(escapeFfmpegFilterPath('C:\\Users\\Alice Smith\\AppData\\temp\\burn.ass').startsWith('C\\:/Users/Alice Smith/AppData/temp/burn.ass'));
assert.ok(escapeFfmpegFilterPath("D:\\O'Brien\\a[1];b,c.ass").includes("'\\''"));
assert.ok(escapeFfmpegFilterPath("D:\\O'Brien\\a[1];b,c.ass").includes('\\[1\\]\\;b\\,c'));
const filterStr = buildFfmpegAssFilter('C:\\temp\\sub.ass', 'C:\\Program Files\\Clipper\\resources\\fonts');
assert.equal(
  filterStr,
  "ass=filename='C\\:/temp/sub.ass':fontsdir='C\\:/Program Files/Clipper/resources/fonts'",
);

// 4. Built-in presets exist with exact required names
const presetNames = BUILT_IN_CAPTION_PRESETS.map((p) => p.name);
assert.deepEqual(presetNames, ['Clean', 'Bold Highlight', 'Pop', 'Karaoke', 'Boxed']);

// 5. All 8 caption animations produce valid .ass output
const captionAnimations: CaptionAnimation[] = [
  'none',
  'fade',
  'pop',
  'slide-up',
  'bounce',
  'word-highlight',
  'karaoke',
  'word-by-word',
];

for (const anim of captionAnimations) {
  const ass = generateAssScript({
    cues: [makeCue()],
    titles: [],
    style: {
      ...DEFAULT_CAPTION_STYLE,
      animation: anim,
      animationSpeed: 1.5,
      wordsPerCaption: 4,
    },
    videoWidth: 1920,
    videoHeight: 1080,
    durationSeconds: 10,
  });
  assert.ok(ass.includes('PlayResX: 1920'));
  assert.ok(ass.includes('PlayResY: 1080'));
  assert.ok(ass.includes('Style: Caption,'));
  assert.ok(ass.includes('Dialogue: 0,'));

  if (anim === 'fade') assert.ok(ass.includes('\\fad('));
  if (anim === 'pop') assert.ok(ass.includes('\\fscx65\\fscy65') && ass.includes('\\fscx110\\fscy110'));
  if (anim === 'slide-up') assert.ok(ass.includes('\\move('));
  if (anim === 'bounce') assert.ok(ass.includes('\\fscx120\\fscy120') && ass.includes('\\fscx92\\fscy92'));
  if (anim === 'word-highlight') assert.ok(ass.includes('{\\c&H356BF2&}'));
  if (anim === 'karaoke') {
    assert.ok(ass.includes('CaptionKaraoke'));
    assert.ok(ass.includes('\\kf'));
  }
  if (anim === 'word-by-word') {
    const dlgLines = ass.split('\n').filter((l) => l.startsWith('Dialogue: 0,'));
    assert.equal(dlgLines.length, 6, 'word-by-word should emit one event per word');
  }
}

// 6. All 5 title animations + wholeClip + timed titles
const titleAnimations: TitleAnimation[] = ['none', 'fade', 'pop', 'slide-up', 'bounce'];
for (const anim of titleAnimations) {
  const titles: TitleOverlay[] = [
    {
      id: 't1',
      text: 'Opening Hook',
      wholeClip: true,
      start: 0,
      end: 3,
      style: { ...DEFAULT_TITLE_STYLE, animation: anim, posX: 25, posY: 15, uppercase: true },
    },
    {
      id: 't2',
      text: 'Callout',
      wholeClip: false,
      start: 2.5,
      end: 6.0,
      style: { ...DEFAULT_TITLE_STYLE, animation: 'none', posX: 75, posY: 30, uppercase: false },
    },
  ];
  const ass = generateAssScript({
    cues: [],
    titles,
    style: DEFAULT_CAPTION_STYLE,
    videoWidth: 1080,
    videoHeight: 1920,
    durationSeconds: 15.5,
  });
  assert.ok(ass.includes('Style: Title_0,'));
  assert.ok(ass.includes('Style: Title_1,'));
  assert.ok(ass.includes('OPENING HOOK'));
  assert.ok(ass.includes('Callout'));
  // wholeClip ends at clip duration (15.50s)
  assert.ok(ass.includes('Dialogue: 1,0:00:00.00,0:00:15.50,Title_0'));
  // Percentage coordinates mapped to 1080x1920
  assert.ok(ass.includes('270,288')); // 25% of 1080 = 270, 15% of 1920 = 288
  assert.ok(ass.includes('810,576')); // 75% of 1080 = 810, 30% of 1920 = 576
}

// 7. Boxed style (BorderStyle 3), alignment, bold/italic/uppercase, outline/shadow
const boxedAss = generateAssScript({
  cues: [makeCue({ text: 'hello boxed' })],
  titles: [],
  style: {
    ...DEFAULT_CAPTION_STYLE,
    bgBoxEnabled: true,
    bgBoxColor: '#141414',
    bgBoxOpacity: 80,
    bold: true,
    italic: true,
    uppercase: true,
    alignment: 'left',
    outlineWidth: 6,
    shadowDepth: 4,
    posX: 10,
    posY: 50,
  },
  videoWidth: 1920,
  videoHeight: 1080,
  durationSeconds: 10,
});
assert.ok(boxedAss.includes(',-1,-1,0,0,100,100,0,0,3,')); // Bold=-1, Italic=-1, BorderStyle=3
assert.ok(boxedAss.includes('\\an4\\pos(192,540)')); // Left alignment anchor \an4
assert.ok(boxedAss.includes('HELLO BOXED'));

// 8. Speed scaling changes fade/pop durations cleanly
const slowFade = generateAssScript({
  cues: [makeCue()],
  titles: [],
  style: { ...DEFAULT_CAPTION_STYLE, animation: 'fade', animationSpeed: 0.5 },
  videoWidth: 1920,
  videoHeight: 1080,
});
const fastFade = generateAssScript({
  cues: [makeCue()],
  titles: [],
  style: { ...DEFAULT_CAPTION_STYLE, animation: 'fade', animationSpeed: 2.0 },
  videoWidth: 1920,
  videoHeight: 1080,
});
assert.ok(slowFade.includes('\\fad(360,280)'));
assert.ok(fastFade.includes('\\fad(90,70)'));

// 9. wordsPerCaption grouping (1..8) and line wrapping
const longCue = makeCue({ text: 'one two three four five six seven eight nine' });
const grouped3 = regroupCuesByWordsPerCaption([longCue], 3);
assert.equal(grouped3.length, 3);
assert.equal(grouped3[0].text, 'one two three');
assert.equal(grouped3[2].text, 'seven eight nine');
const grouped1 = regroupCuesByWordsPerCaption([longCue], 1);
assert.equal(grouped1.length, 9);
const wrapped = wrapWordsIntoLines(['superlong', 'word', 'here', 'now'], 12);
assert.ok(wrapped.length >= 1);

// 10. SRT import/export roundtrip
const sampleCues: CaptionCue[] = [
  makeCue({ id: 'a', start: 0.5, end: 2.25, text: 'First caption line' }),
  makeCue({ id: 'b', start: 3.0, end: 5.5, text: 'Second caption line' }),
];
const srtOut = cuesToSrt(sampleCues);
const reparsed = parseSrtToCues(srtOut);
assert.equal(reparsed.length, 2);
assert.equal(reparsed[0].text, 'First caption line');
assert.ok(Math.abs(reparsed[0].start - 0.5) < 0.01);
assert.ok(Math.abs(reparsed[1].end - 5.5) < 0.01);
assert.ok(reparsed[0].words && reparsed[0].words.length === 3);

// 11. Whisper -ojf full JSON subword token merging + control token skipping
const whisperJson = {
  transcription: [
    {
      offsets: { from: 0, to: 2000 },
      text: ' Hello wonderful world!',
      tokens: [
        { text: '[_BEG_]', offsets: { from: 0, to: 0 } },
        { text: ' Hel', offsets: { from: 100, to: 300 } },
        { text: 'lo', offsets: { from: 300, to: 500 } },
        { text: ' wonderful', offsets: { from: 600, to: 1200 } },
        { text: ' world', offsets: { from: 1250, to: 1700 } },
        { text: '!', offsets: { from: 1700, to: 1850 } },
        { text: '[_TT_100]', offsets: { from: 2000, to: 2000 } },
      ],
    },
  ],
};
const parsedWhisper = parseWhisperFullJson(whisperJson);
assert.equal(parsedWhisper.length, 1);
assert.equal(parsedWhisper[0].text, 'Hello wonderful world!');
assert.equal(parsedWhisper[0].words?.length, 3);
assert.equal(parsedWhisper[0].words?.[0].text, 'Hello');
assert.equal(parsedWhisper[0].words?.[0].start, 0.1);
assert.equal(parsedWhisper[0].words?.[0].end, 0.5);
assert.equal(parsedWhisper[0].words?.[2].text, 'world!');

// 12. Brand text watermark inside generateAssScript (whole clip + timed + disabled/empty)
const wmWhole: BrandTextWatermark = {
  ...DEFAULT_TEXT_WATERMARK,
  enabled: true,
  text: '@mybrand',
  fontFamily: 'Poppins',
  color: '#F26B35',
  sizePercent: 5, // 5% of 1080 = 54px
  opacity: 50,
  posX: 80,
  posY: 90,
  wholeClip: true,
};
const wmAss = generateAssScript({
  cues: [],
  titles: [],
  style: DEFAULT_CAPTION_STYLE,
  watermark: wmWhole,
  videoWidth: 1920,
  videoHeight: 1080,
  durationSeconds: 12,
});
assert.ok(wmAss.includes('Style: BrandWatermark,Poppins,54,&H80356BF2'));
assert.ok(wmAss.includes('Dialogue: 2,0:00:00.00,0:00:12.00,BrandWatermark,,0,0,0,,{\\an5\\pos(1536,972)}@mybrand'));
assert.equal(assHasDialogueEvents(wmAss), true);

const wmTimedAss = generateAssScript({
  cues: [],
  titles: [],
  style: DEFAULT_CAPTION_STYLE,
  watermark: { ...wmWhole, wholeClip: false, start: 2.5, end: 7.25 },
  videoWidth: 1920,
  videoHeight: 1080,
  durationSeconds: 12,
});
assert.ok(wmTimedAss.includes('Dialogue: 2,0:00:02.50,0:00:07.25,BrandWatermark'));

const emptyNoWmAss = generateAssScript({
  cues: [],
  titles: [],
  style: DEFAULT_CAPTION_STYLE,
  watermark: { ...wmWhole, enabled: false },
  videoWidth: 1920,
  videoHeight: 1080,
  durationSeconds: 12,
});
assert.ok(!emptyNoWmAss.includes('BrandWatermark'));
assert.equal(assHasDialogueEvents(emptyNoWmAss), false);

const whitespaceWmAss = generateAssScript({
  cues: [],
  titles: [],
  style: DEFAULT_CAPTION_STYLE,
  watermark: { ...wmWhole, text: '   ' },
  videoWidth: 1920,
  videoHeight: 1080,
  durationSeconds: 12,
});
assert.equal(assHasDialogueEvents(whitespaceWmAss), false);

// 13. Corner snapping & margin calculations (percentage-based)
const logoTL = computeLogoCornerPoint({
  corner: 'top-left',
  marginPercent: 5,
  sizePercent: 10,
  aspectRatio: 1,
  videoWidth: 1000,
  videoHeight: 1000,
});
assert.equal(logoTL.posX, 10); // margin 5% + halfW 5%
assert.equal(logoTL.posY, 10); // margin 5% + halfH 5%

const logoBR = computeLogoCornerPoint({
  corner: 'bottom-right',
  marginPercent: 5,
  sizePercent: 10,
  aspectRatio: 1,
  videoWidth: 1000,
  videoHeight: 1000,
});
assert.equal(logoBR.posX, 90);
assert.equal(logoBR.posY, 90);

const wmTR = computeWatermarkCornerPoint({
  corner: 'top-right',
  marginPercent: 4,
  sizePercent: 4,
  text: 'Brand',
  videoWidth: 1920,
  videoHeight: 1080,
});
assert.ok(wmTR.posX > 85 && wmTR.posX < 98);
assert.ok(wmTR.posY > 4 && wmTR.posY < 10);

const snappedCorner = snapBrandPosition({
  rawX: 11.2,
  rawY: 9.1,
  halfW: 5,
  halfH: 5,
  marginPercent: 5,
});
assert.equal(snappedCorner.snappedCorner, 'top-left');
assert.equal(snappedCorner.posX, 10);
assert.equal(snappedCorner.posY, 10);

const snappedCenter = snapBrandPosition({
  rawX: 49.2,
  rawY: 50.8,
  halfW: 5,
  halfH: 5,
  marginPercent: 5,
});
assert.equal(snappedCenter.snappedCorner, null);
assert.equal(snappedCenter.snappedCenterX, true);
assert.equal(snappedCenter.snappedCenterY, true);
assert.equal(snappedCenter.posX, 50);
assert.equal(snappedCenter.posY, 50);

// 14. Single-pass FFmpeg branding filter_complex builder
const fcWithAss = buildBrandingFilterComplex({
  logo: {
    ...DEFAULT_LOGO_OVERLAY,
    enabled: true,
    logoPath: '/tmp/logo.png',
    sizePercent: 15,
    opacity: 80,
    posX: 90,
    posY: 12,
    wholeClip: true,
  },
  videoWidth: 1280,
  videoHeight: 720,
  assFilter: "ass=filename='sub.ass':fontsdir='fonts'",
});
assert.equal(
  fcWithAss,
  "[1:v]scale=w=192:h=-1,format=rgba,colorchannelmixer=aa=0.800[logo];[0:v][logo]overlay=x='(W*0.9000-w/2)':y='(H*0.1200-h/2)':eof_action=repeat[vbrand];[vbrand]ass=filename='sub.ass':fontsdir='fonts'[vout]",
);

const fcLogoOnlyTimed = buildBrandingFilterComplex({
  logo: {
    ...DEFAULT_LOGO_OVERLAY,
    enabled: true,
    logoPath: '/tmp/logo.webp',
    sizePercent: 20,
    opacity: 60,
    posX: 15,
    posY: 85,
    wholeClip: false,
    start: 1.5,
    end: 4.0,
  },
  videoWidth: 1080,
  videoHeight: 1920,
});
assert.equal(
  fcLogoOnlyTimed,
  "[1:v]scale=w=216:h=-1,format=rgba,colorchannelmixer=aa=0.600[logo];[0:v][logo]overlay=x='(W*0.1500-w/2)':y='(H*0.8500-h/2)':eof_action=repeat:enable='between(t,1.50,4.00)'[vout]",
);

// 15. Text overlay hit-box bounds match ASS scale, wrapping, and alignment anchors
assert.equal(computeAssEffectiveScale(1920, 1080), 1);
assert.ok(computeAssEffectiveScale(1080, 1920) > 1);
const centerCapBounds = estimateTextOverlayBoundsPercent({
  text: 'Welcome to the 2025 caption test!',
  style: { ...DEFAULT_CAPTION_STYLE, alignment: 'center' },
  videoWidth: 1080,
  videoHeight: 1920,
  lineWidthPercent: 80,
});
assert.equal(centerCapBounds.transform, 'translate(-50%, -50%)');
assert.ok(centerCapBounds.widthPercent > 10 && centerCapBounds.widthPercent <= 98);
assert.ok(centerCapBounds.heightPercent > 3 && centerCapBounds.heightPercent <= 90);
assert.ok(centerCapBounds.lines.length >= 1);

const leftTitleBounds = estimateTextOverlayBoundsPercent({
  text: 'Line one\nLine two',
  style: { ...DEFAULT_TITLE_STYLE, alignment: 'left' },
  videoWidth: 1920,
  videoHeight: 1080,
  isTitle: true,
});
assert.equal(leftTitleBounds.transform, 'translate(0%, -50%)');
assert.equal(leftTitleBounds.lines.length, 2);

const rightTitleBounds = estimateTextOverlayBoundsPercent({
  text: 'Right Title',
  style: { ...DEFAULT_TITLE_STYLE, alignment: 'right' },
  videoWidth: 1920,
  videoHeight: 1080,
  isTitle: true,
});
assert.equal(rightTitleBounds.transform, 'translate(-100%, -50%)');

// 16. captionsEnabled / titlesEnabled toggles suppress events without mutating data
const toggleTitles: TitleOverlay[] = [
  {
    id: 't_toggle',
    text: 'Keep Title',
    wholeClip: true,
    start: 0,
    end: 5,
    style: { ...DEFAULT_TITLE_STYLE },
  },
];
const noCaptionsAss = generateAssScript({
  cues: [makeCue({ text: 'Hidden caption' })],
  titles: toggleTitles,
  style: DEFAULT_CAPTION_STYLE,
  watermark: { ...wmWhole, enabled: true },
  videoWidth: 1920,
  videoHeight: 1080,
  durationSeconds: 10,
  captionsEnabled: false,
  titlesEnabled: true,
});
assert.ok(!noCaptionsAss.includes('Dialogue: 0,'));
assert.ok(!noCaptionsAss.includes('Hidden caption'));
assert.ok(noCaptionsAss.includes('Style: Title_0,'));
assert.ok(noCaptionsAss.includes('KEEP TITLE'));
assert.ok(noCaptionsAss.includes('BrandWatermark'));

const noTitlesAss = generateAssScript({
  cues: [makeCue({ text: 'Visible caption' })],
  titles: toggleTitles,
  style: DEFAULT_CAPTION_STYLE,
  videoWidth: 1920,
  videoHeight: 1080,
  durationSeconds: 10,
  captionsEnabled: true,
  titlesEnabled: false,
});
assert.ok(noTitlesAss.includes('Dialogue: 0,'));
assert.ok(noTitlesAss.includes('Visible caption'));
assert.ok(!noTitlesAss.includes('Style: Title_0,'));
assert.ok(!noTitlesAss.includes('KEEP TITLE'));

const bothOffAss = generateAssScript({
  cues: [makeCue({ text: 'Off caption' })],
  titles: toggleTitles,
  style: DEFAULT_CAPTION_STYLE,
  videoWidth: 1920,
  videoHeight: 1080,
  durationSeconds: 10,
  captionsEnabled: false,
  titlesEnabled: false,
});
assert.equal(assHasDialogueEvents(bothOffAss), false);

console.log('assGenerator.test.ts: all assertions passed');
