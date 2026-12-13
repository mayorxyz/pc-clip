import { NameClashBehavior } from './storage';

export interface PickedFilesResult {
  files: File[];
  usedNativePicker: boolean;
  fallbackReason?: string;
}

export interface PickedDirectoryResult {
  handle: FileSystemDirectoryHandle | null;
  name: string | null;
  supported: boolean;
  error?: string;
}

export interface ScannedFolderFile {
  file: File;
  fileName: string;
  sizeBytes: number;
  lastModified: number;
}

type WindowWithFSA = Window & {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
};

export function isFileSystemAccessSupported(): boolean {
  const w = window as WindowWithFSA;
  return typeof w.showOpenFilePicker === 'function' && typeof w.showDirectoryPicker === 'function';
}

function isPickerBlockedError(err: unknown): boolean {
  if (!(err instanceof DOMException)) return false;
  return err.name === 'SecurityError' || err.name === 'NotAllowedError';
}

function openFallbackFileInput(multiple: boolean, accept: string): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = multiple;
    input.accept = accept;
    input.style.display = 'none';

    let settled = false;
    const cleanup = () => {
      window.removeEventListener('focus', onFocus);
      input.remove();
    };

    const onFocus = () => {
      window.setTimeout(() => {
        if (!settled) {
          settled = true;
          const files = input.files ? Array.from(input.files) : [];
          cleanup();
          resolve(files);
        }
      }, 350);
    };

    input.onchange = () => {
      if (settled) return;
      settled = true;
      const files = input.files ? Array.from(input.files) : [];
      cleanup();
      resolve(files);
    };

    window.addEventListener('focus', onFocus, { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

export async function pickVideoFiles(multiple = true): Promise<PickedFilesResult> {
  const w = window as WindowWithFSA;
  if (typeof w.showOpenFilePicker === 'function') {
    try {
      const handles = await w.showOpenFilePicker({
        multiple,
        types: [
          {
            description: 'Video files',
            accept: {
              'video/*': ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'],
            },
          },
        ],
      });
      const files = await Promise.all(handles.map((h) => h.getFile()));
      return { files, usedNativePicker: true };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { files: [], usedNativePicker: true };
      }
      if (!isPickerBlockedError(err)) {
        // fallback below
      }
      const files = await openFallbackFileInput(multiple, 'video/*,.mp4,.webm,.mov,.mkv,.m4v');
      return {
        files,
        usedNativePicker: false,
        fallbackReason: 'Native file picker was unavailable in this frame; used standard file input.',
      };
    }
  }

  const files = await openFallbackFileInput(multiple, 'video/*,.mp4,.webm,.mov,.mkv,.m4v');
  return {
    files,
    usedNativePicker: false,
    fallbackReason: 'File System Access API is unsupported in this browser; used standard file input.',
  };
}

export async function pickOutputDirectory(): Promise<PickedDirectoryResult> {
  const w = window as WindowWithFSA;
  if (typeof w.showDirectoryPicker !== 'function') {
    return {
      handle: null,
      name: null,
      supported: false,
      error: 'Folder picker is not supported in this browser. Clips will download via your browser Downloads folder.',
    };
  }

  try {
    const handle = await w.showDirectoryPicker({ mode: 'readwrite' });
    return { handle, name: handle.name, supported: true };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { handle: null, name: null, supported: true };
    }
    if (isPickerBlockedError(err)) {
      return {
        handle: null,
        name: null,
        supported: false,
        error: 'Folder picker is blocked inside embedded frames. Clips will save as browser downloads instead.',
      };
    }
    return {
      handle: null,
      name: null,
      supported: false,
      error: 'Could not open folder picker. Clips will save as browser downloads.',
    };
  }
}

export async function pickSourceDirectory(): Promise<{
  handle: FileSystemDirectoryHandle | null;
  cancelled: boolean;
  fallbackReason?: string;
}> {
  const w = window as WindowWithFSA;
  if (typeof w.showDirectoryPicker !== 'function') {
    return {
      handle: null,
      cancelled: false,
      fallbackReason: 'Native folder picker is unavailable in browser preview. Run the desktop app or drop video files.',
    };
  }
  try {
    const handle = await w.showDirectoryPicker({ mode: 'read' });
    return { handle, cancelled: false };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { handle: null, cancelled: true };
    }
    return {
      handle: null,
      cancelled: false,
      fallbackReason:
        'Native folder picker is unavailable in this preview frame. Run the desktop app or add files directly.',
    };
  }
}

export async function getDirectoryPermissionState(
  handle: FileSystemDirectoryHandle | null,
): Promise<'granted' | 'prompt' | 'denied' | 'none'> {
  if (!handle) return 'none';
  try {
    const h = handle as FileSystemDirectoryHandle & {
      queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
    };
    if (!h.queryPermission) return 'granted';
    return await h.queryPermission({ mode: 'readwrite' });
  } catch {
    return 'prompt';
  }
}

