import { ElectronEngine } from './electron/ElectronEngine';
import { ElectronFileIndex } from './electron/ElectronFileIndex';
import { CutEngine } from './types';

export * from './types';
export * from './fitMode';
export * from './filterGraph';
export * from './fileIndex';
export { ElectronEngine, ElectronFileIndex };

let sharedEngine: ElectronEngine | null = null;
let sharedFileIndex: ElectronFileIndex | null = null;

export function getCutEngine(): ElectronEngine {
  if (!sharedEngine) {
    sharedEngine = new ElectronEngine();
  }
  return sharedEngine;
}

export function createCutEngineInstance(): CutEngine {
  const inst = new ElectronEngine();
  if (sharedEngine) {
    // Inherit default output directory configured at startup
    const out = (sharedEngine as unknown as { defaultOutputDir?: string }).defaultOutputDir;
    if (out) inst.setDefaultOutputDir(out);
  }
  return inst;
}

export function getFileIndex(): ElectronFileIndex {
  if (!sharedFileIndex) {
    sharedFileIndex = new ElectronFileIndex();
  }
  return sharedFileIndex;
}
