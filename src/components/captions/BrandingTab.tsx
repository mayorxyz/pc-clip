import {
  BookmarkPlus,
  Check,
  Edit3,
  ImagePlus,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import { ChangeEvent, useRef, useState } from 'react';
import {
  computeLogoCornerPoint,
  computeWatermarkCornerPoint,
} from '../../captions/branding';
import {
  BrandCorner,
  BrandingConfig,
  BrandPreset,
  CAPTION_FONTS,
  CaptionFontFamily,
} from '../../captions/types';
import { RangeSlider } from '../RangeSlider';
import Select from '../Select';

interface BrandingTabProps {
  branding: BrandingConfig;
  brandPresets: BrandPreset[];
  activeBrandPresetId: string | null;
  videoWidth: number;
  videoHeight: number;
  onChangeBranding: (next: BrandingConfig) => void;
  onApplyPreset: (preset: BrandPreset) => void;
  onSavePreset: (name: string) => Promise<void>;
  onRenamePreset: (id: string, name: string) => Promise<void>;
  onDeletePreset: (id: string) => Promise<void>;
  onNotify: (tone: 'info' | 'ok' | 'error', text: string) => void;
}

const CORNERS: Array<{ id: BrandCorner; label: string; title: string }> = [
  { id: 'top-left', label: 'TL', title: 'Snap to top-left corner' },
  { id: 'top-right', label: 'TR', title: 'Snap to top-right corner' },
  { id: 'bottom-left', label: 'BL', title: 'Snap to bottom-left corner' },
  { id: 'bottom-right', label: 'BR', title: 'Snap to bottom-right corner' },
];

function probeImageAspectRatio(src: string): Promise<number> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img.naturalWidth / img.naturalHeight);
      } else {
        resolve(1);
      }
    };
    img.onerror = () => resolve(1);
    img.src = src;
  });
}

