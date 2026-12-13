import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const FFMPEG_ZIP_URL =
  process.env.FFMPEG_WIN_ZIP_URL ||
  'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');
const BIN_DIR = path.join(ROOT_DIR, 'resources', 'bin');
const DEST_FFMPEG = path.join(BIN_DIR, 'ffmpeg.exe');
const DEST_FFPROBE = path.join(BIN_DIR, 'ffprobe.exe');
const DEST_LICENSE = path.join(BIN_DIR, 'LICENSE.FFmpeg.txt');

const force = process.argv.includes('--force');

function isValidBinary(filePath, minBytes = 1024 * 1024) {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).size >= minBytes;
  } catch {
    return false;
  }
}

function findFileRecursive(dir, targetName) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetName.toLowerCase()) {
      return full;
    }
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, targetName);
      if (found) return found;
    }
  }
  return null;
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

async function main() {
  if (
    !force &&
    isValidBinary(DEST_FFMPEG) &&
    isValidBinary(DEST_FFPROBE) &&
    fs.existsSync(DEST_LICENSE)
  ) {
    console.log('Windows FFmpeg binaries and LICENSE.FFmpeg.txt already present in resources/bin.');
    return;
  }

  fs.mkdirSync(BIN_DIR, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-ffmpeg-'));
  const zipPath = path.join(workDir, 'ffmpeg-win64-gpl.zip');
  const extractDir = path.join(workDir, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });

  try {
    console.log(`Downloading Windows GPL FFmpeg from:\n  ${FFMPEG_ZIP_URL}`);
    const response = await fetch(FFMPEG_ZIP_URL, { redirect: 'follow' });
    if (!response.ok || !response.body) {
      throw new Error(`Download failed with HTTP ${response.status} ${response.statusText}`);
    }

    const out = fs.createWriteStream(zipPath);
    await pipeline(Readable.fromWeb(response.body), out);

    console.log('Extracting archive...');
    extractZip(zipPath, extractDir);

    const ffmpegSrc = findFileRecursive(extractDir, 'ffmpeg.exe');
    const ffprobeSrc = findFileRecursive(extractDir, 'ffprobe.exe');
    const licenseSrc =
      findFileRecursive(extractDir, 'LICENSE.txt') ||
      findFileRecursive(extractDir, 'COPYING.GPLv3') ||
      findFileRecursive(extractDir, 'LICENSE');

    if (!ffmpegSrc || !ffprobeSrc || !licenseSrc) {
      throw new Error(
        `Missing required files inside FFmpeg archive (ffmpeg=${Boolean(ffmpegSrc)}, ffprobe=${Boolean(ffprobeSrc)}, license=${Boolean(licenseSrc)}).`,
      );
    }

    fs.copyFileSync(ffmpegSrc, DEST_FFMPEG);
    fs.copyFileSync(ffprobeSrc, DEST_FFPROBE);
    fs.copyFileSync(licenseSrc, DEST_LICENSE);

    console.log(`Copied:\n  ${DEST_FFMPEG}\n  ${DEST_FFPROBE}\n  ${DEST_LICENSE}`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
