export type HardwareAccelSetting = 'auto' | 'cpu';
export type VerifiedEncoderName = 'h264_nvenc' | 'h264_qsv' | 'h264_amf' | 'libx264';

export interface EncoderProbeResult {
  preferred: VerifiedEncoderName;
  available: VerifiedEncoderName[];
  tested: Array<{
    encoder: VerifiedEncoderName;
    ok: boolean;
    reason?: string;
  }>;
  ffmpegVersion: string;
  isNewFfmpeg: boolean;
  supportsFpsMode: boolean;
  supportsZscaleTonemap: boolean;
  licensePath?: string;
}

export interface DesktopProbeResult {
  fileName: string;
  filePath: string;
  sizeBytes: number;
  lastModified: number;
  mimeType: string;
  duration: number;
  width: number;
  height: number;
  codedWidth: number;
  codedHeight: number;
  fps: number;
  isVfr: boolean;
  hasAudio: boolean;
  codec?: string;
  pixelFormat?: string;
  rotation: 0 | 90 | 180 | 270;
  colorTransfer?: string;
  colorPrimaries?: string;
  colorSpace?: string;
  isHdr: boolean;
  audioCodec?: string;
  audioSampleRate?: number;
  audioChannels?: number;
  browserPlayable: boolean;
  readable: boolean;
  warning?: string;
  error?: string;
}

export interface DesktopJobPart {
  sourcePath: string;
  start: number;
  end: number;
  width?: number;
  height?: number;
  rotation?: 0 | 90 | 180 | 270;
  fps?: number;
  hasAudio?: boolean;
  isHdr?: boolean;
  isVfr?: boolean;
}

export interface DesktopCutJobPayload {
  id: string;
  sourcePath: string;
  outputDir: string;
  outputName: string;
  clashBehavior: 'skip' | 'ask' | 'rename';
  resolvedFinalPath?: string;
  segments: Array<{ start: number; end: number }>;
  parts?: DesktopJobPart[];
  mode: 'fast' | 'exact';
  forcedExactReason?: string;
  targetWidth: number;
  targetHeight: number;
  filterGraph: string | null;
  fitMode: 'none' | 'scale' | 'blur-pad' | 'crop-fill' | 'letterbox';
  cropAlign: string;
  letterboxColor: string;
  crf: number;
  encoderPreset: 'ultrafast' | 'superfast' | 'veryfast' | 'fast' | 'medium';
  fps: 'keep' | 24 | 30 | 60;
  audioMode: 'keep' | 'mute';
  audioBitrate: '96k' | '128k' | '192k' | '320k';
  hardwareAcceleration: HardwareAccelSetting;
  sourceHasAudio: boolean;
  sourceIsHdr: boolean;
  sourceIsVfr: boolean;
  sourceWidth?: number;
  sourceHeight?: number;
  sourceFps?: number;
}

export interface DesktopJobProgress {
  jobId: string;
  progress: number;
  stage: string;
  detail?: string;
  step: 'reading' | 'cutting' | 'encoding' | 'saving';
  encoderUsed?: string;
}

export interface DesktopJobResult {
  fileName: string;
  outputPath: string;
  sizeBytes: number;
  durationSeconds: number;
  width: number;
  height: number;
  encoderUsed: string;
  retriedOnCpu?: boolean;
}

export interface ProxyProgressEvent {
  sourcePath: string;
  progress: number;
  status: 'building' | 'ready' | 'cancelled' | 'error';
  proxyPath?: string;
  mediaUrl?: string;
  error?: string;
}

export interface DiskSpaceCheckResult {
  ok: boolean;
  freeBytes: number;
  requiredBytes: number;
  driveLabel: string;
  reason?: string;
}

export interface ScannedDiskFile {
  filePath: string;
  fileName: string;
  relativePath: string;
  folderName: string;
  sizeBytes: number;
  lastModified: number;
}

export type AudioFormatPreset = 'ai' | 'high';

export type AudioItemStatus =
  | 'queued'
  | 'running'
  | 'done'
  | 'skipped'
  | 'failed'
  | 'cancelled';

export interface AudioExtractRequest {
  jobId: string;
  inputPaths: string[];
  outputDir: string;
  format: AudioFormatPreset;
  splitMinutes?: number | null;
}

export interface AudioProgressEvent {
  jobId: string;
  filePath: string;
  fileName: string;
  index: number;
  total: number;
  status: AudioItemStatus;
  progress: number;
  stage: string;
  outputPaths?: string[];
  error?: string;
  reason?: string;
  durationSeconds?: number;
  sizeBytes?: number;
  partCount?: number;
}

export interface AudioItemResult {
  filePath: string;
  fileName: string;
  status: AudioItemStatus;
  outputPaths: string[];
  error?: string;
  reason?: string;
  durationSeconds?: number;
  sizeBytes?: number;
}

export interface AudioExtractResult {
  jobId: string;
  cancelled: boolean;
  items: AudioItemResult[];
}

export type CaptionLanguage = 'auto' | 'en';

export interface CaptionExtractRequest {
  jobId: string;
  inputPaths: string[];
  outputDir: string;
  language: CaptionLanguage;
}

export interface CaptionProgressEvent {
  jobId: string;
  filePath: string;
  fileName: string;
  index: number;
  total: number;
  status: AudioItemStatus;
  progress: number;
  stage: string;
  outputPaths?: string[];
  srtPath?: string;
  txtPath?: string;
  jsonPath?: string;
  error?: string;
  reason?: string;
  durationSeconds?: number;
  sizeBytes?: number;
}

export interface CaptionItemResult {
  filePath: string;
  fileName: string;
  status: AudioItemStatus;
  outputPaths: string[];
  srtPath?: string;
  txtPath?: string;
  jsonPath?: string;
  error?: string;
  reason?: string;
  durationSeconds?: number;
  sizeBytes?: number;
}

export interface CaptionExtractResult {
  jobId: string;
  cancelled: boolean;
  items: CaptionItemResult[];
}