export function BrandingTab({
  branding,
  brandPresets,
  activeBrandPresetId,
  videoWidth,
  videoHeight,
  onChangeBranding,
  onApplyPreset,
  onSavePreset,
  onRenamePreset,
  onDeletePreset,
  onNotify,
}: BrandingTabProps) {
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [savingPresetName, setSavingPresetName] = useState<string | null>(null);
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);
  const [renamePresetText, setRenamePresetText] = useState('');

  const { logo, watermark } = branding;

  const patchLogo = (partial: Partial<BrandingConfig['logo']>) => {
    onChangeBranding({
      ...branding,
      logo: { ...logo, ...partial },
    });
  };

  const patchWatermark = (partial: Partial<BrandingConfig['watermark']>) => {
    onChangeBranding({
      ...branding,
      watermark: { ...watermark, ...partial },
    });
  };

  const handleImportLogoClick = async () => {
    const bridge = window.clipperDesktop?.captionEditor;
    if (bridge?.importLogo) {
      const res = await bridge.importLogo();
      if (!res) return;
      if (res.error || !res.logoPath) {
        onNotify('error', res.error || 'Could not import logo.');
        return;
      }
      const mediaUrl = window.clipperDesktop!.files.getMediaUrl(res.logoPath);
      const ar = await probeImageAspectRatio(mediaUrl);
      const snapped = computeLogoCornerPoint({
        corner: 'top-right',
        marginPercent: logo.marginPercent,
        sizePercent: logo.sizePercent,
        aspectRatio: ar,
        videoWidth,
        videoHeight,
      });
      patchLogo({
        enabled: true,
        logoPath: res.logoPath,
        logoFileName: res.logoFileName || 'logo.png',
        logoDataUrl: undefined,
        aspectRatio: ar,
        posX: snapped.posX,
        posY: snapped.posY,
      });
      onNotify('ok', `Imported ${res.logoFileName || 'logo'} into app data.`);
      return;
    }
    logoInputRef.current?.click();
  };

  const handleBrowserLogoChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.(png|webp)$/i.test(file.name)) {
      onNotify('error', 'Please choose a PNG or WebP image file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      const ar = await probeImageAspectRatio(dataUrl);
      const snapped = computeLogoCornerPoint({
        corner: 'top-right',
        marginPercent: logo.marginPercent,
        sizePercent: logo.sizePercent,
        aspectRatio: ar,
        videoWidth,
        videoHeight,
      });
      patchLogo({
        enabled: true,
        logoPath: undefined,
        logoFileName: file.name,
        logoDataUrl: dataUrl,
        aspectRatio: ar,
        posX: snapped.posX,
        posY: snapped.posY,
      });
      onNotify('ok', `Loaded ${file.name} for preview.`);
    };
    reader.readAsDataURL(file);
  };

  const logoPreviewUrl =
    logo.logoPath && window.clipperDesktop
      ? window.clipperDesktop.files.getMediaUrl(logo.logoPath)
      : logo.logoDataUrl || '';

  const confirmSave = async () => {
    const trimmed = (savingPresetName || '').trim();
    if (!trimmed) return;
    await onSavePreset(trimmed);
    setSavingPresetName(null);
  };

  const commitRename = async (id: string) => {
    const trimmed = renamePresetText.trim();
    setRenamingPresetId(null);
    if (!trimmed) return;
    await onRenamePreset(id, trimmed);
  };

  return (
    <div className="space-y-5">
      <input
        ref={logoInputRef}
        type="file"
        accept=".png,.webp,image/png,image/webp"
        className="hidden"
        onChange={handleBrowserLogoChange}
      />

      {/* Brand Presets */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-[var(--text-primary)]">Brand presets</span>
          <button
            type="button"
            onClick={() => setSavingPresetName('')}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <BookmarkPlus className="h-3 w-3" aria-hidden="true" />
            <span>Save preset</span>
          </button>
        </div>

        {savingPresetName !== null && (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              value={savingPresetName}
              onChange={(e) => setSavingPresetName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') confirmSave();
                if (e.key === 'Escape') setSavingPresetName(null);
              }}
              placeholder="Brand preset name…"
              className="min-h-[34px] flex-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)]"
            />
            <button
              type="button"
              onClick={confirmSave}
              aria-label="Confirm save brand preset"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setSavingPresetName(null)}
              aria-label="Cancel save brand preset"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border-hairline)] text-[var(--text-secondary)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {brandPresets.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2.5 text-[11px] text-[var(--text-muted)]">
            No saved brand presets yet.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {brandPresets.map((preset) => {
              const active = activeBrandPresetId === preset.id;
              const isRenaming = renamingPresetId === preset.id;
              return (
                <div
                  key={preset.id}
                  className={`flex items-center justify-between gap-1 rounded-xl border px-2.5 py-1.5 transition-colors ${
                    active
                      ? 'border-[#F26B35] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-input)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  {isRenaming ? (
                    <input
                      type="text"
                      autoFocus
                      value={renamePresetText}
                      onChange={(e) => setRenamePresetText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(preset.id);
                        if (e.key === 'Escape') setRenamingPresetId(null);
                      }}
                      onBlur={() => commitRename(preset.id)}
                      className="w-full bg-transparent text-xs font-semibold text-[var(--text-primary)] outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => onApplyPreset(preset)}
                      className="min-w-0 flex-1 truncate text-left text-xs font-semibold text-[var(--text-primary)]"
                    >
                      {preset.name}
                    </button>
                  )}

                  {!isRenaming && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingPresetId(preset.id);
                          setRenamePresetText(preset.name);
                        }}
                        aria-label={`Rename ${preset.name}`}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <Edit3 className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeletePreset(preset.id)}
                        aria-label={`Delete ${preset.name}`}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--status-err-text)]"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Logo Overlay */}
      <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
        <label className="flex cursor-pointer items-center justify-between text-xs font-bold text-[var(--text-primary)]">
          <span className="inline-flex items-center gap-1.5">
            <ImagePlus className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
            <span>Logo overlay (PNG / WebP)</span>
          </span>
          <input
            type="checkbox"
            checked={logo.enabled}
            onChange={(e) => patchLogo({ enabled: e.target.checked })}
            className="h-4 w-4 accent-[#F26B35]"
          />
        </label>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleImportLogoClick}
            className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{logoPreviewUrl ? 'Replace logo' : 'Import logo'}</span>
          </button>
          {logoPreviewUrl && (
            <button
              type="button"
              onClick={() =>
                patchLogo({
                  enabled: false,
                  logoPath: undefined,
                  logoDataUrl: undefined,
                  logoFileName: undefined,
                })
              }
              aria-label="Remove logo"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--status-err-text)]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {logoPreviewUrl && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-2">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[repeating-conic-gradient(#333_0%_25%,#222_0%_50%)] bg-[length:10px_10px] p-1">
              <img
                src={logoPreviewUrl}
                alt={logo.logoFileName || 'Brand logo'}
                className="max-h-full max-w-full object-contain"
              />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                {logo.logoFileName || 'Logo'}
              </p>
              <p className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                {logo.posX.toFixed(1)}%, {logo.posY.toFixed(1)}% · {logo.sizePercent}% wide
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">Size</span>
              <span className="font-mono-tabular text-[var(--text-primary)]">{logo.sizePercent}%</span>
            </div>
            <RangeSlider
              min={4}
              max={60}
              step={1}
              value={logo.sizePercent}
              onChange={(v) => patchLogo({ sizePercent: v })}
              ariaLabel="Logo width percentage"
              size="sm"
            />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">Opacity</span>
              <span className="font-mono-tabular text-[var(--text-primary)]">{logo.opacity}%</span>
            </div>
            <RangeSlider
              min={5}
              max={100}
              step={5}
              value={logo.opacity}
              onChange={(v) => patchLogo({ opacity: v })}
              ariaLabel="Logo opacity percentage"
              size="sm"
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <span className="font-semibold text-[var(--text-secondary)]">Corner margin</span>
            <span className="font-mono-tabular text-[var(--text-primary)]">{logo.marginPercent}%</span>
          </div>
          <RangeSlider
            min={0}
            max={25}
            step={1}
            value={logo.marginPercent}
            onChange={(v) => patchLogo({ marginPercent: v })}
            ariaLabel="Logo corner margin percentage"
            size="sm"
          />
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {CORNERS.map((c) => (
            <button
              key={c.id}
              type="button"
              title={c.title}
              onClick={() => {
                const pt = computeLogoCornerPoint({
                  corner: c.id,
                  marginPercent: logo.marginPercent,
                  sizePercent: logo.sizePercent,
                  aspectRatio: logo.aspectRatio,
                  videoWidth,
                  videoHeight,
                });
                patchLogo({ posX: pt.posX, posY: pt.posY });
              }}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              {c.label}
            </button>
          ))}
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)]">
          <span>Whole clip</span>
          <input
            type="checkbox"
            checked={logo.wholeClip}
            onChange={(e) => patchLogo({ wholeClip: e.target.checked })}
            className="h-4 w-4 accent-[#F26B35]"
          />
        </label>

        {!logo.wholeClip && (
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">Start (s)</span>
              <input
                type="number"
                min={0}
                step={0.1}
                value={Number(logo.start.toFixed(2))}
                onChange={(e) =>
                  patchLogo({ start: Math.max(0, parseFloat(e.target.value) || 0) })
                }
                className="font-mono-tabular w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">End (s)</span>
              <input
                type="number"
                min={0.1}
                step={0.1}
                value={Number(logo.end.toFixed(2))}
                onChange={(e) =>
                  patchLogo({
                    end: Math.max(logo.start + 0.1, parseFloat(e.target.value) || logo.start + 1),
                  })
                }
                className="font-mono-tabular w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </label>
          </div>
        )}
      </div>

      {/* Text Watermark Overlay */}
      <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
        <label className="flex cursor-pointer items-center justify-between text-xs font-bold text-[var(--text-primary)]">
          <span className="inline-flex items-center gap-1.5">
            <Type className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
            <span>Text watermark</span>
          </span>
          <input
            type="checkbox"
            checked={watermark.enabled}
            onChange={(e) => patchWatermark({ enabled: e.target.checked })}
            className="h-4 w-4 accent-[#F26B35]"
          />
        </label>

        <input
          type="text"
          value={watermark.text}
          onChange={(e) => patchWatermark({ text: e.target.value })}
          placeholder="@yourchannel"
          aria-label="Watermark text"
          className="min-h-[36px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)]"
        />

        <div className="grid grid-cols-[1fr_auto] items-center gap-2">
          <Select
            value={watermark.fontFamily}
            onChange={(e) =>
              patchWatermark({ fontFamily: e.target.value as CaptionFontFamily })
            }
            aria-label="Watermark font"
            className="min-h-[36px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
          >
            {CAPTION_FONTS.map((f) => (
              <option key={f.family} value={f.family}>
                {f.label}
              </option>
            ))}
          </Select>

          <input
            type="color"
            value={watermark.color}
            onChange={(e) => patchWatermark({ color: e.target.value })}
            aria-label="Watermark colour"
            className="h-9 w-10 cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-transparent p-0"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">Size</span>
              <span className="font-mono-tabular text-[var(--text-primary)]">
                {watermark.sizePercent.toFixed(1)}%
              </span>
            </div>
            <RangeSlider
              min={1}
              max={15}
              step={0.5}
              value={watermark.sizePercent}
              onChange={(v) => patchWatermark({ sizePercent: v })}
              ariaLabel="Watermark size percentage"
              size="sm"
            />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">Opacity</span>
              <span className="font-mono-tabular text-[var(--text-primary)]">{watermark.opacity}%</span>
            </div>
            <RangeSlider
              min={5}
              max={100}
              step={5}
              value={watermark.opacity}
              onChange={(v) => patchWatermark({ opacity: v })}
              ariaLabel="Watermark opacity percentage"
              size="sm"
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex justify-between text-xs">
            <span className="font-semibold text-[var(--text-secondary)]">Corner margin</span>
            <span className="font-mono-tabular text-[var(--text-primary)]">{watermark.marginPercent}%</span>
          </div>
          <RangeSlider
            min={0}
            max={25}
            step={1}
            value={watermark.marginPercent}
            onChange={(v) => patchWatermark({ marginPercent: v })}
            ariaLabel="Watermark corner margin percentage"
            size="sm"
          />
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {CORNERS.map((c) => (
            <button
              key={c.id}
              type="button"
              title={c.title}
              onClick={() => {
                const pt = computeWatermarkCornerPoint({
                  corner: c.id,
                  marginPercent: watermark.marginPercent,
                  sizePercent: watermark.sizePercent,
                  text: watermark.text,
                  videoWidth,
                  videoHeight,
                });
                patchWatermark({ posX: pt.posX, posY: pt.posY });
              }}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-input)] py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              {c.label}
            </button>
          ))}
        </div>

        <p className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
          Position: {watermark.posX.toFixed(1)}%, {watermark.posY.toFixed(1)}%
        </p>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)]">
          <span>Whole clip</span>
          <input
            type="checkbox"
            checked={watermark.wholeClip}
            onChange={(e) => patchWatermark({ wholeClip: e.target.checked })}
            className="h-4 w-4 accent-[#F26B35]"
          />
        </label>

        {!watermark.wholeClip && (
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">Start (s)</span>
              <input
                type="number"
                min={0}
                step={0.1}
                value={Number(watermark.start.toFixed(2))}
                onChange={(e) =>
                  patchWatermark({ start: Math.max(0, parseFloat(e.target.value) || 0) })
                }
                className="font-mono-tabular w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-[var(--text-secondary)]">End (s)</span>
              <input
                type="number"
                min={0.1}
                step={0.1}
                value={Number(watermark.end.toFixed(2))}
                onChange={(e) =>
                  patchWatermark({
                    end: Math.max(
                      watermark.start + 0.1,
                      parseFloat(e.target.value) || watermark.start + 1,
                    ),
                  })
                }
                className="font-mono-tabular w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </label>
          </div>
        )}
      </div>
    </div>
  );
}