export async function verifyDirectoryPermission(
  handle: FileSystemDirectoryHandle,
  requestIfNeeded: boolean,
): Promise<boolean> {
  try {
    const h = handle as FileSystemDirectoryHandle & {
      queryPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
      requestPermission?: (desc: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
    };
    if (!h.queryPermission) return true;
    const status = await h.queryPermission({ mode: 'readwrite' });
    if (status === 'granted') return true;
    if (!requestIfNeeded || !h.requestPermission) return false;
    const requested = await h.requestPermission({ mode: 'readwrite' });
    return requested === 'granted';
  } catch {
    return false;
  }
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1500);
}

async function resolveUniqueNameInDir(
  dirHandle: FileSystemDirectoryHandle,
  fileName: string,
): Promise<string> {
  const dotIdx = fileName.lastIndexOf('.');
  const base = dotIdx === -1 ? fileName : fileName.slice(0, dotIdx);
  const ext = dotIdx === -1 ? '' : fileName.slice(dotIdx);

  let candidate = fileName;
  for (let i = 1; i <= 99; i++) {
    try {
      await dirHandle.getFileHandle(candidate, { create: false });
      candidate = `${base}_${i}${ext}`;
    } catch {
      return candidate;
    }
  }
  return `${base}_${Date.now()}${ext}`;
}

export async function saveClipToOutput(
  blob: Blob,
  fileName: string,
  dirHandle: FileSystemDirectoryHandle | null,
  clashBehavior: NameClashBehavior = 'rename',
): Promise<{ method: 'folder' | 'download'; savedName: string; skipped?: boolean }> {
  if (dirHandle) {
    const permitted = await verifyDirectoryPermission(dirHandle, false);
    if (permitted) {
      try {
        let targetName = fileName;
        if (clashBehavior === 'skip') {
          try {
            await dirHandle.getFileHandle(fileName, { create: false });
            return { method: 'folder', savedName: fileName, skipped: true };
          } catch {
            // file doesn't exist, proceed to write
          }
        } else if (clashBehavior === 'rename' || clashBehavior === 'ask') {
          targetName = await resolveUniqueNameInDir(dirHandle, fileName);
        }
        const fileHandle = await dirHandle.getFileHandle(targetName, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { method: 'folder', savedName: targetName };
      } catch {
        // fallback below
      }
    }
  }

  triggerBlobDownload(blob, fileName);
  return { method: 'download', savedName: fileName };
}

export async function scanOutputDirectory(
  dirHandle: FileSystemDirectoryHandle | null,
): Promise<ScannedFolderFile[]> {
  if (!dirHandle) return [];
  const permitted = await verifyDirectoryPermission(dirHandle, false);
  if (!permitted) return [];

  const results: ScannedFolderFile[] = [];
  try {
    const iter = (
      dirHandle as FileSystemDirectoryHandle & {
        values: () => AsyncIterable<FileSystemHandle>;
      }
    ).values();

    for await (const entry of iter) {
      if (entry.kind === 'file' && /\.(mp4|webm|mov|m4v|mkv)$/i.test(entry.name)) {
        try {
          const file = await (entry as FileSystemFileHandle).getFile();
          results.push({
            file,
            fileName: entry.name,
            sizeBytes: file.size,
            lastModified: file.lastModified,
          });
        } catch {
          // skip unreadable file
        }
      }
    }
  } catch {
    return [];
  }

  return results;
}

export async function deleteFileInOutputDirectory(
  dirHandle: FileSystemDirectoryHandle | null,
  fileName: string,
): Promise<boolean> {
  if (!dirHandle) return false;
  const permitted = await verifyDirectoryPermission(dirHandle, false);
  if (!permitted) return false;
  try {
    await dirHandle.removeEntry(fileName);
    return true;
  } catch {
    return false;
  }
}

export async function renameFileInOutputDirectory(
  dirHandle: FileSystemDirectoryHandle | null,
  oldName: string,
  newName: string,
): Promise<boolean> {
  if (!dirHandle || oldName === newName) return false;
  const permitted = await verifyDirectoryPermission(dirHandle, false);
  if (!permitted) return false;
  try {
    const oldHandle = await dirHandle.getFileHandle(oldName, { create: false });
    const file = await oldHandle.getFile();
    const newHandle = await dirHandle.getFileHandle(newName, { create: true });
    const writable = await newHandle.createWritable();
    await writable.write(file);
    await writable.close();
    await dirHandle.removeEntry(oldName);
    return true;
  } catch {
    return false;
  }
}
