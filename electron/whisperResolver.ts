import fs from 'node:fs';
import path from 'node:path';

export const WHISPER_MODEL_FILENAME = 'ggml-large-v3-turbo-q5_0.bin';

export interface ResolvedWhisperAssets {
  cliPath: string | null;
  modelPath: string | null;
  cliDir: string | null;
  missingReason?: string;
}

function fixAsarUnpacked(p: string): string {
  if (p.includes('app.asar') && !p.includes('app.asar.unpacked')) {
    const unpacked = p.replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return p;
}

function existingFile(candidates: Array<string | null | undefined>): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const fixed = fixAsarUnpacked(candidate);
    try {
      if (fs.existsSync(fixed) && fs.statSync(fixed).isFile()) {
        return fixed;
      }
    } catch {
      // Ignore inaccessible candidate
    }
  }
  return null;
}

export function resolveWhisperAssets(): ResolvedWhisperAssets {
  const exeSuffix = process.platform === 'win32' ? '.exe' : '';
  const resourcesRoot = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const cwdBin = path.resolve(process.cwd(), 'resources', 'bin');
  const resBin = resourcesRoot ? path.join(resourcesRoot, 'bin') : null;

  const envCli = process.env.CLIPPER_WHISPER_PATH?.trim();
  const cliPath = envCli
    ? existingFile([envCli])
    : existingFile([
        resBin ? path.join(resBin, 'whisper', `whisper-cli${exeSuffix}`) : null,
        path.join(cwdBin, 'whisper', `whisper-cli${exeSuffix}`),
      ]);

  const envModel = process.env.CLIPPER_WHISPER_MODEL_PATH?.trim();
  const modelPath = envModel
    ? existingFile([envModel])
    : existingFile([
        resBin ? path.join(resBin, 'models', WHISPER_MODEL_FILENAME) : null,
        path.join(cwdBin, 'models', WHISPER_MODEL_FILENAME),
      ]);

  if (!cliPath && !modelPath) {
    return {
      cliPath: null,
      modelPath: null,
      cliDir: null,
      missingReason: `Bundled caption engine (whisper-cli${exeSuffix}) and model (${WHISPER_MODEL_FILENAME}) are missing from resources/bin.`,
    };
  }
  if (!cliPath) {
    return {
      cliPath: null,
      modelPath,
      cliDir: null,
      missingReason: `Bundled caption engine (whisper-cli${exeSuffix}) is missing from resources/bin/whisper.`,
    };
  }
  if (!modelPath) {
    return {
      cliPath,
      modelPath: null,
      cliDir: path.dirname(cliPath),
      missingReason: `Bundled Whisper model (${WHISPER_MODEL_FILENAME}) is missing from resources/bin/models.`,
    };
  }

  return {
    cliPath,
    modelPath,
    cliDir: path.dirname(cliPath),
  };
}
