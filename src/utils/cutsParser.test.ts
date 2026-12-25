import assert from 'node:assert/strict';
import { IndexedSourceFile } from '../engine';
import { autoParseCutsInput, parseTargetVideoCutsText } from './cutsParser';
import {
  formatSelectionModeBadge,
  getSelectionMode,
  SELECTION_MODE_THRESHOLDS,
} from './selectionMode';
import { matchInputToSources } from './sourceMatcher';

// 1. Single JSON object with smart quotes and "label"
const singleObj = parseTargetVideoCutsText(
  '{“label”: “cold_open”, “start”: “00:00:04”, “end”: “00:00:34”}',
);
assert.equal(singleObj.validCount, 1);
assert.equal(singleObj.errorCount, 0);
assert.equal(singleObj.items[0].name, 'cold_open');
assert.equal(singleObj.items[0].startSeconds, 4);
assert.equal(singleObj.items[0].endSeconds, 34);

// 2. Multiple sequential objects without outer brackets, with trailing comma
const seqObjs = parseTargetVideoCutsText(`
  {"name": "hook", "start": "0:02.5", "end": "0:10.5",}
  {"output": "cta", "segments": [{"start": 60, "end": 75.5}]}
`);
assert.equal(seqObjs.validCount, 2);
assert.equal(seqObjs.items[0].name, 'hook');
assert.equal(seqObjs.items[0].startSeconds, 2.5);
assert.equal(seqObjs.items[1].name, 'cta');
assert.equal(seqObjs.items[1].endSeconds, 75.5);

// 3. Plain lines + error reporting per item without discarding valid ones
const mixedLines = parseTargetVideoCutsText(
  `00:01:10 - 00:01:55 highlight\n00:02:00 - 00:01:50 broken\n00:03:00 - 00:03:20 outro\n10 - 20 valid_sec`,
  190,
);
assert.equal(mixedLines.validCount, 2);
assert.equal(mixedLines.errorCount, 2); // second has end<=start, third is past 190s (180..200)
assert.ok(mixedLines.items[1].error?.includes('after start'));
assert.ok(mixedLines.items[2].error?.includes('exceeds duration'));

// 4. Merged join JSON ({label, merge: true, parts}) & backwards-compatible {label, start, end}
const mergeAndSingle = autoParseCutsInput(`
[
  {
    "label": "highlight",
    "merge": true,
    "parts": [
      {"source": "a.mp4", "start": "00:00:04", "end": "00:00:34"},
      {"source": "b.mp4", "start": "00:02:10", "end": "00:02:40"}
    ]
  },
  {
    "label": "solo_clip",
    "input": "a.mp4",
    "start": "00:01:00",
    "end": "00:01:15"
  }
]
`);
assert.equal(mergeAndSingle.kind, 'json');
if (mergeAndSingle.kind === 'json') {
  assert.equal(mergeAndSingle.cuts.length, 1);
  assert.equal(mergeAndSingle.cuts[0].name, 'solo_clip');
  assert.equal(mergeAndSingle.joinedClips?.length, 1);
  assert.equal(mergeAndSingle.joinedClips?.[0].name, 'highlight');
  assert.equal(mergeAndSingle.joinedClips?.[0].parts.length, 2);
  assert.equal(mergeAndSingle.joinedClips?.[0].parts[0].sourceHint, 'a.mp4');
  assert.equal(mergeAndSingle.joinedClips?.[0].parts[1].startText, '00:02:10.000');
}

// 5. Whole-file part inside merge JSON (no start/end)
const wholeFileJoin = autoParseCutsInput(`{
  "label": "full_concat",
  "merge": true,
  "parts": [
    {"source": "intro.mp4"},
    {"source": "main.mp4", "start": "00:00:10", "end": "00:01:00"}
  ]
}`);
assert.equal(wholeFileJoin.kind, 'json');
if (wholeFileJoin.kind === 'json') {
  assert.equal(wholeFileJoin.joinedClips?.[0].parts[0].fullVideo, true);
  assert.equal(wholeFileJoin.joinedClips?.[0].parts[1].fullVideo, false);
}

