import { nextLocalId } from '../../utils/cutsParser';
import { generateVideoThumbnail, probeBlobMetadata } from '../../utils/thumbnails';
import { FileIndex, IndexedSourceFile, ScanFolderOptions } from '../fileIndex';

const VIDEO_EXT_RE = /\.(mp4|mov|mkv|avi|webm|m4v)$/i;

function isVideoFileName(name: string): boolean {
  return VIDEO_EXT_RE.test(name);
}

async function scanDirectoryHandleRecursive(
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
    if (entry.kind === 'file' && isVideoFileName(entry.name)) {
      try {
        const file = await (entry as FileSystemFileHandle).getFile();
        out.push({
          file,
          relativePath: prefix ? `${prefix}/${entry.name}` : entry.name,
          folderName: prefix || dirHandle.name,
        });
      } catch {
        // skip inaccessible file
      }
    } else if (entry.kind === 'directory' && includeSubfolders) {
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      await scanDirectoryHandleRecursive(
        entry as FileSystemDirectoryHandle,
        nextPrefix,
        true,
        out,
      );
    }
  }
}

export class ElectronFileIndex implements FileIndex {
  readonly name = 'Native Disk File Index';

  async scanPaths(filePaths: string[]): Promise<IndexedSourceFile[]> {
    const bridge = window.clipperDesktop;
    if (!bridge || filePaths.length === 0) return [];
    const stats = await bridge.files.statFiles(filePaths);
    return stats
      .filter((st) => st.exists && isVideoFileName(st.filePath))
      .map((st) => {
        const clean = st.filePath;
        const sep = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
        const name = sep >= 0 ? clean.slice(sep + 1) : clean;
        const parent = sep > 0 ? clean.slice(0, sep) : '';
        const folderName = parent.split(/[/\\]/).pop() || parent || 'Local Disk';
        return {
          id: nextLocalId('src'),
          name,
          relativePath: clean,
          folderName,
          sizeBytes: st.sizeBytes,
          lastModified: st.lastModified,
          objectUrl: bridge.files.getMediaUrl(clean),
          proxyStatus: 'idle',
          status: 'probing' as const,
        };
      });
  }

  async scanFiles(files: File[]): Promise<IndexedSourceFile[]> {
    const bridge = window.clipperDesktop;
    const valid = files.filter((f) => isVideoFileName(f.name) || f.type.startsWith('video/'));

    return valid.map((file) => {
      let diskPath = '';
      if (bridge) {
        try {
          diskPath = bridge.files.getPathForFile(file);
        } catch {
          diskPath = '';
        }
      }
      const rel = diskPath || file.webkitRelativePath || file.name;
      const parts = rel.split(/[/\\]/);
      const folderName = parts.length > 1 ? parts[parts.length - 2] : 'Added Files';

      return {
        id: nextLocalId('src'),
        name: file.name,
        relativePath: rel,
        folderName,
        sizeBytes: file.size,
        lastModified: file.lastModified,
        file: diskPath ? undefined : file,
        objectUrl: diskPath && bridge ? bridge.files.getMediaUrl(diskPath) : URL.createObjectURL(file),
        proxyStatus: 'idle',
        status: 'probing' as const,
      };
    });
  }

  async scanFolder(options: ScanFolderOptions): Promise<IndexedSourceFile[]> {
    const bridge = window.clipperDesktop;
    if (bridge && options.folderPath) {
      const scanned = await bridge.files.scanFolder(
        options.folderPath,
        options.includeSubfolders,
      );
      return scanned.map((item) => ({
        id: nextLocalId('src'),
        name: item.fileName,
        relativePath: item.filePath,
        folderName: item.folderName,
        sizeBytes: item.sizeBytes,
        lastModified: item.lastModified,
        objectUrl: bridge.files.getMediaUrl(item.filePath),
        proxyStatus: 'idle',
        status: 'probing' as const,
      }));
    }

    if (options.dirHandle) {
      const entries: Array<{ file: File; relativePath: string; folderName: string }> = [];
      await scanDirectoryHandleRecursive(
        options.dirHandle,
        '',
        options.includeSubfolders,
        entries,
      );
      return entries.map((e) => ({
        id: nextLocalId('src'),
        name: e.file.name,
        relativePath: e.relativePath,
        folderName: e.folderName,
        sizeBytes: e.file.size,
        lastModified: e.file.lastModified,
        file: e.file,
        objectUrl: URL.createObjectURL(e.file),
        proxyStatus: 'idle',
        status: 'probing' as const,
      }));
    }

    return [];
  }

