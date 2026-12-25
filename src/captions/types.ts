export type CaptionFontFamily =
  | 'Poppins'
  | 'Lato'
  | 'Barlow Condensed'
  | 'Anton'
  | 'Bebas Neue'
  | 'Archivo Black';

export interface CaptionFontDef {
  family: CaptionFontFamily;
  label: string;
  files: {
    regular: string;
    bold?: string;
    italic?: string;
    boldItalic?: string;
  };
  licenseFile: string;
  hasNativeBold: boolean;
  hasNativeItalic: boolean;
}

export const CAPTION_FONTS: CaptionFontDef[] = [
  {
    family: 'Poppins',
    label: 'Poppins',
    files: {
      regular: 'Poppins-Regular.ttf',
      bold: 'Poppins-Bold.ttf',
      italic: 'Poppins-Italic.ttf',
      boldItalic: 'Poppins-BoldItalic.ttf',
    },
    licenseFile: 'Poppins-OFL.txt',
    hasNativeBold: true,
    hasNativeItalic: true,
  },
  {
    family: 'Lato',
    label: 'Lato',
    files: {
      regular: 'Lato-Regular.ttf',
      bold: 'Lato-Bold.ttf',
      italic: 'Lato-Italic.ttf',
      boldItalic: 'Lato-BoldItalic.ttf',
    },
    licenseFile: 'Lato-OFL.txt',
    hasNativeBold: true,
    hasNativeItalic: true,
  },
  {
    family: 'Barlow Condensed',
    label: 'Barlow Condensed',
    files: {
      regular: 'BarlowCondensed-Regular.ttf',
      bold: 'BarlowCondensed-Bold.ttf',
      italic: 'BarlowCondensed-Italic.ttf',
      boldItalic: 'BarlowCondensed-BoldItalic.ttf',
    },
    licenseFile: 'BarlowCondensed-OFL.txt',
    hasNativeBold: true,
    hasNativeItalic: true,
  },
  {
    family: 'Anton',
    label: 'Anton',
    files: {
      regular: 'Anton-Regular.ttf',
    },
    licenseFile: 'Anton-OFL.txt',
    hasNativeBold: false,
    hasNativeItalic: false,
  },
  {
    family: 'Bebas Neue',
    label: 'Bebas Neue',
    files: {
      regular: 'BebasNeue-Regular.ttf',
    },
    licenseFile: 'BebasNeue-OFL.txt',
    hasNativeBold: false,
    hasNativeItalic: false,
  },
  {
    family: 'Archivo Black',
    label: 'Archivo Black',
    files: {
      regular: 'ArchivoBlack-Regular.ttf',
    },
    licenseFile: 'ArchivoBlack-OFL.txt',
    hasNativeBold: false,
    hasNativeItalic: false,
  },
];

export type TitleAnimation = 'none' | 'fade' | 'pop' | 'slide-up' | 'bounce';

export type CaptionAnimation =
  | TitleAnimation
  | 'word-highlight'
  | 'karaoke'
  | 'word-by-word';

export type CaptionAlignment = 'left' | 'center' | 'right';

export interface CaptionWord {
  text: string;
  start: number;
  end: number;
}

export interface CaptionCue {
  id: string;
  start: number;
  end: number;
  text: string;
  words?: CaptionWord[];
}

export interface BaseTextStyle {
  fontFamily: CaptionFontFamily;
  /** Logical font size at 1080px video height (scaled proportionally for any resolution). */
  fontSize: number;
  bold: boolean;
  italic: boolean;
  uppercase: boolean;
  textColor: string;
  outlineColor: string;
  outlineWidth: number;
  shadowDepth: number;
  bgBoxEnabled: boolean;
  bgBoxColor: string;
  /** 0..100 opacity percentage for background box. */
  bgBoxOpacity: number;
  alignment: CaptionAlignment;
  /** Horizontal position as percentage of video width (0..100). */
  posX: number;
  /** Vertical position as percentage of video height (0..100). */
  posY: number;
  animationSpeed: number;
}

export interface CaptionStyle extends BaseTextStyle {
  highlightColor: string;
  /** Maximum words shown in a caption event (1..8). */
  wordsPerCaption: number;
  /** Maximum caption width as percentage of video width (30..96). */
  lineWidthPercent: number;
  animation: CaptionAnimation;
}

export interface TitleStyle extends BaseTextStyle {
  animation: TitleAnimation;
}

export interface TitleOverlay {
  id: string;
  text: string;
  wholeClip: boolean;
  start: number;
  end: number;
  style: TitleStyle;
}

export interface CaptionPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  style: CaptionStyle;
}

