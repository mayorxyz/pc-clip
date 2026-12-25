import assert from 'node:assert/strict';
import {
  applyPositionsToAll,
  applyStyleToAll,
  countCustomTargets,
  createBulkClip,
  diffBrandingChanges,
  getAdjacentClipId,
  getNextReviewClipId,
  normalizeLoadedBulkBatch,
} from './bulk';
import { DEFAULT_BRANDING } from './branding';
import { DEFAULT_CAPTION_STYLE, DEFAULT_TITLE_STYLE } from './presets';
import type { BulkCaptionClip } from './types';

function makeClip(id: string, name: string): BulkCaptionClip {
  return {
    ...createBulkClip({
      filePath: `/videos/${name}`,
      fileName: name,
      width: 1080,
      height: 1920,
      durationSeconds: 10,
      style: { ...DEFAULT_CAPTION_STYLE, posX: 50, posY: 82, fontSize: 54 },
      branding: {
        logo: { ...DEFAULT_BRANDING.logo, enabled: true, logoPath: '/logos/a.png', posX: 88, posY: 10, sizePercent: 14 },
        watermark: { ...DEFAULT_BRANDING.watermark, enabled: true, text: `WM ${id}`, posX: 84, posY: 92, sizePercent: 3.5 },
      },
    }),
    id,
    status: 'ready',
    cues: [{ id: `cue_${id}`, start: 0, end: 2, text: `Transcript for ${id}` }],
    titles: [
      {
        id: `title_${id}_1`,
        text: `Title for ${id}`,
        wholeClip: true,
        start: 0,
        end: 10,
        style: { ...DEFAULT_TITLE_STYLE, posX: 50, posY: 18, textColor: '#FFFFFF' },
      },
    ],
  };
}

// 1. Apply positions to all copies ONLY positions (never transcript, title text, watermark text, or styling)
const src = makeClip('c1', 'one.mp4');
src.style = { ...src.style, posX: 42, posY: 74, fontSize: 80, textColor: '#FF0000' };
src.titles[0].style = { ...src.titles[0].style, posX: 30, posY: 22, textColor: '#00FF00' };
src.branding.logo.posX = 15;
src.branding.logo.posY = 12;
src.branding.logo.sizePercent = 28;
src.branding.watermark.posX = 20;
src.branding.watermark.posY = 88;
src.branding.watermark.color = '#123456';

const normal = makeClip('c2', 'two.mp4');
const custom = makeClip('c3', 'three.mp4');
custom.customPositions = true;
custom.style.posX = 77;
custom.style.posY = 66;

assert.equal(countCustomTargets([src, normal, custom], 'c1', 'positions'), 1);

const posSkip = applyPositionsToAll([src, normal, custom], 'c1', false);
assert.equal(posSkip.updatedCount, 1);
assert.equal(posSkip.skippedCount, 1);
// Normal clip got ONLY positions
assert.equal(posSkip.nextClips[1].style.posX, 42);
assert.equal(posSkip.nextClips[1].style.posY, 74);
assert.equal(posSkip.nextClips[1].style.fontSize, 54); // style unchanged!
assert.equal(posSkip.nextClips[1].style.textColor, DEFAULT_CAPTION_STYLE.textColor);
assert.equal(posSkip.nextClips[1].cues[0].text, 'Transcript for c2'); // transcript unchanged!
assert.equal(posSkip.nextClips[1].titles[0].text, 'Title for c2'); // title text unchanged!
assert.equal(posSkip.nextClips[1].titles[0].style.posX, 30);
assert.equal(posSkip.nextClips[1].titles[0].style.posY, 22);
assert.equal(posSkip.nextClips[1].titles[0].style.textColor, '#FFFFFF'); // title style unchanged!
assert.equal(posSkip.nextClips[1].branding.logo.posX, 15);
assert.equal(posSkip.nextClips[1].branding.logo.sizePercent, 14); // logo style unchanged!
assert.equal(posSkip.nextClips[1].branding.watermark.posX, 20);
assert.equal(posSkip.nextClips[1].branding.watermark.text, 'WM c2'); // watermark text unchanged!
// Custom clip was skipped
assert.equal(posSkip.nextClips[2].style.posX, 77);
assert.equal(posSkip.nextClips[2].customPositions, true);
// One-time copy: snapshot is isolated from mutation
posSkip.nextClips[1].style.posX = 11;
assert.equal(posSkip.snapshot[1].style.posX, 50);

