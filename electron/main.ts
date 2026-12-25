import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, protocol, shell } from 'electron';
import {
  cancelAllActiveWork,
  cancelCutJob,
  cancelPreviewProxy,
  checkDiskSpace,
  clearDirectoryFiles,
  ensurePreviewProxy,
  generateDiskThumbnail,
  probeMedia,
  runCutJob,
} from './ffmpegRunner';
import {
  cancelAudioExtraction,
  extractAudioBatch,
  killAllAudioWork,
} from './audioRunner';
import {
  cancelCaptionExtraction,
  extractCaptionsBatch,
  killAllCaptionWork,
} from './captionRunner';
import {
  cancelCaptionEditorJob,
  exportCaptionedVideo,
  getCachedTranscript,
  killAllCaptionEditorWork,
  transcribeForCaptionEditor,
} from './captionsEditorRunner';
import { detectEncoders } from './gpuDetector';
import { AppDataPaths, getAppDataPaths, readJsonAtomic, writeJsonAtomic } from './storageStore';
import type {
  CaptionEditorExportRequest,
  CaptionEditorTranscribeRequest,
  CaptionPreset,
} from '../src/captions/types';
import {
  AudioExtractRequest,
  CaptionExtractRequest,
  DesktopCutJobPayload,
  ScannedDiskFile,
} from './types';
import {
  fromWinLongPath,
  mediaUrlToPath,
  safeJoinPath,
  sanitizeWindowsFileName,
  toWinLongPath,
} from './winPaths';

const currentDir =
  typeof __dirname !== 'undefined'
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));

const VIDEO_EXT_RE = /\.(mp4|mov|mkv|avi|webm|m4v)$/i;

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'clipper-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let appPaths: AppDataPaths;

function getVideosDirectory(): string {
  try {
    return app.getPath('videos');
  } catch {
    return path.join(app.getPath('home'), 'Videos');
  }
}

function getDefaultOutputDirectory(): string {
  return path.join(getVideosDirectory(), 'Clipper Exports');
}

function scanVideoFilesRecursive(
  rootDir: string,
  includeSubfolders: boolean,
): ScannedDiskFile[] {
  const results: ScannedDiskFile[] = [];
  const cleanRoot = fromWinLongPath(rootDir);
  const safeRoot = toWinLongPath(cleanRoot);

  if (!fs.existsSync(safeRoot)) return results;

  const walk = (dir: string, relPrefix: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(toWinLongPath(dir), { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isFile() && VIDEO_EXT_RE.test(entry.name)) {
        try {
          const st = fs.statSync(toWinLongPath(fullPath));
          const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
          results.push({
            filePath: fromWinLongPath(fullPath),
            fileName: entry.name,
            relativePath: relPath,
            folderName: relPrefix || path.basename(cleanRoot) || cleanRoot,
            sizeBytes: st.size,
            lastModified: st.mtimeMs,
          });
        } catch {
          // skip inaccessible file
        }
      } else if (entry.isDirectory() && includeSubfolders) {
        const nextPrefix = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        walk(fullPath, nextPrefix);
      }
    }
  };

  walk(cleanRoot, '');
  return results;
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.avi') return 'video/x-msvideo';
  return 'video/mp4';
}

function registerMediaProtocol(): void {
  protocol.handle('clipper-media', async (request) => {
    const filePath = mediaUrlToPath(request.url);
    if (!filePath) {
      return new Response('Invalid media URL', { status: 400 });
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return new Response('Media file not found', { status: 404 });
    }

    const total = stat.size;
    const mime = getMimeType(filePath);
    const rangeHeader = request.headers.get('range');

    if (rangeHeader) {
      const m = rangeHeader.match(/bytes=(\d*)-(\d*)/);
      if (m) {
        const start = m[1] ? parseInt(m[1], 10) : 0;
        const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
        if (start >= total || start > end) {
          return new Response(null, {
            status: 416,
            headers: { 'Content-Range': `bytes */${total}` },
          });
        }

        const chunkSize = end - start + 1;
        const nodeStream = fs.createReadStream(filePath, { start, end });
        request.signal?.addEventListener('abort', () => nodeStream.destroy(), { once: true });

        return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
          status: 206,
          headers: {
            'Content-Type': mime,
            'Content-Length': String(chunkSize),
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
          },
        });
      }
    }

    const nodeStream = fs.createReadStream(filePath);
    request.signal?.addEventListener('abort', () => nodeStream.destroy(), { once: true });

    return new Response(Readable.toWeb(nodeStream) as ReadableStream, {
      status: 200,
      headers: {
        'Content-Type': mime,
        'Content-Length': String(total),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
      },
    });
  });
}

