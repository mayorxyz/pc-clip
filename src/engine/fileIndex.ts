export type SourceStatus = 'probing' | 'ready' | 'unreadable' | 'used';

export interface IndexedSourceFile {
  id: string;
  name: string;
  /** Full path or relative path from selected folder, e.g. "2026-Q4/Keynote/cam_a_01.mp4" */
  relativePath: string;
  folderName: string;
  sizeBytes: number;
  lastModified: number;
  /** Real local File when dropped/picked in browser; omitted for simulated desktop disk entries */
  file?: File;
  objectUrl?: string;
  /** Probed fields filled in gradually without blocking UI */
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  codec?: string;
  pixelFormat?: string;
  rotation?: 0 | 90 | 180 | 270;
  hasAudio?: boolean;
  audioCodec?: string;
  audioSampleRate?: number;
  audioChannels?: number;
  browserPlayable?: boolean;
  thumbnailUrl?: string;
  status: 'probing' | 'ready' | 'unreadable';
  errorReason?: string;
  /** Accent swatch for simulated desktop preview frame */
  previewHue?: number;
}

export interface ScanFolderOptions {
  folderName?: string;
  dirHandle?: FileSystemDirectoryHandle | null;
  includeSubfolders: boolean;
  /** Optional preset count for instant desktop prototype simulation (e.g. 12 or 2400) */
  simulateCount?: number;
}

export interface FileIndex {
  readonly name: string;
  scanFiles(files: File[]): Promise<IndexedSourceFile[]>;
  scanFolder(options: ScanFolderOptions): Promise<IndexedSourceFile[]>;
  loadSavedVideosFolder(
    folderPath: string,
    includeSubfolders?: boolean,
  ): Promise<IndexedSourceFile[]>;
  probeSourcesProgressive(
    sources: IndexedSourceFile[],
    onItemUpdate: (id: string, patch: Partial<IndexedSourceFile>) => void,
    onProgress?: (done: number, total: number) => void,
    signal?: AbortSignal,
  ): Promise<void>;
  getPlayableMediaUrl(source: IndexedSourceFile): Promise<string | null>;
}
