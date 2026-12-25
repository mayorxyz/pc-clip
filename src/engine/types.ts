import { RatioId } from '../utils/configLoader';
import { CropAlign, FitModeSetting } from './fitMode';

export type CutModeSetting = 'auto' | 'fast' | 'exact';
export type ResolvedCutMode = 'fast' | 'exact';
export type CutMode = ResolvedCutMode;

export type CutLayout = RatioId;

export type ResolutionPreset = 'highest' | '1080p' | '720p' | '480p' | 'custom';

export interface ResolutionSpec {
  preset: ResolutionPreset;
  width: number;
  height: number;
  customWidth?: number;
  customHeight?: number;
  upscaled?: boolean;
}

export interface CutModeDecision {
  mode: ResolvedCutMode;
  reason: string;
}

/**
 * Resolves Auto cut mode:
 * - Fast (stream copy) ONLY when the frame is unchanged:
 *   ratio === 'original' AND resolutionPreset === 'highest' AND fps === 'keep'
 * - Exact (re-encode) when ratio changes shape (including None scale+crop), resolution resizes, or custom FPS alters frames.
 */
export function resolveCutMode(
  requested: CutModeSetting,
  layout: CutLayout,
  fps: 'keep' | 24 | 30 | 60 = 'keep',
  fitMode: FitModeSetting = 'auto',
  resolutionPreset: ResolutionPreset = 'highest',
): CutModeDecision {
  if (requested === 'fast') {
    return {
      mode: 'fast',
      reason: 'Manual override: Fast stream copy',
    };
  }
  if (requested === 'exact') {
    return {
      mode: 'exact',
      reason: 'Manual override: Exact re-encode',
    };
  }

  const shapeUnchanged = layout === 'original';
  const resolutionUnchanged = resolutionPreset === 'highest';
  const fpsUnchanged = fps === 'keep';

  if (shapeUnchanged && resolutionUnchanged && fpsUnchanged) {
    return {
      mode: 'fast',
      reason: 'Auto: Fast (frame unchanged)',
    };
  }

  return {
    mode: 'exact',
    reason: !shapeUnchanged
      ? fitMode === 'none'
        ? `Auto: Exact (${layout} None crop requires re-encode)`
        : `Auto: Exact (${layout} ${fitMode} framing requires re-encode)`
      : !resolutionUnchanged
        ? `Auto: Exact (${resolutionPreset} resize requires re-encode)`
        : 'Auto: Exact (custom frame rate)',
  };
}

export function formatCutModeLabel(
  requested: CutModeSetting,
  resolved: ResolvedCutMode,
): string {
  if (requested === 'auto') {
    return resolved === 'fast' ? 'Auto: Fast' : 'Auto: Exact';
  }
  return requested === 'fast' ? 'Fast' : 'Exact';
}

export interface Segment {
  start: number;
  end: number;
}

export interface VideoProbeResult {
  fileName: string;
  filePath?: string;
  sizeBytes: number;
  mimeType: string;
  duration: number;
  width: number;
  height: number;
  codedWidth?: number;
  codedHeight?: number;
  fps?: number;
  isVfr?: boolean;
  isHdr?: boolean;
  colorTransfer?: string;
  hasAudio: boolean;
  codec?: string;
  pixelFormat?: string;
  rotation?: 0 | 90 | 180 | 270;
  audioCodec?: string;
  audioSampleRate?: number;
  audioChannels?: number;
  browserPlayable: boolean;
  readable: boolean;
  warning?: string;
  error?: string;
}

export interface CutJobMetadata {
  bucket?: string;
  caption?: string;
  description?: string;
  hashtags?: string;
  srt?: string;
  frame_method?: string;
  title?: string;
}

export interface VideoEncodeOptions {
  crf?: number;
  preset?: 'ultrafast' | 'superfast' | 'veryfast' | 'fast' | 'medium';
  fps?: 'keep' | 24 | 30 | 60;
}

export interface AudioEncodeOptions {
  mode?: 'keep' | 'mute';
  bitrate?: '96k' | '128k' | '192k' | '320k';
}

export interface CutPartSpec {
  sourceId: string;
  sourcePath: string;
  sourceFile?: File;
  sourceProbe?: VideoProbeResult;
  start: number;
  end: number;
}

export interface CutJobInput {
  id: string;
  sourceId: string;
  sourcePath: string;
  sourceFile?: File;
  sourceProbe?: VideoProbeResult;
  outputName: string;
  outputDir?: string;
  outputPath?: string;
  clashBehavior?: 'skip' | 'ask' | 'rename';
  hardwareAcceleration?: 'auto' | 'cpu';
  segments: Segment[];
  /** Ordered multi-source or same-source parts for merge/join exports */
  parts?: CutPartSpec[];
  mode: ResolvedCutMode;
  requestedMode?: CutModeSetting;
  forcedExactReason?: string;
  layout: CutLayout;
  fitMode?: FitModeSetting;
  cropAlign?: CropAlign;
  letterboxColor?: string;
  resolution?: ResolutionSpec;
  filterGraph?: string | null;
  videoOptions?: VideoEncodeOptions;
  audioOptions?: AudioEncodeOptions;
  metadata?: CutJobMetadata;
  addCaptions?: boolean;
  captionPresetId?: string | null;
  brandPresetId?: string | null;
}

export type CutStep = 'reading' | 'cutting' | 'encoding' | 'saving';

export interface CutProgress {
  progress: number; // 0..100
  stage: string;
  detail?: string;
  step?: CutStep;
  encoderUsed?: string;
}

export interface CutResult {
  blob?: Blob;
  fileName: string;
  outputPath: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number;
  width: number;
  height: number;
  encoderUsed?: string;
  retriedOnCpu?: boolean;
  simulated: boolean;
}

export class CutEngineError extends Error {
  readonly code:
    | 'UNSUPPORTED_FORMAT'
    | 'FILE_UNREADABLE'
    | 'FILE_EXISTS'
    | 'CANCELLED'
    | 'EXECUTION_FAILED'
    | 'DISK_WRITE_ERROR';

  constructor(
    message: string,
    code:
      | 'UNSUPPORTED_FORMAT'
      | 'FILE_UNREADABLE'
      | 'FILE_EXISTS'
      | 'CANCELLED'
      | 'EXECUTION_FAILED'
      | 'DISK_WRITE_ERROR',
  ) {
    super(message);
    this.name = 'CutEngineError';
    this.code = code;
  }
}

export interface CutEngine {
  readonly name: string;
  probe(source: File | string): Promise<VideoProbeResult>;
  openSource(sourceId: string, source: File | string): Promise<void>;
  closeSource(sourceId: string): Promise<void>;
  outputExists(outputPathOrName: string): Promise<boolean>;
  cut(job: CutJobInput, onProgress: (info: CutProgress) => void): Promise<CutResult>;
  cancel(jobId?: string): Promise<void> | void;
}
