export type SourceStatus = 'probing' | 'ready' | 'unreadable' | 'used';

export interface IndexedSourceFile {
  id: string;
  name: string;
  /** Full disk path (Electron) or relative path from dropped folder */
  relativePath: string;
  folderName: string;
  sizeBytes: number;
  lastModified: number;
  /** Real local File when dropped/picked in browser preview; optional in Electron disk mode */
  file?: File;
  objectUrl?: string;
  /** Playable proxy URL when source container/codec requires transcoding for preview */
  proxyUrl?: string;
  proxyStatus?: 'idle' | 'building' | 'ready' | 'cancelled' | 'error';
  proxyProgress?: number;
  proxyError?: string;
  /** Probed fields filled in gradually without blocking UI */
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  isVfr?: boolean;
  isHdr?: boolean;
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
  missing?: boolean;
}

export interface ScanFolderOptions {
  folderPath?: string;
  folderName?: string;
  dirHandle?: FileSystemDirectoryHandle | null;
  includeSubfolders: boolean;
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
