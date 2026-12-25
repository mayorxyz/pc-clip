import { CaptionPreset, CaptionStyle, TitleOverlay, TitleStyle } from './types';

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontFamily: 'Poppins',
  fontSize: 64,
  bold: true,
  italic: false,
  uppercase: false,
  textColor: '#FFFFFF',
  highlightColor: '#F26B35',
  outlineColor: '#111110',
  outlineWidth: 4,
  shadowDepth: 2,
  bgBoxEnabled: false,
  bgBoxColor: '#111110',
  bgBoxOpacity: 75,
  alignment: 'center',
  wordsPerCaption: 5,
  lineWidthPercent: 80,
  posX: 50,
  posY: 82,
  animation: 'fade',
  animationSpeed: 1,
};

export const BUILT_IN_CAPTION_PRESETS: CaptionPreset[] = [
  {
    id: 'builtin_clean',
    name: 'Clean',
    builtIn: true,
    style: {
      ...DEFAULT_CAPTION_STYLE,
      fontFamily: 'Lato',
      fontSize: 58,
      bold: true,
      italic: false,
      uppercase: false,
      textColor: '#FFFFFF',
      highlightColor: '#F26B35',
      outlineColor: '#111110',
      outlineWidth: 3,
      shadowDepth: 2,
      bgBoxEnabled: false,
      wordsPerCaption: 6,
      lineWidthPercent: 82,
      posX: 50,
      posY: 84,
      animation: 'fade',
      animationSpeed: 1,
    },
  },
  {
    id: 'builtin_bold_highlight',
    name: 'Bold Highlight',
    builtIn: true,
    style: {
      ...DEFAULT_CAPTION_STYLE,
      fontFamily: 'Archivo Black',
      fontSize: 68,
      bold: true,
      italic: false,
      uppercase: true,
      textColor: '#FFFFFF',
      highlightColor: '#FFD60A',
      outlineColor: '#0A0A0A',
      outlineWidth: 6,
      shadowDepth: 3,
      bgBoxEnabled: false,
      wordsPerCaption: 3,
      lineWidthPercent: 80,
      posX: 50,
      posY: 78,
      animation: 'word-highlight',
      animationSpeed: 1,
    },
  },
  {
    id: 'builtin_pop',
    name: 'Pop',
    builtIn: true,
    style: {
      ...DEFAULT_CAPTION_STYLE,
      fontFamily: 'Poppins',
      fontSize: 70,
      bold: true,
      italic: false,
      uppercase: true,
      textColor: '#FFFFFF',
      highlightColor: '#F26B35',
      outlineColor: '#141414',
      outlineWidth: 5,
      shadowDepth: 2,
      bgBoxEnabled: false,
      wordsPerCaption: 3,
      lineWidthPercent: 78,
      posX: 50,
      posY: 76,
      animation: 'pop',
      animationSpeed: 1.15,
    },
  },
  {
    id: 'builtin_karaoke',
    name: 'Karaoke',
    builtIn: true,
    style: {
      ...DEFAULT_CAPTION_STYLE,
      fontFamily: 'Barlow Condensed',
      fontSize: 74,
      bold: true,
      italic: false,
      uppercase: true,
      textColor: '#FFFFFF',
      highlightColor: '#F26B35',
      outlineColor: '#0E0E0D',
      outlineWidth: 5,
      shadowDepth: 2,
      bgBoxEnabled: false,
      wordsPerCaption: 4,
      lineWidthPercent: 84,
      posX: 50,
      posY: 80,
      animation: 'karaoke',
      animationSpeed: 1,
    },
  },
  {
    id: 'builtin_boxed',
    name: 'Boxed',
    builtIn: true,
    style: {
      ...DEFAULT_CAPTION_STYLE,
      fontFamily: 'Poppins',
      fontSize: 56,
      bold: true,
      italic: false,
      uppercase: false,
      textColor: '#FFFFFF',
      highlightColor: '#F26B35',
      outlineColor: '#111110',
      outlineWidth: 8,
      shadowDepth: 0,
      bgBoxEnabled: true,
      bgBoxColor: '#141414',
      bgBoxOpacity: 82,
      wordsPerCaption: 5,
      lineWidthPercent: 78,
      posX: 50,
      posY: 83,
      animation: 'slide-up',
      animationSpeed: 1,
    },
  },
];

export const DEFAULT_TITLE_STYLE: TitleStyle = {
  fontFamily: 'Bebas Neue',
  fontSize: 82,
  bold: true,
  italic: false,
  uppercase: true,
  textColor: '#FFFFFF',
  outlineColor: '#111110',
  outlineWidth: 4,
  shadowDepth: 2,
  bgBoxEnabled: false,
  bgBoxColor: '#141414',
  bgBoxOpacity: 75,
  alignment: 'center',
  posX: 50,
  posY: 16,
  animation: 'fade',
  animationSpeed: 1,
};

export function createTitleOverlay(durationSeconds = 10, index = 1): TitleOverlay {
  const safeDur = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 10;
  return {
    id: `title_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    text: index === 1 ? 'Your title here' : `Title ${index}`,
    wholeClip: true,
    start: 0,
    end: Math.min(safeDur, 5),
    style: {
      ...DEFAULT_TITLE_STYLE,
      posY: Math.min(85, 16 + ((index - 1) % 3) * 10),
    },
  };
}

const USER_PRESETS_STORAGE_KEY = 'clipper_caption_presets_v1';

export async function loadUserCaptionPresets(): Promise<CaptionPreset[]> {
  if (typeof window !== 'undefined' && window.clipperDesktop?.captionEditor) {
    try {
      const list = await window.clipperDesktop.captionEditor.loadPresets();
      if (Array.isArray(list)) {
        return list.filter((p) => p && typeof p.id === 'string' && p.style);
      }
    } catch {
      // Fallback to localStorage
    }
  }
  try {
    const raw = localStorage.getItem(USER_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveUserCaptionPresets(presets: CaptionPreset[]): Promise<void> {
  const clean = presets.filter((p) => !p.builtIn);
  try {
    localStorage.setItem(USER_PRESETS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore quota errors
  }
  if (typeof window !== 'undefined' && window.clipperDesktop?.captionEditor) {
    try {
      await window.clipperDesktop.captionEditor.savePresets(clean);
    } catch {
      // Ignore write error
    }
  }
}