function createWindow(): void {
  const preloadPath = path.join(currentDir, 'preload.cjs');
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111110' : '#F6F4F0',
    title: 'Clipper',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl);
  } else {
    const indexHtml = path.join(currentDir, '..', 'dist', 'index.html');
    void mainWindow.loadFile(indexHtml);
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('dialog:open-files', async () => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win!, {
      title: 'Select video files',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Video files', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    return res.canceled ? [] : res.filePaths;
  });

  ipcMain.handle('dialog:open-folder', async () => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win!, {
      title: 'Choose folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });

  ipcMain.handle(
    'fs:scan-folder',
    async (_e, folderPath: string, includeSubfolders: boolean) => {
      return scanVideoFilesRecursive(folderPath, includeSubfolders);
    },
  );

  ipcMain.handle('fs:stat-files', async (_e, paths: string[]) => {
    return paths.map((p) => {
      try {
        const st = fs.statSync(toWinLongPath(p));
        return {
          filePath: p,
          exists: st.isFile(),
          sizeBytes: st.size,
          lastModified: st.mtimeMs,
        };
      } catch {
        return { filePath: p, exists: false, sizeBytes: 0, lastModified: 0 };
      }
    });
  });

  ipcMain.handle('fs:output-exists', async (_e, outputDir: string, fileName: string) => {
    const baseDir = outputDir || getDefaultOutputDirectory();
    const target = safeJoinPath(baseDir, fileName);
    return fs.existsSync(target);
  });

  ipcMain.handle('fs:rename-file', async (_e, oldPath: string, newBaseName: string) => {
    try {
      const safeOld = toWinLongPath(oldPath);
      if (!fs.existsSync(safeOld)) {
        return { ok: false, error: 'Source file no longer exists on disk.' };
      }
      const ext = path.extname(oldPath) || '.mp4';
      const safeName = sanitizeWindowsFileName(newBaseName, 'clip');
      const nextFileName = `${safeName}${ext}`;
      const dir = path.dirname(fromWinLongPath(oldPath));
      const safeNew = safeJoinPath(dir, nextFileName);

      if (safeNew !== safeOld && fs.existsSync(safeNew)) {
        return { ok: false, error: `A file named "${nextFileName}" already exists.` };
      }
      fs.renameSync(safeOld, safeNew);
      return { ok: true, newPath: fromWinLongPath(safeNew), fileName: nextFileName };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Rename failed.',
      };
    }
  });

  ipcMain.handle('fs:delete-file', async (_e, filePath: string) => {
    const clean = fromWinLongPath(filePath);
    const safe = toWinLongPath(filePath);
    if (!fs.existsSync(safe)) return true;
    try {
      await shell.trashItem(clean);
      return true;
    } catch {
      try {
        fs.unlinkSync(safe);
        return true;
      } catch {
        return false;
      }
    }
  });

  ipcMain.handle('shell:reveal-in-folder', async (_e, filePath: string) => {
    const clean = fromWinLongPath(filePath);
    if (fs.existsSync(toWinLongPath(clean))) {
      shell.showItemInFolder(clean);
    } else {
      const dir = path.dirname(clean);
      if (fs.existsSync(toWinLongPath(dir))) {
        await shell.openPath(dir);
      }
    }
  });

  ipcMain.handle('shell:open-path', async (_e, targetPath: string) => {
    return shell.openPath(fromWinLongPath(targetPath));
  });

  ipcMain.handle('ffmpeg:probe', async (_e, filePath: string) => {
    return probeMedia(filePath);
  });

  ipcMain.handle(
    'ffmpeg:thumbnail',
    async (_e, filePath: string, durationHint?: number, isHdr?: boolean) => {
      return generateDiskThumbnail(filePath, appPaths.thumbnailsDir, durationHint ?? 0, Boolean(isHdr));
    },
  );

  ipcMain.handle(
    'ffmpeg:ensure-proxy',
    async (_e, filePath: string, durationHint: number, isHdr: boolean) => {
      return ensurePreviewProxy(
        filePath,
        appPaths.proxyDir,
        durationHint,
        isHdr,
        (evt) => {
          mainWindow?.webContents.send('ffmpeg:proxy-progress', evt);
        },
      );
    },
  );

  ipcMain.handle('ffmpeg:cancel-proxy', async (_e, filePath: string) => {
    cancelPreviewProxy(filePath);
  });

  ipcMain.handle('ffmpeg:detect-encoders', async (_e, forceRefresh?: boolean) => {
    return detectEncoders(Boolean(forceRefresh));
  });

  ipcMain.handle(
    'ffmpeg:check-disk',
    async (_e, outputDir: string, estimatedBytes: number, includeMergeTemp: boolean) => {
      const dir = outputDir || getDefaultOutputDirectory();
      fs.mkdirSync(toWinLongPath(dir), { recursive: true });
      return checkDiskSpace(dir, appPaths.tempDir, estimatedBytes, includeMergeTemp);
    },
  );

  ipcMain.handle('ffmpeg:run-job', async (_e, payload: DesktopCutJobPayload) => {
    const resolvedDir = payload.outputDir || getDefaultOutputDirectory();
    fs.mkdirSync(toWinLongPath(resolvedDir), { recursive: true });
    return runCutJob({ ...payload, outputDir: resolvedDir }, appPaths, (evt) => {
      mainWindow?.webContents.send('ffmpeg:job-progress', evt);
    });
  });

  ipcMain.handle('ffmpeg:cancel-job', async (_e, jobId?: string) => {
    cancelCutJob(jobId);
  });

  ipcMain.handle('audio:extract', async (_e, payload: AudioExtractRequest) => {
    const resolvedDir = payload.outputDir || getDefaultOutputDirectory();
    fs.mkdirSync(toWinLongPath(resolvedDir), { recursive: true });
    return extractAudioBatch({ ...payload, outputDir: resolvedDir }, (evt) => {
      mainWindow?.webContents.send('audio:progress', evt);
    });
  });

  ipcMain.handle('audio:cancel', async (_e, jobId?: string) => {
    cancelAudioExtraction(jobId);
  });

  ipcMain.handle('captions:extract', async (_e, payload: CaptionExtractRequest) => {
    const resolvedDir = payload.outputDir || getDefaultOutputDirectory();
    fs.mkdirSync(toWinLongPath(resolvedDir), { recursive: true });
    fs.mkdirSync(toWinLongPath(appPaths.tempDir), { recursive: true });
    return extractCaptionsBatch(
      { ...payload, outputDir: resolvedDir },
      appPaths.tempDir,
      (evt) => {
        mainWindow?.webContents.send('captions:progress', evt);
      },
    );
  });

  ipcMain.handle('captions:cancel', async (_e, jobId?: string) => {
    cancelCaptionExtraction(jobId);
  });

  ipcMain.handle(
    'captions-editor:get-cached-transcript',
    async (_e, filePath: string, language: 'auto' | 'en') => {
      return getCachedTranscript(appPaths.captionCacheDir, filePath, language);
    },
  );

  ipcMain.handle(
    'captions-editor:transcribe',
    async (_e, payload: CaptionEditorTranscribeRequest) => {
      return transcribeForCaptionEditor(
        payload,
        appPaths.captionCacheDir,
        appPaths.tempDir,
        (evt) => {
          mainWindow?.webContents.send('captions-editor:progress', evt);
        },
      );
    },
  );

  ipcMain.handle(
    'captions-editor:export-video',
    async (_e, payload: CaptionEditorExportRequest) => {
      const resolvedDir = payload.outputDir || getDefaultOutputDirectory();
      fs.mkdirSync(toWinLongPath(resolvedDir), { recursive: true });
      return exportCaptionedVideo(
        { ...payload, outputDir: resolvedDir },
        appPaths.tempDir,
        (evt) => {
          mainWindow?.webContents.send('captions-editor:progress', evt);
        },
      );
    },
  );

  ipcMain.handle('captions-editor:cancel', async (_e, jobId?: string) => {
    cancelCaptionEditorJob(jobId);
  });

  ipcMain.handle('captions-editor:import-srt', async () => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win!, {
      title: 'Import SRT subtitles',
      properties: ['openFile'],
      filters: [
        { name: 'SRT Subtitles', extensions: ['srt'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const filePath = res.filePaths[0];
    try {
      const content = fs.readFileSync(toWinLongPath(filePath), 'utf8');
      return { filePath, fileName: path.basename(filePath), content };
    } catch (err) {
      return {
        filePath,
        fileName: path.basename(filePath),
        content: '',
        error: err instanceof Error ? err.message : 'Failed to read SRT file.',
      };
    }
  });

  ipcMain.handle(
    'captions-editor:save-srt',
    async (_e, defaultDir: string, defaultBaseName: string, content: string) => {
      const win = mainWindow ?? BrowserWindow.getFocusedWindow();
      const baseDir = defaultDir || getDefaultOutputDirectory();
      const safeStem = sanitizeWindowsFileName(defaultBaseName || 'captions', 'captions');
      const res = await dialog.showSaveDialog(win!, {
        title: 'Export SRT subtitles',
        defaultPath: path.join(fromWinLongPath(baseDir), `${safeStem}.srt`),
        filters: [{ name: 'SRT Subtitles', extensions: ['srt'] }],
      });
      if (res.canceled || !res.filePath) return { ok: false, cancelled: true };
      try {
        fs.writeFileSync(toWinLongPath(res.filePath), content, 'utf8');
        return {
          ok: true,
          filePath: res.filePath,
          fileName: path.basename(res.filePath),
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to save SRT file.',
        };
      }
    },
  );

  ipcMain.handle('captions-editor:load-presets', async () => {
    return readJsonAtomic<CaptionPreset[]>(appPaths.captionPresetsFile, []);
  });

  ipcMain.handle('captions-editor:save-presets', async (_e, presets: CaptionPreset[]) => {
    writeJsonAtomic(appPaths.captionPresetsFile, Array.isArray(presets) ? presets : []);
  });

  ipcMain.handle('captions-editor:import-logo', async () => {
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win!, {
      title: 'Import brand logo (PNG or WebP)',
      properties: ['openFile'],
      filters: [{ name: 'Logo Images', extensions: ['png', 'webp'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const srcPath = res.filePaths[0];
    const ext = path.extname(srcPath).toLowerCase();
    if (ext !== '.png' && ext !== '.webp') {
      return { error: 'Please select a PNG or WebP image file.' };
    }
    try {
      const safeSrc = toWinLongPath(srcPath);
      const data = fs.readFileSync(safeSrc);
      const hash = crypto.createHash('sha1').update(data).digest('hex').slice(0, 12);
      const baseStem = sanitizeWindowsFileName(path.basename(srcPath, ext), 'logo');
      const destName = `${baseStem}_${hash}${ext}`;
      fs.mkdirSync(toWinLongPath(appPaths.captionLogosDir), { recursive: true });
      const destPath = path.join(appPaths.captionLogosDir, destName);
      if (!fs.existsSync(toWinLongPath(destPath))) {
        fs.writeFileSync(toWinLongPath(destPath), data);
      }
      return {
        logoPath: fromWinLongPath(destPath),
        logoFileName: path.basename(srcPath),
      };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Could not copy logo into app data.',
      };
    }
  });

  ipcMain.handle('captions-editor:load-brand-presets', async () => {
    return readJsonAtomic<unknown[]>(appPaths.brandPresetsFile, []);
  });

  ipcMain.handle('captions-editor:save-brand-presets', async (_e, presets: unknown[]) => {
    writeJsonAtomic(appPaths.brandPresetsFile, Array.isArray(presets) ? presets : []);
  });

  ipcMain.handle('storage:get-default-paths', async () => ({
    videosDir: getVideosDirectory(),
    defaultOutputDir: getDefaultOutputDirectory(),
    appDataDir: appPaths.rootDir,
    logsDir: appPaths.logsDir,
  }));

  ipcMain.handle('storage:load-settings', async () =>
    readJsonAtomic<Record<string, unknown> | null>(appPaths.settingsFile, null),
  );

  ipcMain.handle('storage:save-settings', async (_e, settings: unknown) => {
    writeJsonAtomic(appPaths.settingsFile, settings);
  });

  ipcMain.handle('storage:load-library', async () =>
    readJsonAtomic<unknown[]>(appPaths.libraryFile, []),
  );

  ipcMain.handle('storage:save-library', async (_e, clips: unknown[]) => {
    writeJsonAtomic(appPaths.libraryFile, clips);
  });

  ipcMain.handle('storage:load-queue', async () => {
    const jobs = readJsonAtomic<Array<Record<string, unknown>>>(appPaths.queueFile, []);
    // Mark any interrupted running jobs from a previous crash/close as failed & retryable
    let modified = false;
    const normalized = jobs.map((j) => {
      if (j && j.status === 'running') {
        modified = true;
        return {
          ...j,
          status: 'failed',
          stage: 'Interrupted on previous close',
          error: 'Clipper closed while this job was running. Click Retry to run again cleanly.',
        };
      }
      return j;
    });
    if (modified) {
      writeJsonAtomic(appPaths.queueFile, normalized);
    }
    return normalized;
  });

  ipcMain.handle('storage:save-queue', async (_e, jobs: unknown[]) => {
    writeJsonAtomic(appPaths.queueFile, jobs);
  });

  ipcMain.handle('storage:clear-cache', async () => {
    clearDirectoryFiles(appPaths.proxyDir);
    clearDirectoryFiles(appPaths.thumbnailsDir);
    clearDirectoryFiles(appPaths.tempDir);
    writeJsonAtomic(appPaths.libraryFile, []);
    writeJsonAtomic(appPaths.queueFile, []);
  });

  ipcMain.on('app:set-theme', (_e, theme: 'light' | 'dark') => {
    nativeTheme.themeSource = theme === 'dark' ? 'dark' : 'light';
    if (mainWindow) {
      mainWindow.setBackgroundColor(theme === 'dark' ? '#111110' : '#F6F4F0');
    }
  });
}

app.whenReady().then(() => {
  appPaths = getAppDataPaths(path.join(app.getPath('appData'), 'Clipper'));
  registerMediaProtocol();
  registerIpcHandlers();
  createWindow();

  // Warm GPU encoder verification quietly in the background and log FFmpeg capability flags
  void detectEncoders()
    .then((caps) => {
      const filterFlag = caps.isNewFfmpeg ? '-/filter_complex' : '-filter_complex_script';
      const syncFlag = caps.supportsFpsMode ? '-fps_mode cfr' : '-vsync cfr';
      console.info(
        `[Clipper] FFmpeg startup probe: "${caps.ffmpegVersion}" | isNewFfmpeg=${caps.isNewFfmpeg} | supportsFpsMode=${caps.supportsFpsMode} | filterFlag=${filterFlag} | syncFlag=${syncFlag} | preferredEncoder=${caps.preferred}`,
      );
    })
    .catch((err) => {
      console.warn('[Clipper] FFmpeg startup probe failed:', err);
    });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  killAllCaptionEditorWork();
  killAllCaptionWork();
  killAllAudioWork();
  cancelAllActiveWork(appPaths?.tempDir);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
