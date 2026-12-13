import assert from 'node:assert/strict';
import { IndexedSourceFile } from '../engine';
import {
  deduplicateOutputNames,
  detectRangeOverlaps,
  generateEqualSplits,
  generateRemoveSectionRanges,
  generateSplitAtPoints,
  inspectJoinedSpecs,
  MIN_TRAILING_SPLIT_SECONDS,
  validateJoinedClip,
} from './cutGenerators';
import { EditableCut, JoinedClipDraft } from './cutsParser';
import { formatTimecode, parseTimestamp } from './time';

function makeSource(overrides: Partial<IndexedSourceFile> = {}): IndexedSourceFile {
  return {
    id: overrides.id ?? 'src_1',
    name: overrides.name ?? 'clip_a.mp4',
    relativePath: overrides.relativePath ?? 'clips/clip_a.mp4',
    folderName: overrides.folderName ?? 'clips',
    sizeBytes: overrides.sizeBytes ?? 100_000_000,
    lastModified: overrides.lastModified ?? 1700000000000,
    duration: overrides.duration ?? 300,
    width: overrides.width ?? 1920,
    height: overrides.height ?? 1080,
    fps: overrides.fps ?? 30,
    hasAudio: overrides.hasAudio ?? true,
    codec: overrides.codec ?? 'h264',
    pixelFormat: overrides.pixelFormat ?? 'yuv420p',
    rotation: overrides.rotation ?? 0,
    audioCodec: overrides.audioCodec ?? 'aac',
    audioSampleRate: overrides.audioSampleRate ?? 48000,
    audioChannels: overrides.audioChannels ?? 2,
    status: overrides.status ?? 'ready',
  };
}

// 1. 10+ and 100+ hour timestamps (SS, MM:SS, HH:MM:SS, milliseconds)
assert.equal(parseTimestamp('45'), 45);
assert.equal(parseTimestamp('45.250'), 45.25);
assert.equal(parseTimestamp('12:34'), 754);
assert.equal(parseTimestamp('10:05:30'), 10 * 3600 + 5 * 60 + 30);
assert.equal(parseTimestamp('120:00:01.250'), 120 * 3600 + 1.25);
assert.equal(formatTimecode(10 * 3600 + 5 * 60 + 30.25, true), '10:05:30.250');
assert.equal(formatTimecode(120 * 3600 + 5, false), '120:00:05');

// 2. Multi-range Remove Section (normalized, merged overlaps, preserves remaining)
const rmMulti = generateRemoveSectionRanges(120, [
  { start: 20, end: 35 },
  { start: 70, end: 85 },
  { start: 30, end: 40 }, // overlaps first removed range -> merges [20, 40]
]);
assert.equal(rmMulti.error, undefined);
assert.deepEqual(rmMulti.keepRanges, [
  { start: 0, end: 20 },
  { start: 40, end: 70 },
  { start: 85, end: 120 },
]);

const rmEdge = generateRemoveSectionRanges(100, [{ start: 0, end: 25 }]);
assert.deepEqual(rmEdge.keepRanges, [{ start: 25, end: 100 }]);

const rmAll = generateRemoveSectionRanges(60, [{ start: 0, end: 60 }]);
assert.ok(rmAll.error);

// 3. Split at points
const splitPts = generateSplitAtPoints(180, [120, 45, 45]);
assert.equal(splitPts.error, undefined);
assert.deepEqual(splitPts.pieces, [
  { start: 0, end: 45 },
  { start: 45, end: 120 },
  { start: 120, end: 180 },
]);

// 4. Equal splits: merge final chunk strictly < 3s into previous piece
assert.equal(MIN_TRAILING_SPLIT_SECONDS, 3);
const eqMerge = generateEqualSplits(62.5, 30); // 30 + 30 + 2.5 -> merges to 30 + 32.5
assert.equal(eqMerge.mergedTrailing, true);
assert.deepEqual(eqMerge.pieces, [
  { start: 0, end: 30 },
  { start: 30, end: 62.5 },
]);

const eqKeepExact3 = generateEqualSplits(63, 30); // 30 + 30 + 3 -> strictly <3 only, so 3s stays
assert.equal(eqKeepExact3.mergedTrailing, false);
assert.deepEqual(eqKeepExact3.pieces, [
  { start: 0, end: 30 },
  { start: 30, end: 60 },
  { start: 60, end: 63 },
]);

