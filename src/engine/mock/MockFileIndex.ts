import { FileIndex, IndexedSourceFile, ScanFolderOptions } from '../fileIndex';
import { generateVideoThumbnail, probeBlobMetadata } from '../../utils/thumbnails';

let mockIdSeq = 0;
function nextMockId(prefix = 'src'): string {
  mockIdSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${mockIdSeq}`;
}

const SUBFOLDER_POOLS = [
  'Keynote-2026',
  'Podcasts/Episode-42',
  'Podcasts/Episode-43',
  'Interviews/Product-Team',
  'B-Roll/Studio-A',
  'B-Roll/Outdoor-4K',
  'Screen-Captures/Demos',
  'Social-Exports/Raw',
];

const TOPIC_PREFIXES = [
  'keynote_stage',
  'podcast_cam_a',
  'podcast_cam_b',
  'founder_interview',
  'product_walkthrough',
  'demo_screen_capture',
  'studio_broll',
  'tokyo_street_broll',
  'panel_qna',
  'workshop_session',
  'launch_rehearsal',
  'customer_story',
];

const RESOLUTIONS: Array<{
  w: number;
  h: number;
  codec: string;
  fps: number;
  pixelFormat: string;
  rotation: 0 | 90 | 180 | 270;
  audioCodec: string;
  audioSampleRate: number;
  audioChannels: number;
}> = [
  { w: 1920, h: 1080, codec: 'h264', fps: 30, pixelFormat: 'yuv420p', rotation: 0, audioCodec: 'aac', audioSampleRate: 48000, audioChannels: 2 },
  { w: 3840, h: 2160, codec: 'hevc', fps: 60, pixelFormat: 'yuv420p10le', rotation: 0, audioCodec: 'aac', audioSampleRate: 48000, audioChannels: 2 },
  { w: 1920, h: 1080, codec: 'h264', fps: 60, pixelFormat: 'yuv420p', rotation: 0, audioCodec: 'aac', audioSampleRate: 44100, audioChannels: 2 },
  { w: 2560, h: 1440, codec: 'h264', fps: 30, pixelFormat: 'yuv420p', rotation: 0, audioCodec: 'opus', audioSampleRate: 48000, audioChannels: 2 },
  { w: 1080, h: 1920, codec: 'h264', fps: 30, pixelFormat: 'yuv420p', rotation: 90, audioCodec: 'aac', audioSampleRate: 48000, audioChannels: 1 },
  { w: 1280, h: 720, codec: 'h264', fps: 30, pixelFormat: 'yuv420p', rotation: 0, audioCodec: 'aac', audioSampleRate: 44100, audioChannels: 2 },
  { w: 3840, h: 2160, codec: 'prores', fps: 24, pixelFormat: 'yuv422p10le', rotation: 0, audioCodec: 'pcm_s16le', audioSampleRate: 48000, audioChannels: 2 },
];

const EXTENSIONS = ['.mp4', '.mov', '.mkv', '.mp4', '.mp4'];

function buildMockSvgThumbnail(
  fileName: string,
  width: number,
  height: number,
  hue: number,
  unreadable: boolean,
): string {
  const safeName = fileName
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .slice(0, 22);
  const bg1 = unreadable ? '#3B1818' : `hsl(${hue}, 26%, 16%)`;
  const bg2 = unreadable ? '#220E0E' : `hsl(${(hue + 28) % 360}, 32%, 10%)`;
  const accent = unreadable ? '#F04438' : '#F26B35';
  const badge = unreadable ? 'UNREADABLE' : `${width}×${height}`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${bg1}"/>
        <stop offset="100%" stop-color="${bg2}"/>
      </linearGradient>
    </defs>
    <rect width="160" height="90" fill="url(#g)"/>
    <circle cx="132" cy="22" r="26" fill="${accent}" fill-opacity="0.18"/>
    <rect x="10" y="10" width="64" height="16" rx="8" fill="#141414" fill-opacity="0.72"/>
    <text x="17" y="21" fill="#FFFFFF" font-family="monospace" font-size="8.5" font-weight="700">${badge}</text>
    <text x="10" y="76" fill="#E5E1DA" font-family="sans-serif" font-size="9" font-weight="600">${safeName}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function walkDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  prefix: string,
  includeSubfolders: boolean,
  out: Array<{ file: File; relativePath: string; folderName: string }>,
): Promise<void> {
  const iter = (
    dirHandle as FileSystemDirectoryHandle & {
      values: () => AsyncIterable<FileSystemHandle>;
    }
  ).values();

  for await (const entry of iter) {
    if (entry.kind === 'file' && /\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(entry.name)) {
      try {
        const file = await (entry as FileSystemFileHandle).getFile();
        out.push({
          file,
          relativePath: prefix ? `${prefix}/${entry.name}` : entry.name,
          folderName: prefix || dirHandle.name,
        });
      } catch {
        // skip unreadable disk handle
      }
    } else if (entry.kind === 'directory' && includeSubfolders) {
      const subPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      await walkDirectoryHandle(entry as FileSystemDirectoryHandle, subPrefix, true, out);
    }
  }
}

export class MockFileIndex implements FileIndex {
  readonly name = 'MockFileIndex (Desktop Disk Simulator)';

  async scanFiles(files: File[]): Promise<IndexedSourceFile[]> {
    return files.map((file, idx) => {
      const hue = (idx * 47 + file.name.length * 19) % 360;
      return {
        id: nextMockId('file'),
        name: file.name,
        relativePath: file.name,
        folderName: 'Selected files',
        sizeBytes: file.size,
        lastModified: file.lastModified || Date.now(),
        file,
        objectUrl: URL.createObjectURL(file),
        status: 'probing',
        previewHue: hue,
      };
    });
  }

  async scanFolder(options: ScanFolderOptions): Promise<IndexedSourceFile[]> {
    if (options.dirHandle) {
      const collected: Array<{ file: File; relativePath: string; folderName: string }> = [];
      await walkDirectoryHandle(options.dirHandle, '', options.includeSubfolders, collected);
      return collected.map((item, idx) => ({
        id: nextMockId('disk'),
        name: item.file.name,
        relativePath: item.relativePath,
        folderName: item.folderName,
        sizeBytes: item.file.size,
        lastModified: item.file.lastModified || Date.now(),
        file: item.file,
        objectUrl: URL.createObjectURL(item.file),
        status: 'probing',
        previewHue: (idx * 37) % 360,
      }));
    }

    const rootName = options.folderName || 'Desktop-Footage';
    const count = options.simulateCount ?? (options.includeSubfolders ? 24 : 9);
    return this.generateMockSources(rootName, count, options.includeSubfolders);
  }

  async loadSavedVideosFolder(
    folderPath: string,
    includeSubfolders = true,
  ): Promise<IndexedSourceFile[]> {
    const cleanRoot = folderPath.split('/').filter(Boolean).pop() || 'Videos';
    // Populate realistic saved desktop Videos folder with 9 core named clips matching common workflows
    const coreNames = [
      'demo.mp4',
      'keynote_stage_01.mp4',
      'podcast_cam_a_ep42.mov',
      'podcast_cam_b_ep42.mov',
      'interview_sarah_master.mp4',
      'product_walkthrough_4k.mkv',
      'workshop_highlight_reel.mp4',
      'tokyo_broll_night.mov',
      'launch_rehearsal_cut.mp4',
    ];

    const list: IndexedSourceFile[] = coreNames.map((name, idx) => {
      const sub = includeSubfolders && idx >= 3 ? SUBFOLDER_POOLS[idx % SUBFOLDER_POOLS.length] : '';
      const relPath = sub ? `${sub}/${name}` : name;
      return {
        id: nextMockId('vidlib'),
        name,
        relativePath: relPath,
        folderName: sub ? `${cleanRoot}/${sub}` : cleanRoot,
        sizeBytes: (180 + ((idx * 173) % 1450)) * 1024 * 1024,
        lastModified: Date.now() - idx * 3600_000 * 6,
        status: 'probing',
        previewHue: (idx * 53 + 18) % 360,
      };
    });

    return list;
  }

  generateMockSources(
    rootLabel: string,
    count: number,
    includeSubfolders: boolean,
  ): IndexedSourceFile[] {
    const now = Date.now();
    const entries: IndexedSourceFile[] = [];

    for (let i = 0; i < count; i++) {
      const prefix = TOPIC_PREFIXES[i % TOPIC_PREFIXES.length];
      const ext = EXTENSIONS[i % EXTENSIONS.length];
      const num = String(i + 1).padStart(count >= 1000 ? 4 : 2, '0');
      const isCorruptSeed = i > 0 && i % 43 === 0;
      const fileName = isCorruptSeed ? `corrupt_stream_${num}${ext}` : `${prefix}_${num}${ext}`;

      const subfolder = includeSubfolders ? SUBFOLDER_POOLS[i % SUBFOLDER_POOLS.length] : '';
      const relativePath = subfolder ? `${subfolder}/${fileName}` : fileName;
      const folderName = subfolder ? `${rootLabel}/${subfolder}` : rootLabel;
      const sizeBytes = isCorruptSeed
        ? 42 * 1024
        : (95 + ((i * 211) % 3800)) * 1024 * 1024;

      entries.push({
        id: nextMockId('sim'),
        name: fileName,
        relativePath,
        folderName,
        sizeBytes,
        lastModified: now - i * 900_000,
        status: 'probing',
        previewHue: (i * 41 + 12) % 360,
      });
    }

    return entries;
  }

  async probeSourcesProgressive(
    sources: IndexedSourceFile[],
    onItemUpdate: (id: string, patch: Partial<IndexedSourceFile>) => void,
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const total = sources.length;
    if (total === 0) return;

    // Larger batches keep 2,000+ file imports snappy (~2-3s total) without locking the main thread
    const chunkSize = total > 400 ? 60 : total > 50 ? 12 : 3;
    let done = 0;

    for (let start = 0; start < total; start += chunkSize) {
      if (signal?.aborted) return;

      const slice = sources.slice(start, start + chunkSize);

      for (const item of slice) {
        if (signal?.aborted) return;

        if (item.file) {
          if (item.file.size === 0) {
            onItemUpdate(item.id, {
              status: 'unreadable',
              errorReason: 'File is 0 bytes or incomplete on disk.',
              thumbnailUrl: buildMockSvgThumbnail(
                item.name,
                0,
                0,
                item.previewHue ?? 15,
                true,
              ),
            });
          } else {
            try {
              const [meta, thumb] = await Promise.all([
                probeBlobMetadata(item.file),
                generateVideoThumbnail(item.file),
              ]);
              if (meta.duration > 0 && meta.width > 0) {
                onItemUpdate(item.id, {
                  status: 'ready',
                  duration: meta.duration,
                  width: meta.width,
                  height: meta.height,
                  fps: 30,
                  codec: 'h264',
                  pixelFormat: 'yuv420p',
                  rotation: 0,
                  hasAudio: true,
                  audioCodec: 'aac',
                  audioSampleRate: 48000,
                  audioChannels: 2,
                  browserPlayable: true,
                  thumbnailUrl:
                    thumb ||
                    buildMockSvgThumbnail(
                      item.name,
                      meta.width,
                      meta.height,
                      item.previewHue ?? 24,
                      false,
                    ),
                });
              } else {
                // Desktop FFmpeg handles formats the browser HTML5 element can't natively decode (e.g., MKV/ProRes)
                const fallbackRes = RESOLUTIONS[item.name.length % RESOLUTIONS.length];
                onItemUpdate(item.id, {
                  status: 'ready',
                  duration: 94.5,
                  width: fallbackRes.w,
                  height: fallbackRes.h,
                  fps: fallbackRes.fps,
                  codec: fallbackRes.codec,
                  pixelFormat: fallbackRes.pixelFormat,
                  rotation: fallbackRes.rotation,
                  hasAudio: true,
                  audioCodec: fallbackRes.audioCodec,
                  audioSampleRate: fallbackRes.audioSampleRate,
                  audioChannels: fallbackRes.audioChannels,
                  browserPlayable: false,
                  thumbnailUrl: buildMockSvgThumbnail(
                    item.name,
                    fallbackRes.w,
                    fallbackRes.h,
                    item.previewHue ?? 24,
                    false,
                  ),
                });
              }
            } catch {
              onItemUpdate(item.id, {
                status: 'unreadable',
                errorReason: 'Could not read media container header.',
              });
            }
          }
        } else {
          // Deterministic simulated desktop probe metadata
          const isUnreadable =
            item.name.startsWith('corrupt_') ||
            item.name.includes('incomplete') ||
            item.sizeBytes < 100 * 1024;

          if (isUnreadable) {
            onItemUpdate(item.id, {
              status: 'unreadable',
              duration: 0,
              width: 0,
              height: 0,
              browserPlayable: false,
              errorReason: 'moov atom missing — file header is unreadable by FFmpeg.',
              thumbnailUrl: buildMockSvgThumbnail(
                item.name,
                0,
                0,
                item.previewHue ?? 12,
                true,
              ),
            });
          } else {
            const hash = Array.from(item.name).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
            const spec = RESOLUTIONS[hash % RESOLUTIONS.length];
            const isLongWorkshop = item.name === 'workshop_highlight_reel.mp4';
            const duration = isLongWorkshop
              ? 41425.5
              : 28 + ((hash * 17) % 1420) + ((hash % 9) * 0.1);
            const hasAudio = hash % 11 !== 0;
            onItemUpdate(item.id, {
              status: 'ready',
              duration: Number(duration.toFixed(2)),
              width: spec.w,
              height: spec.h,
              fps: spec.fps,
              codec: spec.codec,
              pixelFormat: spec.pixelFormat,
              rotation: spec.rotation,
              hasAudio,
              audioCodec: hasAudio ? spec.audioCodec : undefined,
              audioSampleRate: hasAudio ? spec.audioSampleRate : undefined,
              audioChannels: hasAudio ? spec.audioChannels : undefined,
              browserPlayable: false,
              thumbnailUrl: buildMockSvgThumbnail(item.name, spec.w, spec.h, item.previewHue ?? 25, false),
            });
          }
        }

        done += 1;
      }

      onProgress?.(done, total);
      // Yield frame back to React so scrolling and typing stay 60fps during 2,400-file probing
      await new Promise((r) => window.setTimeout(r, total > 400 ? 18 : 36));
    }
  }

  async getPlayableMediaUrl(source: IndexedSourceFile): Promise<string | null> {
    if (source.objectUrl) return source.objectUrl;
    if (source.file) return URL.createObjectURL(source.file);
    return null;
  }
}