  async loadSavedVideosFolder(
    folderPath: string,
    includeSubfolders = true,
  ): Promise<IndexedSourceFile[]> {
    const bridge = window.clipperDesktop;
    if (!bridge || !folderPath.trim()) return [];
    return await this.scanFolder({
      folderPath,
      includeSubfolders,
    });
  }

  async probeSourcesProgressive(
    sources: IndexedSourceFile[],
    onItemUpdate: (id: string, patch: Partial<IndexedSourceFile>) => void,
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const bridge = window.clipperDesktop;
    const total = sources.length;
    if (total === 0) return;

    let done = 0;
    const concurrency = bridge ? 4 : 2;
    let cursor = 0;

    const worker = async () => {
      while (cursor < total) {
        if (signal?.aborted) return;
        const idx = cursor++;
        const item = sources[idx];

        if (bridge && item.relativePath) {
          try {
            const probe = await bridge.ffmpeg.probe(item.relativePath);
            if (signal?.aborted) return;

            if (!probe.readable) {
              onItemUpdate(item.id, {
                status: 'unreadable',
                errorReason: probe.error || 'Could not read video stream.',
                browserPlayable: false,
              });
            } else {
              const mediaUrl = bridge.files.getMediaUrl(item.relativePath);
              const thumb = await bridge.ffmpeg
                .generateThumbnail(item.relativePath, probe.duration, probe.isHdr)
                .catch(() => undefined);

              if (signal?.aborted) return;
              onItemUpdate(item.id, {
                duration: probe.duration,
                width: probe.width,
                height: probe.height,
                fps: probe.fps,
                isVfr: probe.isVfr,
                isHdr: probe.isHdr,
                codec: probe.codec,
                pixelFormat: probe.pixelFormat,
                rotation: probe.rotation,
                hasAudio: probe.hasAudio,
                audioCodec: probe.audioCodec,
                audioSampleRate: probe.audioSampleRate,
                audioChannels: probe.audioChannels,
                browserPlayable: probe.browserPlayable,
                objectUrl: mediaUrl,
                thumbnailUrl: thumb,
                status: 'ready',
              });
            }
          } catch (err) {
            onItemUpdate(item.id, {
              status: 'unreadable',
              errorReason: err instanceof Error ? err.message : 'Probe failed.',
            });
          }
        } else if (item.file) {
          try {
            const [meta, thumb] = await Promise.all([
              probeBlobMetadata(item.file),
              generateVideoThumbnail(item.file),
            ]);
            if (signal?.aborted) return;
            const readable = meta.duration > 0 && meta.width > 0 && meta.height > 0;
            onItemUpdate(item.id, {
              duration: meta.duration,
              width: meta.width,
              height: meta.height,
              fps: 30,
              hasAudio: true,
              browserPlayable: readable,
              thumbnailUrl: thumb,
              status: readable ? 'ready' : 'unreadable',
              errorReason: readable
                ? undefined
                : 'Codec unsupported in browser preview (use Windows desktop app).',
            });
          } catch {
            onItemUpdate(item.id, {
              status: 'unreadable',
              errorReason: 'Could not read video metadata.',
            });
          }
        } else {
          onItemUpdate(item.id, {
            status: 'unreadable',
            errorReason: 'File path unavailable.',
          });
        }

        done += 1;
        onProgress?.(done, total);
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
  }

  async getPlayableMediaUrl(source: IndexedSourceFile): Promise<string | null> {
    if (source.proxyUrl) return source.proxyUrl;
    if (source.browserPlayable !== false && source.objectUrl) return source.objectUrl;
    if (source.file) {
      return URL.createObjectURL(source.file);
    }
    const bridge = window.clipperDesktop;
    if (bridge && source.relativePath) {
      if (source.browserPlayable !== false) {
        return bridge.files.getMediaUrl(source.relativePath);
      }
      return await bridge.ffmpeg.ensureProxy(
        source.relativePath,
        source.duration ?? 0,
        Boolean(source.isHdr),
      );
    }
    return null;
  }
}