// 5. Mixed-spec checks across ALL 9 stream properties
const baseA = makeSource({ id: 'a' });
const identicalB = makeSource({ id: 'b', name: 'clip_b.mp4', relativePath: 'clips/clip_b.mp4' });
assert.equal(inspectJoinedSpecs([baseA, identicalB]).anyMismatch, false);

const mismatchCases: Array<{ label: string; src: IndexedSourceFile; expectsDimFps: boolean }> = [
  { label: 'dimensions', src: makeSource({ width: 1080, height: 1920 }), expectsDimFps: true },
  { label: 'fps', src: makeSource({ fps: 60 }), expectsDimFps: true },
  { label: 'codec', src: makeSource({ codec: 'hevc' }), expectsDimFps: false },
  { label: 'pixelFormat', src: makeSource({ pixelFormat: 'yuv422p10le' }), expectsDimFps: false },
  { label: 'rotation', src: makeSource({ rotation: 90 }), expectsDimFps: false },
  { label: 'hasAudio', src: makeSource({ hasAudio: false }), expectsDimFps: false },
  { label: 'audioCodec', src: makeSource({ audioCodec: 'opus' }), expectsDimFps: false },
  { label: 'audioSampleRate', src: makeSource({ audioSampleRate: 44100 }), expectsDimFps: false },
  { label: 'audioChannels', src: makeSource({ audioChannels: 1 }), expectsDimFps: false },
];

for (const tc of mismatchCases) {
  const res = inspectJoinedSpecs([baseA, tc.src]);
  assert.equal(res.anyMismatch, true, `Expected mismatch for ${tc.label}`);
  assert.equal(
    res.dimensionOrFpsMismatch,
    tc.expectsDimFps,
    `Expected dimensionOrFpsMismatch=${tc.expectsDimFps} for ${tc.label}`,
  );
  assert.ok(
    res.details.some((d) => d.field === tc.label),
    `Expected detail field=${tc.label}`,
  );
}

// 6. Validate joined clip with full-file part + timestamp part
const map = new Map<string, IndexedSourceFile>([
  ['a', baseA],
  ['b', identicalB],
]);
const jc: JoinedClipDraft = {
  id: 'j1',
  name: 'highlight',
  parts: [
    { id: 'p1', sourceVideoId: 'a', startText: '00:00:04', endText: '00:00:34' },
    { id: 'p2', sourceVideoId: 'b', startText: '00:00:00', endText: '', fullVideo: true },
  ],
  mode: 'auto',
  layout: 'original',
  fitMode: 'auto',
};
const jcVal = validateJoinedClip(jc, map);
assert.equal(jcVal.valid, true);
assert.equal(jcVal.totalDuration, 330);

// 7. Non-blocking overlap detection
const cutsForOverlap: EditableCut[] = [
  {
    id: 'c1',
    name: 'cut1',
    sourceVideoId: 'a',
    segments: [{ id: 's1', startText: '00:00:10', endText: '00:00:30' }],
    mode: 'auto',
    layout: 'original',
    fitMode: 'auto',
  },
  {
    id: 'c2',
    name: 'cut2',
    sourceVideoId: 'a',
    segments: [{ id: 's2', startText: '00:00:25', endText: '00:00:40' }],
    mode: 'auto',
    layout: 'original',
    fitMode: 'auto',
  },
];
const overlaps = detectRangeOverlaps(cutsForOverlap, [], map);
assert.equal(overlaps.totalWarningCount, 2);
assert.ok(overlaps.cutWarnings.get('c1')?.[0].includes('00:00:25 → 00:00:30'));

// 8. Auto-number duplicate names (never overwrite)
const deduped = deduplicateOutputNames(
  ['highlight', 'highlight', 'HIGHLIGHT', 'intro', 'highlight_2'],
  ['intro.mp4'],
);
assert.deepEqual(deduped, ['highlight', 'highlight_2', 'HIGHLIGHT_3', 'intro_2', 'highlight_2_2']);

console.log('All cutGenerators assertions passed.');