export interface CachedTranscript {
  cacheKey: string;
  filePath: string;
  fileName: string;
  language: 'auto' | 'en';
  cues: CaptionCue[];
  createdAt: number;
  durationSeconds?: number;
}

export interface CaptionEditorTranscribeRequest {
  jobId: string;
  filePath: string;
  language: 'auto' | 'en';
  forceRetranscribe?: boolean;
}

export interface CaptionEditorProgressEvent {
  jobId: string;
  kind: 'transcribe' | 'export';
  progress: number;
  stage: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  error?: string;
}

export interface CaptionEditorTranscribeResult {
  ok: boolean;
  cancelled?: boolean;
  fromCache?: boolean;
  cues: CaptionCue[];
  rawJsonPath?: string;
  error?: string;
}

export type BrandCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export interface BrandLogoOverlay {
  enabled: boolean;
  /** Copied file path inside app data caption-logos/ folder. */
  logoPath?: string;
  logoFileName?: string;
  /** Optional browser preview fallback data URL when outside Electron. */
  logoDataUrl?: string;
  /** Intrinsic width / height ratio of the logo image. */
  aspectRatio?: number;
  /** Horizontal center position as percentage of video width (0..100). */
  posX: number;
  /** Vertical center position as percentage of video height (0..100). */
  posY: number;
  /** Logo width as percentage of video width (4..60). */
  sizePercent: number;
  /** Opacity percentage (0..100). */
  opacity: number;
  /** Corner snap margin percentage (0..25). */
  marginPercent: number;
  wholeClip: boolean;
  start: number;
  end: number;
}

export interface BrandTextWatermark {
  enabled: boolean;
  text: string;
  fontFamily: CaptionFontFamily;
  color: string;
  /** Horizontal center position as percentage of video width (0..100). */
  posX: number;
  /** Vertical center position as percentage of video height (0..100). */
  posY: number;
  /** Text size as percentage of video height (1..15). */
  sizePercent: number;
  /** Opacity percentage (0..100). */
  opacity: number;
  /** Corner snap margin percentage (0..25). */
  marginPercent: number;
  wholeClip: boolean;
  start: number;
  end: number;
}

export interface BrandingConfig {
  logo: BrandLogoOverlay;
  watermark: BrandTextWatermark;
}

export interface BrandPreset {
  id: string;
  name: string;
  branding: BrandingConfig;
}

export interface CaptionEditorExportRequest {
  jobId: string;
  inputPath: string;
  outputDir: string;
  assContent: string;
  outputBaseName?: string;
  logoOverlay?: BrandLogoOverlay;
  /** When set, writes to a temp file and atomically replaces this path only after FFmpeg succeeds. */
  replaceOutputPath?: string;
}

export interface CaptionEditorExportResult {
  ok: boolean;
  cancelled?: boolean;
  outputPath?: string;
  fileName?: string;
  sizeBytes?: number;
  durationSeconds?: number;
  width?: number;
  height?: number;
  encoderUsed?: string;
  retriedOnCpu?: boolean;
  error?: string;
}

export type BulkClipStatus = 'waiting' | 'transcribing' | 'ready' | 'approved' | 'failed';

export interface BulkCaptionClip {
  id: string;
  filePath: string;
  fileName: string;
  width: number;
  height: number;
  durationSeconds: number;
  status: BulkClipStatus;
  progress: number;
  stage?: string;
  error?: string;
  cues: CaptionCue[];
  titles: TitleOverlay[];
  style: CaptionStyle;
  branding: BrandingConfig;
  fromCache?: boolean;
  customPositions: boolean;
  customStyle: boolean;
  exportedPath?: string;
  exportError?: string;
}

export interface BulkBatchState {
  version: 1;
  selectedClipId: string | null;
  language: 'auto' | 'en';
  defaultCaptionPresetId: string | null;
  defaultBrandPresetId: string | null;
  clips: BulkCaptionClip[];
  updatedAt: number;
}

export interface CaptionProject {
  version: 1;
  clipId: string;
  cleanCopyPath?: string;
  cleanCopySizeBytes?: number;
  cleanCopyCreatedAt?: number;
  cleanCopyDeleted?: boolean;
  captionedPath?: string;
  cues: CaptionCue[];
  titles: TitleOverlay[];
  style: CaptionStyle;
  branding: BrandingConfig;
  captionsEnabled: boolean;
  titlesEnabled: boolean;
  width: number;
  height: number;
  durationSeconds: number;
  language: 'auto' | 'en';
  fromCache?: boolean;
  captionPresetId?: string | null;
  brandPresetId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CleanCopiesStats {
  totalBytes: number;
  count: number;
  files: Array<{
    filePath: string;
    sizeBytes: number;
    mtimeMs: number;
  }>;
}

