import assert from 'node:assert/strict';
import { parseTargetVideoCutsText } from './cutsParser';
import {
  formatSelectionModeBadge,
  getSelectionMode,
  SELECTION_MODE_THRESHOLDS,
} from './selectionMode';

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

// 4. Selection mode thresholds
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

console.log('All cutsParser & selectionMode assertions passed.');
