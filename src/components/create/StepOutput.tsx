import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Film,
  Layers,
  Subtitles,
} from 'lucide-react';
import { useState } from 'react';
import type { BrandPreset, CaptionPreset } from '../../captions/types';
import {
  CropAlign,
  CutLayout,
  CutModeSetting,
  describeNoneCrop,
  FitModeSetting,
  formatCutModeLabel,
  formatFitLabel,
  ResolutionPreset,
  resolveCutMode,
  resolveFitMode,
} from '../../engine';
import { SourceVideo } from '../../types/app';
import { RATIOS, resolveTargetDimensions } from '../../utils/configLoader';
import { MixedSpecInspection } from '../../utils/cutGenerators';
import { EditableCut, JoinedClipDraft } from '../../utils/cutsParser';
import { SavedClipRecord } from '../../utils/storage';
import { formatDurationHuman } from '../../utils/time';
import { LayoutOptionCards } from '../LayoutOptionCards';
import { RatioLivePreview } from '../RatioLivePreview';
import Select from '../Select';
import { EvaluatedCutItem } from './StepCuts';

export type ApplyScope = 'all' | 'selected';

export interface EvaluatedOutputItem extends EvaluatedCutItem {
  fitResolved: ReturnType<typeof resolveFitMode>['mode'];
  modeResolved: ReturnType<typeof resolveCutMode>['mode'];
  dims: ReturnType<typeof resolveTargetDimensions>;
}

export interface CompiledOutputItem {
  id: string;
  kind: 'cut' | 'merged-reel' | 'joined';
  name: string;
  resolvedOutputName: string;
  autoRenamedFrom?: string;
  source: SourceVideo | null;
  sourceSummary: string;
  partsCount: number;
  totalDuration: number;
  valid: boolean;
  errors: string[];
  layout: CutLayout;
  fitMode: FitModeSetting;
  cropAlign: CropAlign;
  letterboxColor: string;
  resolutionPreset: ResolutionPreset;
  customWidth?: number;
  customHeight?: number;
  mode: CutModeSetting;
  fitResolved: ReturnType<typeof resolveFitMode>['mode'];
  modeResolved: ReturnType<typeof resolveCutMode>['mode'];
  dims: ReturnType<typeof resolveTargetDimensions>;
  specInspection?: MixedSpecInspection;
  forcedExactReason?: string;
  requiresExplicitRatioAndRes?: boolean;
  overlapWarnings?: string[];
}

interface StepOutputProps {
  compiledOutputs: CompiledOutputItem[];
  outputCombineMode: 'separate' | 'merge';
  selectedCutIds: string[];
  onToggleCutSelection: (id: string) => void;
  applyScope: ApplyScope;
  onChangeApplyScope: (scope: ApplyScope) => void;
  batchLayout: CutLayout;
  batchFitMode: FitModeSetting;
  batchCropAlign: CropAlign;
  batchLetterboxColor: string;
  batchResolution: ResolutionPreset;
  batchCustomWidth: number;
  batchCustomHeight: number;
  batchMode: CutModeSetting;
  fpsSetting: 'keep' | 24 | 30 | 60;
  overlapWarningCount: number;
  onApplyLayout: (layout: CutLayout) => void;
  onApplyFitMode: (fit: FitModeSetting) => void;
  onApplyCropAlign: (align: CropAlign) => void;
  onApplyLetterboxColor: (color: string) => void;
  onApplyResolution: (preset: ResolutionPreset, customW?: number, customH?: number) => void;
  onApplyCutMode: (mode: CutModeSetting) => void;
  onQuickFixMixedDims: () => void;
  onUpdateCutOverride: (cutId: string, patch: Partial<EditableCut>) => void;
  onUpdateJoinedOverride: (clipId: string, patch: Partial<JoinedClipDraft>) => void;
  onUpdateMergedReelOverride: (patch: {
    layout?: CutLayout;
    fitMode?: FitModeSetting;
    cropAlign?: CropAlign;
    letterboxColor?: string;
    resolutionPreset?: ResolutionPreset;
    customWidth?: number;
    customHeight?: number;
    mode?: CutModeSetting;
  }) => void;
  previewContext: {
    source: SourceVideo | null;
    ratio: CutLayout;
    fitMode: FitModeSetting;
    cropAlign: CropAlign;
    letterboxColor: string;
    resolutionPreset: ResolutionPreset;
    customWidth: number;
    customHeight: number;
    cutMode: CutModeSetting;
    start: number;
    end: number;
  };
  finishedClip: SavedClipRecord | null;
  onDismissFinishedClip: () => void;
  onEnsureProxy?: (sourceId: string) => void;
  onCancelProxy?: (sourceId: string) => void;
  outputDirName: string | null;
  batchSummaryLine: string;
  blockedSummary: string | null;
  canQueueAll: boolean;
  addCaptions: boolean;
  captionPresets: CaptionPreset[];
  selectedCaptionPresetId: string;
  brandPresets: BrandPreset[];
  selectedBrandPresetId: string | null;
  onToggleAddCaptions: (enabled: boolean) => void;
  onChangeCaptionPresetId: (id: string) => void;
  onChangeBrandPresetId: (id: string | null) => void;
  onBack: () => void;
  onAddToQueue: () => void;
}