// Overwrite custom clips clears customPositions flag
const posOverwrite = applyPositionsToAll([src, normal, custom], 'c1', true);
assert.equal(posOverwrite.updatedCount, 2);
assert.equal(posOverwrite.skippedCount, 0);
assert.equal(posOverwrite.nextClips[2].style.posX, 42);
assert.equal(posOverwrite.nextClips[2].customPositions, false);

// 2. Apply style to all copies ONLY styling (never positions, transcripts, title text, or watermark text)
const styleCustom = makeClip('c4', 'four.mp4');
styleCustom.customStyle = true;
styleCustom.style.fontSize = 36;

assert.equal(countCustomTargets([src, normal, styleCustom], 'c1', 'style'), 1);

const styleSkip = applyStyleToAll([src, normal, styleCustom], 'c1', false);
assert.equal(styleSkip.updatedCount, 1);
assert.equal(styleSkip.skippedCount, 1);
assert.equal(styleSkip.nextClips[1].style.fontSize, 80);
assert.equal(styleSkip.nextClips[1].style.textColor, '#FF0000');
assert.equal(styleSkip.nextClips[1].style.posX, 50); // position preserved!
assert.equal(styleSkip.nextClips[1].style.posY, 82);
assert.equal(styleSkip.nextClips[1].cues[0].text, 'Transcript for c2');
assert.equal(styleSkip.nextClips[1].titles[0].text, 'Title for c2');
assert.equal(styleSkip.nextClips[1].titles[0].style.textColor, '#00FF00');
assert.equal(styleSkip.nextClips[1].titles[0].style.posX, 50); // title pos preserved!
assert.equal(styleSkip.nextClips[1].branding.logo.sizePercent, 28);
assert.equal(styleSkip.nextClips[1].branding.logo.posX, 88); // logo pos preserved!
assert.equal(styleSkip.nextClips[1].branding.watermark.color, '#123456');
assert.equal(styleSkip.nextClips[1].branding.watermark.text, 'WM c2'); // watermark text preserved!
assert.equal(styleSkip.nextClips[1].branding.watermark.posX, 84); // watermark pos preserved!
// Skipped custom clip kept its own style
assert.equal(styleSkip.nextClips[2].style.fontSize, 36);
assert.equal(styleSkip.nextClips[2].customStyle, true);

const styleOverwrite = applyStyleToAll([src, normal, styleCustom], 'c1', true);
assert.equal(styleOverwrite.updatedCount, 2);
assert.equal(styleOverwrite.nextClips[2].style.fontSize, 80);
assert.equal(styleOverwrite.nextClips[2].customStyle, false);

// 3. diffBrandingChanges ignores watermark text edits
const b0 = DEFAULT_BRANDING;
assert.deepEqual(
  diffBrandingChanges(b0, { ...b0, watermark: { ...b0.watermark, text: 'Updated text' } }),
  { positionsChanged: false, styleChanged: false },
);
assert.deepEqual(
  diffBrandingChanges(b0, { ...b0, logo: { ...b0.logo, posX: 12 } }),
  { positionsChanged: true, styleChanged: false },
);
assert.deepEqual(
  diffBrandingChanges(b0, { ...b0, watermark: { ...b0.watermark, opacity: 40 } }),
  { positionsChanged: false, styleChanged: true },
);

// 4. Restart recovery resets interrupted 'transcribing' clips back to 'waiting'
const loaded = normalizeLoadedBulkBatch({
  version: 1,
  selectedClipId: 'c2',
  language: 'en',
  clips: [
    { ...makeClip('c1', 'a.mp4'), status: 'transcribing', progress: 45 },
    { ...makeClip('c2', 'b.mp4'), status: 'approved', progress: 100 },
  ],
});
assert.equal(loaded.clips[0].status, 'waiting');
assert.equal(loaded.clips[0].progress, 0);
assert.equal(loaded.clips[1].status, 'approved');
assert.equal(loaded.language, 'en');

// 5. Navigation helpers
const navClips: BulkCaptionClip[] = [
  { ...makeClip('a', 'a.mp4'), status: 'approved' },
  { ...makeClip('b', 'b.mp4'), status: 'waiting' },
  { ...makeClip('c', 'c.mp4'), status: 'ready' },
];
assert.equal(getAdjacentClipId(navClips, 'a', 1), 'b');
assert.equal(getAdjacentClipId(navClips, 'a', -1), null);
assert.equal(getNextReviewClipId(navClips, 'a'), 'c');

console.log('bulk.test.ts: all assertions passed');