// 6. 10+ hour SRT cues
const longSrt = autoParseCutsInput(`1
12:04:05,250 --> 12:04:12,500
Twelve hour livestream moment`);
assert.equal(longSrt.kind, 'srt');
if (longSrt.kind === 'srt') {
  assert.equal(longSrt.cues.length, 1);
  assert.equal(longSrt.cues[0].start, 12 * 3600 + 4 * 60 + 5.25);
}

// 7. Duplicate filename ambiguity detection
const dupSources: IndexedSourceFile[] = [
  { id: '1', name: 'a.mp4', relativePath: 'cam1/a.mp4', folderName: 'cam1', sizeBytes: 100, lastModified: 1700000000000, status: 'ready' },
  { id: '2', name: 'a.mp4', relativePath: 'cam2/a.mp4', folderName: 'cam2', sizeBytes: 100, lastModified: 1700000000000, status: 'ready' },
];
const dupMatch = matchInputToSources('a.mp4', dupSources);
assert.equal(dupMatch.status, 'ambiguous');
assert.equal(dupMatch.candidates.length, 2);

const pathMatch = matchInputToSources('cam2/a.mp4', dupSources);
assert.equal(pathMatch.status, 'matched');
assert.equal(pathMatch.matchedSource?.id, '2');

// 8. Selection mode thresholds
assert.equal(SELECTION_MODE_THRESHOLDS.single, 1);
assert.equal(SELECTION_MODE_THRESHOLDS.multipleMin, 2);
assert.equal(SELECTION_MODE_THRESHOLDS.bulkMin, 11);

assert.equal(getSelectionMode(1), 'single');
assert.equal(getSelectionMode(4), 'multiple');
assert.equal(getSelectionMode(10), 'multiple');
assert.equal(getSelectionMode(11), 'bulk');
assert.equal(getSelectionMode(86), 'bulk');
assert.equal(getSelectionMode(8, 5), 'bulk');

assert.equal(formatSelectionModeBadge(1), 'Single video');
assert.equal(formatSelectionModeBadge(4), 'Multiple videos (4)');
assert.equal(formatSelectionModeBadge(86), 'Bulk (86 videos)');

// 9. Optional JSON "title" is preserved, and "label" is NEVER used as a title
const titleSingle = parseTargetVideoCutsText(
  '[{"label": "clip_01", "title": "Opening Hook", "start": "00:00:01", "end": "00:00:10"}, {"label": "clip_02", "start": "00:00:12", "end": "00:00:20"}]',
);
assert.equal(titleSingle.validCount, 2);
assert.equal(titleSingle.items[0].metadata?.title, 'Opening Hook');
assert.equal(titleSingle.items[1].metadata?.title, undefined);

const titleAuto = autoParseCutsInput(`[
  {"label": "solo_with_title", "title": "  Big Reveal  ", "input": "a.mp4", "start": "00:00:02", "end": "00:00:08"},
  {"label": "solo_label_only", "input": "a.mp4", "start": "00:00:10", "end": "00:00:15"},
  {"label": "merged_with_title", "title": "Full Recap", "merge": true, "parts": [{"source": "a.mp4", "start": "00:00:01", "end": "00:00:05"}]},
  {"label": "merged_label_only", "merge": true, "parts": [{"source": "b.mp4", "start": "00:00:02", "end": "00:00:06"}]}
]`);
assert.equal(titleAuto.kind, 'json');
if (titleAuto.kind === 'json') {
  assert.equal(titleAuto.cuts[0].metadata?.title, 'Big Reveal');
  assert.equal(titleAuto.cuts[1].metadata?.title, undefined);
  assert.equal(titleAuto.joinedClips?.[0].metadata?.title, 'Full Recap');
  assert.equal(titleAuto.joinedClips?.[1].metadata?.title, undefined);
}

console.log('All cutsParser & selectionMode assertions passed.');