const CROP_GRID: Array<{ id: CropAlign; label: string }> = [
  { id: 'top-left', label: 'Top Left' },
  { id: 'top', label: 'Top' },
  { id: 'top-right', label: 'Top Right' },
  { id: 'left', label: 'Left' },
  { id: 'center', label: 'Center' },
  { id: 'right', label: 'Right' },
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'bottom', label: 'Bottom' },
  { id: 'bottom-right', label: 'Bottom Right' },
];

const LETTERBOX_SWATCHES = ['#000000', '#141414', '#1E293B', '#F6F4F0', '#FFFFFF'] as const;

export function StepOutput({
  compiledOutputs,
  outputCombineMode,
  selectedCutIds,
  onToggleCutSelection,
  applyScope,
  onChangeApplyScope,
  batchLayout,
  batchFitMode,
  batchCropAlign,
  batchLetterboxColor,
  batchResolution,
  batchCustomWidth,
  batchCustomHeight,
  batchMode,
  fpsSetting,
  overlapWarningCount,
  onApplyLayout,
  onApplyFitMode,
  onApplyCropAlign,
  onApplyLetterboxColor,
  onApplyResolution,
  onApplyCutMode,
  onQuickFixMixedDims,
  onUpdateCutOverride,
  onUpdateJoinedOverride,
  onUpdateMergedReelOverride,
  previewContext,
  finishedClip,
  onDismissFinishedClip,
  onEnsureProxy,
  onCancelProxy,
  outputDirName,
  batchSummaryLine,
  blockedSummary,
  canQueueAll,
  addCaptions,
  captionPresets,
  selectedCaptionPresetId,
  brandPresets,
  selectedBrandPresetId,
  onToggleAddCaptions,
  onChangeCaptionPresetId,
  onChangeBrandPresetId,
  onBack,
  onAddToQueue,
}: StepOutputProps) {
  const [overridesOpen, setOverridesOpen] = useState(false);

  const previewSw = previewContext.source?.width || 1920;
  const previewSh = previewContext.source?.height || 1080;

  const previewDims = resolveTargetDimensions(
    batchLayout,
    batchFitMode,
    previewSw,
    previewSh,
    batchResolution,
    batchCustomWidth,
    batchCustomHeight,
  );

  const previewFitDecision = resolveFitMode(
    batchFitMode,
    previewSw,
    previewSh,
    previewDims.width,
    previewDims.height,
    batchLayout,
  );

  const previewCutDecision = resolveCutMode(
    batchMode,
    batchLayout,
    fpsSetting,
    batchFitMode,
    batchResolution,
  );

  const noneCropInfo = describeNoneCrop(
    previewSw,
    previewSh,
    previewDims.width,
    previewDims.height,
  );

  const showCropGrid =
    previewFitDecision.mode === 'none' || previewFitDecision.mode === 'crop-fill';

  const selectedSet = new Set(selectedCutIds);

  const mixedDimsViolations = compiledOutputs.filter((o) => o.requiresExplicitRatioAndRes);
  const mixedSpecOutputs = compiledOutputs.filter((o) => o.specInspection?.anyMismatch);
  const autoNumberedCount = compiledOutputs.filter((o) => o.autoRenamedFrom).length;

  const handleOverrideChange = (
    item: CompiledOutputItem,
    patch: {
      layout?: CutLayout;
      fitMode?: FitModeSetting;
      cropAlign?: CropAlign;
      letterboxColor?: string;
      resolutionPreset?: ResolutionPreset;
      customWidth?: number;
      customHeight?: number;
      mode?: CutModeSetting;
    },
  ) => {
    if (item.kind === 'cut') {
      onUpdateCutOverride(item.id, patch);
    } else if (item.kind === 'joined') {
      onUpdateJoinedOverride(item.id, patch);
    } else {
      onUpdateMergedReelOverride(patch);
    }
  };

  return (
    <div className="space-y-6">
      {/* Mixed-Spec & Requirement Diagnostics */}
      {mixedDimsViolations.length > 0 && (
        <div
          role="alert"
          data-testid="mixed-dims-fps-blocker"
          className="flex flex-col gap-3 rounded-3xl border-2 border-[var(--status-err-text)]/45 bg-[var(--status-err-bg)] p-5 text-[var(--status-err-deep)] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-err-text)]" aria-hidden="true" />
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--status-err-deep)]">
                Mixed frame sizes or FPS detected across joined parts
              </h2>
              <p className="mt-0.5 text-xs text-[var(--status-err-deep)]">
                {mixedDimsViolations[0]?.specInspection?.reasons.join(' · ')}. Pick an explicit{' '}
                <strong>Aspect Ratio (not Original)</strong> and a fixed{' '}
                <strong>Resolution (1080p, 720p, 480p, or Custom)</strong> below before queueing.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onQuickFixMixedDims}
            className="inline-flex min-h-[38px] shrink-0 items-center justify-center rounded-full bg-[#B42318] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#912018]"
          >
            Set 16:9 + 1080p
          </button>
        </div>
      )}

      {mixedDimsViolations.length === 0 && mixedSpecOutputs.length > 0 && (
        <div
          data-testid="mixed-spec-exact-notice"
          className="flex items-start gap-3 rounded-3xl border border-[#F26B35]/40 bg-[var(--accent-soft)] p-4 text-xs text-[var(--accent-text)]"
        >
          <Film className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <span className="font-bold">Re-encode forced (Exact mode): </span>
            <span>
              Joined/merged parts differ in{' '}
              {Array.from(
                new Set(
                  mixedSpecOutputs.flatMap(
                    (o) => o.specInspection?.details.map((d) => d.label) ?? [],
                  ),
                ),
              ).join(', ')}
              . Fast stream copy cannot concat mismatched streams safely.
            </span>
          </div>
        </div>
      )}

      {(overlapWarningCount > 0 || autoNumberedCount > 0) && (
        <div className="flex flex-wrap items-center gap-3">
          {overlapWarningCount > 0 && (
            <div className="inline-flex items-center gap-2 rounded-full border border-[#F59E0B]/45 bg-[var(--status-warn-bg)] px-3.5 py-1.5 text-xs font-semibold text-[var(--status-warn-text)]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {overlapWarningCount} overlapping timestamp{' '}
                {overlapWarningCount === 1 ? 'warning' : 'warnings'} (non-blocking)
              </span>
            </div>
          )}
          {autoNumberedCount > 0 && (
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <span>
                {autoNumberedCount} duplicate output{' '}
                {autoNumberedCount === 1 ? 'name' : 'names'} auto-numbered to avoid overwriting files
              </span>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        {/* LEFT: Output Controls */}
        <div className="lg:col-span-7 space-y-6">
          {/* Apply Scope & Fit Mode */}
          <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                  Fit &amp; framing
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {applyScope === 'selected' && selectedCutIds.length > 0 && outputCombineMode === 'separate'
                    ? `Applying changes to ${selectedCutIds.length} selected cut rows.`
                    : `Applying changes across all ${compiledOutputs.length} ${
                        compiledOutputs.length === 1 ? 'output' : 'outputs'
                      }.`}
                </p>
              </div>

              {outputCombineMode === 'separate' && (
                <div
                  role="group"
                  aria-label="Apply settings scope"
                  className="inline-flex rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1"
                >
                  <button
                    type="button"
                    onClick={() => onChangeApplyScope('all')}
                    className={`min-h-[32px] rounded-full px-3.5 text-xs font-semibold whitespace-nowrap ${
                      applyScope === 'all'
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    All ({compiledOutputs.length})
                  </button>
                  <button
                    type="button"
                    disabled={selectedCutIds.length === 0}
                    onClick={() => onChangeApplyScope('selected')}
                    title={
                      selectedCutIds.length === 0
                        ? 'Select cuts in Step 2 or in Advanced overrides below'
                        : 'Update only selected cuts'
                    }
                    className={`min-h-[32px] rounded-full px-3.5 text-xs font-semibold whitespace-nowrap disabled:opacity-45 ${
                      applyScope === 'selected'
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Selected only ({selectedCutIds.length})
                  </button>
                </div>
              )}
            </div>

            {/* 4 Fit Modes */}
            <div>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-primary)]">Fit mode</span>
                <span className="font-mono-tabular text-[var(--accent-text)] font-semibold">
                  {formatFitLabel(batchFitMode, previewFitDecision.mode)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    { id: 'auto', label: 'Auto', desc: 'Smart framing' },
                    { id: 'none', label: 'None (crop to fill)', desc: 'Fills frame, crops edges' },
                    { id: 'blur-pad', label: 'Blur-pad', desc: 'Soft backdrop' },
                    { id: 'letterbox', label: 'Letterbox', desc: 'Solid bars' },
                  ] as Array<{ id: FitModeSetting; label: string; desc: string }>
                ).map((item) => {
                  const active = batchFitMode === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onApplyFitMode(item.id)}
                      aria-pressed={active}
                      className={`rounded-2xl border px-3.5 py-2.5 text-left transition-all ${
                        active
                          ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:border-[var(--border-hover)]'
                      }`}
                    >
                      <div className="text-xs font-bold">{item.label}</div>
                      <div
                        className={`mt-0.5 text-[11px] ${
                          active ? 'opacity-75' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {item.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Letterbox Color Picker */}
            {batchFitMode === 'letterbox' && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 py-3">
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">Letterbox pad color</div>
                  <div className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                    {batchLetterboxColor.toUpperCase()}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {LETTERBOX_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => onApplyLetterboxColor(hex)}
                      aria-label={`Set letterbox color ${hex}`}
                      className={`h-7 w-7 rounded-full border transition-transform ${
                        batchLetterboxColor.toLowerCase() === hex.toLowerCase()
                          ? 'scale-110 border-[#F26B35] ring-2 ring-[#F26B35]/40'
                          : 'border-[var(--border-hover)]'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    value={batchLetterboxColor}
                    onChange={(e) => onApplyLetterboxColor(e.target.value)}
                    aria-label="Custom letterbox color picker"
                    className="h-8 w-10 cursor-pointer rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5"
                  />
                </div>
              </div>
            )}

            {/* None Crop Percentage Info */}
            {batchFitMode === 'none' && (
              <div
                data-testid="step-output-crop-summary"
                className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-2.5 text-xs ${
                  noneCropInfo.crops
                    ? 'border-[#F26B35]/35 bg-[var(--accent-soft)] text-[var(--accent-text)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-secondary)]'
                }`}
              >
                <span className="font-semibold">
                  None (no padding): {noneCropInfo.label}
                </span>
                {noneCropInfo.crops && (
                  <span className="text-[11px]">
                    Adjust Crop alignment below or switch to Blur-pad.
                  </span>
                )}
              </div>
            )}

            {/* Conditional 3x3 Crop Alignment Grid */}
            {showCropGrid && (
              <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">Crop alignment</div>
                  <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {noneCropInfo.crops
                      ? `${noneCropInfo.label}. Pick which region stays inside the frame.`
                      : 'Pick which region stays inside the frame when cropping.'}
                  </p>
                  <div className="font-mono-tabular mt-1.5 text-xs font-bold text-[var(--accent-text)]">
                    Anchor: {batchCropAlign}
                  </div>
                </div>

                <div
                  role="radiogroup"
                  aria-label="Crop alignment 3 by 3 grid"
                  className="grid w-[148px] shrink-0 grid-cols-3 gap-1.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2"
                >
                  {CROP_GRID.map((cell) => {
                    const active = batchCropAlign === cell.id;
                    return (
                      <button
                        key={cell.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={cell.label}
                        title={cell.label}
                        onClick={() => onApplyCropAlign(cell.id)}
                        className={`flex h-9 w-full items-center justify-center rounded-lg border transition-colors ${
                          active
                            ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[#F26B35]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-muted)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            active ? 'bg-[#F26B35]' : 'bg-[var(--border-hover)]'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Aspect Ratio Cards */}
          <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Aspect ratio</h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  {mixedDimsViolations.length > 0 && batchLayout === 'original'
                    ? 'Mixed frame sizes/FPS require choosing an explicit ratio (not Original).'
                    : 'Choose output frame ratio from presets or keep Original.'}
                </p>
              </div>
              {mixedDimsViolations.length > 0 && batchLayout === 'original' && (
                <span className="rounded-full bg-[var(--status-err-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--status-err-text)]">
                  Pick target ratio
                </span>
              )}
            </div>

            <LayoutOptionCards value={batchLayout} onChange={onApplyLayout} />
          </div>

          {/* Resolution & Cut Mode */}
          <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-5">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Resolution</h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    {mixedDimsViolations.length > 0 && batchResolution === 'highest'
                      ? 'Pick a fixed output resolution (1080p, 720p, 480p, or Custom) for mixed sources.'
                      : 'Defaults to Highest on every new session.'}
                  </p>
                </div>
                <span className="font-mono-tabular rounded-full bg-[var(--bg-input)] px-3 py-1 text-xs font-bold text-[var(--text-primary)]">
                  {previewDims.width}×{previewDims.height}
                </span>
              </div>

              <div className="grid grid-cols-5 gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1">
                {(
                  [
                    { id: 'highest', label: 'Highest' },
                    { id: '1080p', label: '1080p' },
                    { id: '720p', label: '720p' },
                    { id: '480p', label: '480p' },
                    { id: 'custom', label: 'Custom' },
                  ] as Array<{ id: ResolutionPreset; label: string }>
                ).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onApplyResolution(r.id, batchCustomWidth, batchCustomHeight)}
                    className={`min-h-[34px] rounded-full text-xs font-semibold transition-colors ${
                      batchResolution === r.id
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>

              {batchResolution === 'custom' && (
                <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-[var(--bg-input)] px-4 py-3">
                  <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                    <span>Width</span>
                    <input
                      type="number"
                      min={128}
                      max={7680}
                      step={2}
                      value={batchCustomWidth}
                      onChange={(e) =>
                        onApplyResolution(
                          'custom',
                          Math.max(128, parseInt(e.target.value || '1080', 10)),
                          batchCustomHeight,
                        )
                      }
                      className="font-mono-tabular min-h-[34px] w-24 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-bold text-[var(--text-primary)]"
                    />
                  </label>
                  <span className="text-xs text-[var(--text-muted)]">×</span>
                  <label className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                    <span>Height</span>
                    <input
                      type="number"
                      min={128}
                      max={7680}
                      step={2}
                      value={batchCustomHeight}
                      onChange={(e) =>
                        onApplyResolution(
                          'custom',
                          batchCustomWidth,
                          Math.max(128, parseInt(e.target.value || '1920', 10)),
                        )
                      }
                      className="font-mono-tabular min-h-[34px] w-24 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-bold text-[var(--text-primary)]"
                    />
                  </label>
                  <span className="text-[11px] text-[var(--text-secondary)]">Even dimensions enforced</span>
                </div>
              )}

              {previewDims.upscaled && (
                <div className="flex items-center gap-2 rounded-2xl border border-[#F26B35]/35 bg-[var(--accent-soft)] px-3.5 py-2.5 text-xs text-[var(--accent-text)]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Target ({previewDims.width}×{previewDims.height}) is larger than source (
                    {previewDims.sourceWidth}×{previewDims.sourceHeight}). Upscaling lowers
                    sharpness.
                  </span>
                </div>
              )}
            </div>

            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-primary)]">Cut mode</span>
                <span className="text-[var(--text-secondary)]">
                  {mixedSpecOutputs.length > 0
                    ? 'Mismatched streams in joined outputs force Exact'
                    : previewCutDecision.reason}
                </span>
              </div>

              <div
                role="group"
                aria-label="Cut mode"
                className="grid grid-cols-3 gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1"
              >
                {(['auto', 'fast', 'exact'] as CutModeSetting[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onApplyCutMode(m)}
                    className={`min-h-[36px] rounded-full px-3 text-xs font-semibold capitalize transition-colors ${
                      batchMode === m
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {m === 'auto'
                      ? `Auto (${previewCutDecision.mode === 'fast' ? 'Fast' : 'Exact'})`
                      : m}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Fast stream copy starts on the nearest keyframe (Original ratio &amp; Highest resolution only). Exact mode re-encodes for frame accuracy.
              </p>
            </div>
          </div>

          {/* Captions (Optional, OFF by default) */}
          <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <span
                  className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl ${
                    addCaptions
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'bg-[var(--bg-input)] text-[var(--text-muted)]'
                  }`}
                >
                  <Subtitles className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                    Add captions
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Transcribe each cut locally and burn captions onto the exported clip.
                  </p>
                </div>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2.5">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  {addCaptions ? 'On' : 'Off'}
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-checked={addCaptions}
                  aria-label="Add captions"
                  checked={addCaptions}
                  onChange={(e) => onToggleAddCaptions(e.target.checked)}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    addCaptions ? 'bg-[#F26B35]' : 'bg-[var(--border-hover)]'
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform ${
                      addCaptions ? 'translate-x-[22px]' : 'translate-x-[3px]'
                    }`}
                  />
                </span>
              </label>
            </div>

            {addCaptions && (
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="create-caption-preset"
                      className="block text-xs font-semibold text-[var(--text-primary)]"
                    >
                      Caption preset
                    </label>
                    <Select
                      id="create-caption-preset"
                      value={selectedCaptionPresetId}
                      onChange={(e) => onChangeCaptionPresetId(e.target.value)}
                      className="mt-1.5 min-h-[40px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)]"
                    >
                      {captionPresets.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.name}
                          {preset.builtIn ? '' : ' (Custom)'}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div>
                    <label
                      htmlFor="create-brand-preset"
                      className="block text-xs font-semibold text-[var(--text-primary)]"
                    >
                      Brand preset
                    </label>
                    <Select
                      id="create-brand-preset"
                      value={selectedBrandPresetId ?? ''}
                      onChange={(e) =>
                        onChangeBrandPresetId(e.target.value ? e.target.value : null)
                      }
                      className="mt-1.5 min-h-[40px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)]"
                    >
                      <option value="">None</option>
                      {brandPresets.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>

                <p className="text-[11px] text-[var(--text-muted)]">
                  A clean copy is kept in app data so you can edit text, timings, styles, titles, and branding later in Captions without re-transcribing. Optional <code className="font-mono-tabular">&quot;title&quot;</code> fields in cuts JSON are shown for the whole clip.
                </p>
              </div>
            )}
          </div>

          {/* Expandable Advanced: Per-Output Review & Overrides */}
          <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-card)] overflow-hidden">
            <button
              type="button"
              onClick={() => setOverridesOpen((o) => !o)}
              aria-expanded={overridesOpen}
              className="flex w-full items-center justify-between px-6 py-4 text-left hover:bg-[var(--bg-surface-soft)]"
            >
              <div>
                <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                  Output files &amp; per-clip overrides ({compiledOutputs.length})
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Check deduplicated filenames, resolved Fast/Exact flags, or override framing per output.
                </p>
              </div>
              {overridesOpen ? (
                <ChevronUp className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
              )}
            </button>

            {overridesOpen && (
              <div className="border-t border-[var(--border-hairline)] p-5 space-y-2.5 max-h-[460px] overflow-y-auto">
                {compiledOutputs.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)]">No outputs staged yet.</p>
                ) : (
                  compiledOutputs.map((item) => {
                    const isSelected = item.kind === 'cut' && selectedSet.has(item.id);
                    const cutRes = item.resolutionPreset ?? 'highest';
                    const cutCrop = item.cropAlign ?? 'center';
                    return (
                      <div
                        key={item.id}
                        className={`rounded-2xl border p-3.5 space-y-2.5 ${
                          !item.valid
                            ? 'border-[var(--status-err-text)]/40 bg-[var(--status-err-bg)]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-input)]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex min-w-0 cursor-pointer items-center gap-2">
                            {item.kind === 'cut' && (
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => onToggleCutSelection(item.id)}
                                className="h-3.5 w-3.5 accent-[#F26B35]"
                              />
                            )}
                            <span className="truncate text-xs font-bold text-[var(--text-primary)]">
                              {item.resolvedOutputName}.mp4
                            </span>
                            {item.kind !== 'cut' && (
                              <span className="rounded-full bg-[var(--btn-primary-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--btn-primary-text)]">
                                {item.kind === 'merged-reel'
                                  ? `Merged (${item.partsCount})`
                                  : `Joined (${item.partsCount})`}
                              </span>
                            )}
                            {item.autoRenamedFrom && (
                              <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                                Renamed from {item.autoRenamedFrom}
                              </span>
                            )}
                          </label>

                          <div className="font-mono-tabular flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                            <span className="rounded-full bg-[var(--bg-card)] px-2.5 py-0.5 font-semibold text-[var(--accent-text)]">
                              {formatFitLabel(item.fitMode, item.fitResolved)}
                            </span>
                            <span className="rounded-full bg-[var(--bg-card)] px-2.5 py-0.5 font-semibold text-[var(--text-primary)]">
                              {item.forcedExactReason
                                ? 'Exact (mixed spec)'
                                : formatCutModeLabel(item.mode, item.modeResolved)}
                            </span>
                            <span>
                              {item.dims.width}×{item.dims.height}
                            </span>
                            <span>
                              · {item.totalDuration > 0 ? formatDurationHuman(item.totalDuration) : '--'}
                            </span>
                          </div>
                        </div>

                        <div className="text-[11px] text-[var(--text-secondary)] truncate">
                          {item.sourceSummary}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <Select
                            value={item.layout}
                            onChange={(e) =>
                              handleOverrideChange(item, {
                                layout: e.target.value as CutLayout,
                              })
                            }
                            aria-label={`Override ratio for ${item.resolvedOutputName}`}
                            className="min-h-[30px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs font-medium text-[var(--text-primary)]"
                          >
                            {RATIOS.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.id === 'original' ? 'Original' : r.id}
                              </option>
                            ))}
                          </Select>

                          <Select
                            value={item.fitMode}
                            onChange={(e) =>
                              handleOverrideChange(item, {
                                fitMode: e.target.value as FitModeSetting,
                              })
                            }
                            aria-label={`Override fit for ${item.resolvedOutputName}`}
                            className="min-h-[30px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs font-medium text-[var(--text-primary)]"
                          >
                            <option value="auto">Auto ({item.fitResolved})</option>
                            <option value="none">None (crop to fill)</option>
                            <option value="blur-pad">Blur-pad</option>
                            <option value="letterbox">Letterbox</option>
                          </Select>

                          {(item.fitResolved === 'none' || item.fitResolved === 'crop-fill') && (
                            <Select
                              value={cutCrop}
                              onChange={(e) =>
                                handleOverrideChange(item, {
                                  cropAlign: e.target.value as CropAlign,
                                })
                              }
                              aria-label={`Override crop align for ${item.resolvedOutputName}`}
                              className="min-h-[30px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs font-medium text-[var(--text-primary)]"
                            >
                              {CROP_GRID.map((g) => (
                                <option key={g.id} value={g.id}>
                                  Crop: {g.label}
                                </option>
                              ))}
                            </Select>
                          )}

                          <Select
                            value={cutRes}
                            onChange={(e) =>
                              handleOverrideChange(item, {
                                resolutionPreset: e.target.value as ResolutionPreset,
                              })
                            }
                            aria-label={`Override resolution for ${item.resolvedOutputName}`}
                            className="min-h-[30px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs font-medium text-[var(--text-primary)]"
                          >
                            <option value="highest">Highest</option>
                            <option value="1080p">1080p</option>
                            <option value="720p">720p</option>
                            <option value="480p">480p</option>
                            <option value="custom">Custom</option>
                          </Select>

                          <Select
                            value={item.forcedExactReason ? 'exact' : item.mode}
                            disabled={Boolean(item.forcedExactReason)}
                            onChange={(e) =>
                              handleOverrideChange(item, {
                                mode: e.target.value as CutModeSetting,
                              })
                            }
                            aria-label={`Override cut mode for ${item.resolvedOutputName}`}
                            className="min-h-[30px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs font-medium text-[var(--text-primary)] disabled:opacity-60"
                          >
                            <option value="auto">
                              Auto ({item.modeResolved === 'fast' ? 'Fast' : 'Exact'})
                            </option>
                            <option value="fast">Fast</option>
                            <option value="exact">Exact</option>
                          </Select>
                        </div>

                        {item.errors.length > 0 && (
                          <div className="text-xs font-medium text-[var(--status-err-text)]">
                            {item.errors[0]}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT: Live Preview */}
        <div className="lg:col-span-5 lg:sticky lg:top-6 space-y-4">
          {(() => {
            const resolvedUrl =
              previewContext.source?.proxyUrl ||
              (previewContext.source?.objectUrl && previewContext.source?.browserPlayable !== false
                ? previewContext.source.objectUrl
                : null);
            return (
              <RatioLivePreview
                sourceId={previewContext.source?.id ?? null}
                sourceName={previewContext.source?.name ?? null}
                sourceUrl={resolvedUrl}
                sourceWidth={previewContext.source?.width ?? 1920}
                sourceHeight={previewContext.source?.height ?? 1080}
                browserPlayable={Boolean(resolvedUrl)}
                proxyStatus={previewContext.source?.proxyStatus}
                proxyProgress={previewContext.source?.proxyProgress}
                proxyError={previewContext.source?.proxyError}
                onEnsureProxy={onEnsureProxy}
                onCancelProxy={onCancelProxy}
                start={previewContext.start}
                end={previewContext.end}
                ratio={previewContext.ratio}
                fitMode={previewContext.fitMode}
                cropAlign={previewContext.cropAlign}
                letterboxColor={previewContext.letterboxColor}
                resolutionPreset={previewContext.resolutionPreset}
                customWidth={previewContext.customWidth}
                customHeight={previewContext.customHeight}
                cutMode={previewContext.cutMode}
                finishedClip={finishedClip}
                onDismissFinishedClip={onDismissFinishedClip}
              />
            );
          })()}
        </div>
      </div>

      {/* Sticky Bottom Summary & Add to Queue Action Bar */}
      <div className="sticky bottom-4 z-20 flex flex-col gap-4 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-hero)] p-5 text-white shadow-xl sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back: Cuts</span>
          </button>

          <div className="min-w-0 space-y-0.5">
            <div className="text-xs text-[#A8A39B]">
              Batch summary · {outputDirName ? `Output: ${outputDirName}` : 'Default Videos output'}
            </div>
            <div className="font-mono-tabular text-sm font-bold text-white truncate">
              {batchSummaryLine}
            </div>
            {blockedSummary && (
              <div className="flex items-center gap-1.5 pt-0.5 text-xs font-semibold text-[#F26B35]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{blockedSummary}</span>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          disabled={!canQueueAll}
          onClick={onAddToQueue}
          className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-full bg-[#F26B35] px-6 py-2.5 text-sm font-bold text-[#141414] transition-colors hover:bg-[#E05A24] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <Layers className="h-4 w-4" aria-hidden="true" />
          <span>Add to queue ({compiledOutputs.length})</span>
        </button>
      </div>
    </div>
  );
}
