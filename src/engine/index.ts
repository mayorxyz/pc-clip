import { FileIndex } from './fileIndex';
import { MockEngine } from './mock/MockEngine';
import { MockFileIndex } from './mock/MockFileIndex';
import { CutEngine } from './types';

export * from './types';
export * from './fitMode';
export * from './filterGraph';
export * from './fileIndex';

let sharedEngine: CutEngine | null = null;
let sharedFileIndex: FileIndex | null = null;

export function getCutEngine(): CutEngine {
  if (!sharedEngine) {
    sharedEngine = new MockEngine();
  }
  return sharedEngine;
}

export function createCutEngineInstance(): CutEngine {
  return new MockEngine();
}

export function getFileIndex(): FileIndex {
  if (!sharedFileIndex) {
    sharedFileIndex = new MockFileIndex();
  }
  return sharedFileIndex;
}
