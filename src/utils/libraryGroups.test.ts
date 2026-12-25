import assert from 'node:assert/strict';
import type { SavedClipRecord } from './storage';
import {
  buildLibraryGroups,
  dedupeScannedFiles,
  getClipGroupId,
  getClipVersionKind,
  getNextCaptionVersionNumber,
  getNextNumberedCaptionBaseName,
  shouldDeleteCaptionProject,
  shouldDeleteCleanCopy,
} from './libraryGroups';

function makeClip(overrides: Partial<SavedClipRecord> & { id: string; fileName: string }): SavedClipRecord {
  return {
    name: overrides.fileName.replace(/\.[^.]+$/, ''),
    sourceName: 'src.mp4',
    durationSeconds: 15,
    layout: '9:16',
    mode: 'exact',
    sizeBytes: 1_000_000,
    width: 1080,
    height: 1920,
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

// 1. Grouping is strictly by stored clip ID (groupId), NEVER by filename
const cleanA = makeClip({
  id: 'clip_a',
  groupId: 'clip_a',
  versionKind: 'clean',
  fileName: 'highlight.mp4',
  filePath: '/out/highlight.mp4',
  cleanCopyPath: '/app/clean-copies/clip_a.mp4',
  createdAt: 100,
});
const capA1 = makeClip({
  id: 'clip_a_cap1',
  groupId: 'clip_a',
  versionKind: 'captioned',
  versionNumber: 1,
  captionStatus: 'captioned',
  captionProjectId: 'clip_a',
  fileName: 'totally_different_name.mp4',
  filePath: '/out/totally_different_name.mp4',
  cleanCopyPath: '/app/clean-copies/clip_a.mp4',
  createdAt: 200,
});
const capA2 = makeClip({
  id: 'clip_a_cap2',
  groupId: 'clip_a',
  versionKind: 'captioned',
  versionNumber: 2,
  captionStatus: 'captioned',
  captionProjectId: 'clip_a',
  fileName: 'highlight_captioned_2.mp4',
  filePath: '/out/highlight_captioned_2.mp4',
  cleanCopyPath: '/app/clean-copies/clip_a.mp4',
  createdAt: 300,
});
// Same filename pattern as clip_a, but NO shared groupId -> MUST remain separate!
const unrelatedSameName = makeClip({
  id: 'clip_b',
  versionKind: 'captioned',
  captionStatus: 'captioned',
  fileName: 'highlight_captioned.mp4',
  filePath: '/out/highlight_captioned.mp4',
  createdAt: 400,
});

assert.equal(getClipGroupId(cleanA), 'clip_a');
assert.equal(getClipGroupId(capA1), 'clip_a');
assert.equal(getClipGroupId(unrelatedSameName), 'clip_b');
assert.equal(getClipVersionKind(cleanA), 'clean');
assert.equal(getClipVersionKind(capA1), 'captioned');
assert.equal(getClipVersionKind(unrelatedSameName), 'captioned');

const allClips = [cleanA, capA1, capA2, unrelatedSameName];

// 2. Version filtering: All / Clean / Captioned filters versions, NOT groups
const allGroups = buildLibraryGroups(allClips, allClips, 'all');
assert.equal(allGroups.length, 2);
assert.equal(allGroups[0].groupId, 'clip_a');
assert.equal(allGroups[0].versions.length, 3);
assert.deepEqual(
  allGroups[0].versions.map((v) => v.id),
  ['clip_a', 'clip_a_cap1', 'clip_a_cap2'],
);
assert.equal(allGroups[1].groupId, 'clip_b');

const cleanGroups = buildLibraryGroups(allClips, allClips, 'clean');
assert.equal(cleanGroups.length, 1);
assert.equal(cleanGroups[0].groupId, 'clip_a');
assert.deepEqual(
  cleanGroups[0].versions.map((v) => v.id),
  ['clip_a'],
);

const captionedGroups = buildLibraryGroups(allClips, allClips, 'captioned');
assert.equal(captionedGroups.length, 2);
assert.deepEqual(
  captionedGroups[0].versions.map((v) => v.id),
  ['clip_a_cap1', 'clip_a_cap2'],
);
assert.deepEqual(
  captionedGroups[1].versions.map((v) => v.id),
  ['clip_b'],
);

// 3. Numbered "Save as new" naming & version numbers
assert.equal(getNextCaptionVersionNumber(allClips, 'clip_a'), 3);
assert.equal(getNextCaptionVersionNumber(allClips, 'clip_new'), 1);
assert.equal(
  getNextNumberedCaptionBaseName('highlight_captioned.mp4', ['highlight_captioned.mp4'], {
    forceNumbered: true,
  }),
  'highlight_captioned_2',
);
assert.equal(
  getNextNumberedCaptionBaseName(
    'highlight_captioned_2.mp4',
    ['highlight_captioned.mp4', 'highlight_captioned_2.mp4'],
    { forceNumbered: true },
  ),
  'highlight_captioned_3',
);

// 4. Clean copy deletion guard keeps clean copy if any remaining captioned version needs it
// Deleting visible clean clipA leaves capA1 and capA2 referencing cleanCopyPath
assert.equal(
  shouldDeleteCleanCopy([capA1, capA2, unrelatedSameName], '/app/clean-copies/clip_a.mp4'),
  false,
);
// Deleting one captioned clip (capA1) still leaves capA2 referencing cleanCopyPath
assert.equal(
  shouldDeleteCleanCopy([cleanA, capA2, unrelatedSameName], '/app/clean-copies/clip_a.mp4'),
  false,
);
// Only deleting ALL referencing clips allows deleting the clean copy
assert.equal(
  shouldDeleteCleanCopy([unrelatedSameName], '/app/clean-copies/clip_a.mp4'),
  true,
);
assert.equal(shouldDeleteCaptionProject([capA2], 'clip_a'), false);
assert.equal(shouldDeleteCaptionProject([unrelatedSameName], 'clip_a'), true);

// 5. Rescan deduplication handles casing, Windows slashes, duplicate entries, and hidden clean copies
const scanned = [
  { filePath: 'C:\\Out\\HIGHLIGHT.MP4', fileName: 'HIGHLIGHT.mp4' },
  { filePath: '/app/clean-copies/clip_a.mp4', fileName: 'clip_a.mp4' },
  { filePath: '/app/clean-copies/hidden_other.mp4', fileName: 'hidden_other.mp4' },
  { filePath: '/out/brand_new.mp4', fileName: 'brand_new.mp4' },
  { filePath: '/out/BRAND_NEW.mp4', fileName: 'brand_new.mp4' },
];
const existingForDedupe = [
  makeClip({
    id: 'win_1',
    fileName: 'highlight.mp4',
    filePath: 'c:/out/highlight.mp4',
    cleanCopyPath: '/app/clean-copies/clip_a.mp4',
  }),
];
const deduped = dedupeScannedFiles(scanned, existingForDedupe, ['/app/clean-copies']);
assert.equal(deduped.length, 1);
assert.equal(deduped[0].fileName, 'brand_new.mp4');

console.log('libraryGroups.test.ts: all assertions passed');
