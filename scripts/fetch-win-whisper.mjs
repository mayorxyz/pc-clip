import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// Pinned build tag from ggml-org/whisper.cpp that ships prebuilt Windows x64 binaries.
// Version tags like v1.9.x have empty asset lists; b* tags carry whisper-bin-x64.zip.
const WHISPER_RELEASE_TAG = process.env.WHISPER_RELEASE_TAG || 'b5907';
const WHISPER_ZIP_URL =
  process.env.WHISPER_WIN_ZIP_URL ||
  `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_RELEASE_TAG}/whisper-bin-x64.zip`;

const MODEL_FILENAME = 'ggml-large-v3-turbo-q5_0.bin';
const MODEL_URL =
  process.env.WHISPER_MODEL_URL ||
  `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_FILENAME}`;

// ggml-large-v3-turbo-q5_0.bin is ~574 MB; require >= 500 MB so truncated downloads fail fast.
const MIN_MODEL_BYTES = 500 * 1024 * 1024;
const MIN_WHISPER_CLI_BYTES = 100 * 1024;

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const WHISPER_DIR = path.join(ROOT_DIR, 'resources', 'bin', 'whisper');
const MODELS_DIR = path.join(ROOT_DIR, 'resources', 'bin', 'models');
const DEST_WHISPER_CLI = path.join(WHISPER_DIR, 'whisper-cli.exe');
const DEST_MODEL = path.join(MODELS_DIR, MODEL_FILENAME);

const force = process.argv.includes('--force');

function isValidFile(filePath, minBytes) {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).size >= minBytes;
  } catch {
    return false;
  }
}

function hasRequiredDlls(dir) {
  try {
    if (!fs.existsSync(dir)) return false;
    const entries = fs.readdirSync(dir);
    return entries.some((name) => name.toLowerCase() === 'whisper.dll') &&
      entries.some((name) => name.toLowerCase() === 'ggml.dll') &&
      entries.some((name) => name.toLowerCase().endsWith('.dll'));
  } catch {
    return false;
  }
}

function collectFilesRecursive(dir, predicate, results = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && predicate(entry.name)) {
      results.push(full);
    } else if (entry.isDirectory()) {
      collectFilesRecursive(full, predicate, results);
    }
  }
  return results;
}

function extractZip(zipPath, destDir) {
  if (process.platform === 'win32') {
    try {
      execFileSync('tar.exe', ['-xf', zipPath, '-C', destDir], { stdio: 'inherit' });
      return;
    } catch {
      const escZip = zipPath.replace(/'/g, "''");
      const escDest = destDir.replace(/'/g, "''");
      execFileSync(
        'pwsh',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${escZip}', '${escDest}')`,
        ],
        { stdio: 'inherit' },
      );
      return;
    }
  }

  try {
    execFileSync('unzip', ['-q', '-o', zipPath, '-d', destDir], { stdio: 'inherit' });
  } catch {
    execFileSync('python3', ['-m', 'zipfile', '-e', zipPath, destDir], { stdio: 'inherit' });
  }
}

async function downloadToFile(url, destPath, label) {
  console.log(`Downloading ${label} from:\n  ${url}`);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) {
    throw new Error(`${label} download failed with HTTP ${response.status} ${response.statusText}`);
  }
  const expectedLength = Number(response.headers.get('content-length') || '0');
  const tmpPath = `${destPath}.part`;
  const out = fs.createWriteStream(tmpPath);
  await pipeline(Readable.fromWeb(response.body), out);

  const actualSize = fs.statSync(tmpPath).size;
  if (expectedLength > 0 && actualSize !== expectedLength) {
    fs.rmSync(tmpPath, { force: true });
    throw new Error(
      `${label} size mismatch: expected ${expectedLength} bytes, got ${actualSize} bytes.`,
    );
  }
  fs.renameSync(tmpPath, destPath);
  console.log(`Downloaded ${label} (${(actualSize / (1024 * 1024)).toFixed(1)} MB).`);
}

async function ensureWhisperBinaries(workDir) {
  if (!force && isValidFile(DEST_WHISPER_CLI, MIN_WHISPER_CLI_BYTES) && hasRequiredDlls(WHISPER_DIR)) {
    console.log('Windows whisper.cpp binaries and DLLs already present in resources/bin/whisper.');
    return;
  }

  fs.mkdirSync(WHISPER_DIR, { recursive: true });
  const zipPath = path.join(workDir, 'whisper-bin-x64.zip');
  const extractDir = path.join(workDir, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });

  await downloadToFile(WHISPER_ZIP_URL, zipPath, `whisper.cpp (${WHISPER_RELEASE_TAG} win-x64)`);

  console.log('Extracting whisper.cpp archive...');
  extractZip(zipPath, extractDir);

  const cliMatches = collectFilesRecursive(
    extractDir,
    (name) => name.toLowerCase() === 'whisper-cli.exe',
  );
  if (cliMatches.length === 0) {
    throw new Error('Missing whisper-cli.exe inside whisper.cpp archive.');
  }

  const cliSrc = cliMatches[0];
  const dllMatches = collectFilesRecursive(
    extractDir,
    (name) => name.toLowerCase().endsWith('.dll'),
  );
  if (dllMatches.length === 0) {
    throw new Error('No runtime DLL files found inside whisper.cpp archive.');
  }

  // Clean existing files in WHISPER_DIR when refreshing so stale DLLs cannot linger.
  for (const existing of fs.readdirSync(WHISPER_DIR)) {
    fs.rmSync(path.join(WHISPER_DIR, existing), { recursive: true, force: true });
  }

  fs.copyFileSync(cliSrc, DEST_WHISPER_CLI);
  for (const dllPath of dllMatches) {
    const destDll = path.join(WHISPER_DIR, path.basename(dllPath));
    fs.copyFileSync(dllPath, destDll);
  }

  if (!isValidFile(DEST_WHISPER_CLI, MIN_WHISPER_CLI_BYTES) || !hasRequiredDlls(WHISPER_DIR)) {
    throw new Error('Copied whisper.cpp files failed verification in resources/bin/whisper.');
  }

  console.log(`Copied whisper-cli.exe and ${dllMatches.length} DLLs to ${WHISPER_DIR}`);
}

async function ensureWhisperModel() {
  if (!force && isValidFile(DEST_MODEL, MIN_MODEL_BYTES)) {
    console.log(`${MODEL_FILENAME} already present in resources/bin/models.`);
    return;
  }

  fs.mkdirSync(MODELS_DIR, { recursive: true });
  await downloadToFile(MODEL_URL, DEST_MODEL, MODEL_FILENAME);

  if (!isValidFile(DEST_MODEL, MIN_MODEL_BYTES)) {
    fs.rmSync(DEST_MODEL, { force: true });
    throw new Error(`${MODEL_FILENAME} is smaller than expected (${MIN_MODEL_BYTES} bytes minimum).`);
  }

  console.log(`Saved model to ${DEST_MODEL}`);
}

async function main() {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-whisper-'));
  try {
    await ensureWhisperBinaries(workDir);
    await ensureWhisperModel();
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
