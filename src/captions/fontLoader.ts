import { CAPTION_FONTS } from './types';

function resolveRelativeAssetUrl(relativePath: string): string {
  if (typeof document !== 'undefined' && document.baseURI) {
    return new URL(relativePath, document.baseURI).href;
  }
  return relativePath;
}

export function getBundledJassubAssets() {
  return {
    workerUrl: resolveRelativeAssetUrl('./jassub/worker.js'),
    wasmUrl: resolveRelativeAssetUrl('./jassub/jassub-worker.wasm'),
    modernWasmUrl: resolveRelativeAssetUrl('./jassub/jassub-worker-modern.wasm'),
    wasmWorkerUrl: resolveRelativeAssetUrl('./jassub/jassub-worker.js'),
    modernWasmWorkerUrl: resolveRelativeAssetUrl('./jassub/jassub-worker-modern.js'),
    defaultFontUrl: resolveRelativeAssetUrl('./fonts/Poppins-Regular.ttf'),
  };
}

export function getAllBundledCaptionFontUrls(): string[] {
  const urls: string[] = [];
  for (const font of CAPTION_FONTS) {
    urls.push(resolveRelativeAssetUrl(`./fonts/${font.files.regular}`));
    if (font.files.bold) urls.push(resolveRelativeAssetUrl(`./fonts/${font.files.bold}`));
    if (font.files.italic) urls.push(resolveRelativeAssetUrl(`./fonts/${font.files.italic}`));
    if (font.files.boldItalic) urls.push(resolveRelativeAssetUrl(`./fonts/${font.files.boldItalic}`));
  }
  return urls;
}

export function getAvailableFontsMap(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const font of CAPTION_FONTS) {
    const key = font.family.toLowerCase();
    const regularUrl = resolveRelativeAssetUrl(`./fonts/${font.files.regular}`);
    map[key] = regularUrl;
    map[`${key} regular`] = regularUrl;
    if (font.files.bold) {
      map[`${key} bold`] = resolveRelativeAssetUrl(`./fonts/${font.files.bold}`);
    }
    if (font.files.italic) {
      map[`${key} italic`] = resolveRelativeAssetUrl(`./fonts/${font.files.italic}`);
    }
    if (font.files.boldItalic) {
      map[`${key} bold italic`] = resolveRelativeAssetUrl(`./fonts/${font.files.boldItalic}`);
    }
  }
  return map;
}

let fontsRegisteredPromise: Promise<void> | null = null;

/**
 * Registers the 6 bundled SIL OFL font families via FontFace using document-relative
 * URLs so they resolve cleanly under both Vite dev HTTP and Electron file:// builds.
 */
export function ensureBundledCaptionFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') {
    return Promise.resolve();
  }
  if (fontsRegisteredPromise) return fontsRegisteredPromise;

  fontsRegisteredPromise = (async () => {
    const tasks: Promise<void>[] = [];
    for (const font of CAPTION_FONTS) {
      const entries: Array<{ file: string; weight: string; style: string }> = [];
      if (font.hasNativeBold || font.hasNativeItalic) {
        entries.push({ file: font.files.regular, weight: '400', style: 'normal' });
        if (font.files.bold) {
          entries.push({ file: font.files.bold, weight: '700', style: 'normal' });
        }
        if (font.files.italic) {
          entries.push({ file: font.files.italic, weight: '400', style: 'italic' });
        }
        if (font.files.boldItalic) {
          entries.push({ file: font.files.boldItalic, weight: '700', style: 'italic' });
        }
      } else {
        entries.push({ file: font.files.regular, weight: '400 700', style: 'normal' });
      }

      for (const entry of entries) {
        const url = resolveRelativeAssetUrl(`./fonts/${entry.file}`);
        tasks.push(
          (async () => {
            try {
              const face = new FontFace(font.family, `url("${url}")`, {
                weight: entry.weight,
                style: entry.style,
                display: 'swap',
              });
              const loaded = await face.load();
              document.fonts.add(loaded);
            } catch {
              // Keep silent if a single preview face fails; JASSUB still loads fonts directly.
            }
          })(),
        );
      }
    }
    await Promise.all(tasks);
  })();

  return fontsRegisteredPromise;
}
