import {
  AlertTriangle,
  Check,
  Cpu,
  Download,
  FolderOpen,
  FolderSync,
  Image,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { ChangeEvent, useEffect, useRef, useState } from 'react';
import type { EncoderProbeResult } from '../../electron/types';
import { CutModeSetting, FitModeSetting } from '../engine';
import { RATIOS, RatioId } from '../utils/configLoader';
import { isFileSystemAccessSupported } from '../utils/fileSystem';
import { SELECTION_MODE_THRESHOLDS } from '../utils/selectionMode';
import RangeSlider from '../components/RangeSlider';
import Select from '../components/Select';
import type { CleanCopiesStats } from '../captions/types';
import { formatBytes } from '../utils/time';
import {
  AppSettings,
  DEFAULT_SETTINGS,
  EncoderPreset,
  formatFilenameFromPattern,
  LibrarySortOption,
  LibraryViewMode,
  NameClashBehavior,
  QualityPreset,
  sanitizeSettings,
} from '../utils/storage';

interface SettingsPageProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  outputDirHandle: FileSystemDirectoryHandle | null;
  outputDirPath?: string;
  outputDirPermission: 'granted' | 'prompt' | 'denied' | 'none';
  outputDirMessage: string | null;
  onPickOutputFolder: () => Promise<void>;
  onPickSavedVideosFolder?: () => Promise<void>;
  onRequestOutputPermission: () => Promise<void>;
  onClearOutputFolder: () => Promise<void>;
  onRegenerateThumbnails: () => Promise<number>;
  onRescanFolder: () => Promise<number>;
  onClearAppCache: () => Promise<void>;
  engineName: string;
  encoderInfo?: EncoderProbeResult | null;
  onRefreshEncoders?: () => Promise<void>;
  onGetCleanCopiesStats?: () => Promise<CleanCopiesStats>;
  onDeleteAllCleanCopies?: () => Promise<{ deletedCount: number; freedBytes: number }>;
}

const PATTERN_TOKENS = ['{source}', '{n}', '{start}', '{ratio}', '{date}'] as const;

type SettingsSectionId =
  | 'output'
  | 'sources'
  | 'defaults'
  | 'video'
  | 'audio'
  | 'queue'
  | 'library'
  | 'interface'
  | 'shortcuts'
  | 'storage';

const SECTION_KEYWORDS: Record<SettingsSectionId, string> = {
  output: 'output folder directory permission filename pattern tokens clash skip ask auto-rename',
  sources: 'sources saved videos folder startup scan subfolders recursive desktop index',
  defaults: 'defaults aspect ratio cut mode auto fast exact fit mode none crop-fill blur-pad letterbox selection single multiple bulk threshold',
  video: 'video quality preset draft balanced high crf slider encoder preset gpu nvenc qsv amf hardware acceleration cpu fps frame rate container mp4',
  audio: 'audio keep mute bitrate',
  queue: 'queue jobs concurrency auto clear finished retry failed batch',
  library: 'library default view grid list compact large sort thumbnail size regenerate thumbnails rescan folder',
  interface: 'interface theme dark mode light appearance confirm delete sounds notification reduced motion',
  shortcuts: 'shortcuts keyboard keys play pause nudge start end cut',
  storage: 'storage engine desktop ffmpeg encoders gpu nvenc qsv amf license cache clean copy clean copies auto-delete warning threshold export import json reset defaults',
};

export function SettingsPage({
  settings,
  onUpdateSettings,
  outputDirHandle,
  outputDirPath,
  outputDirPermission,
  outputDirMessage,
  onPickOutputFolder,
  onPickSavedVideosFolder,
  onRequestOutputPermission,
  onClearOutputFolder,
  onRegenerateThumbnails,
  onRescanFolder,
  onClearAppCache,
  engineName,
  encoderInfo,
  onRefreshEncoders,
  onGetCleanCopiesStats,
  onDeleteAllCleanCopies,
}: SettingsPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [savedFlash, setSavedFlash] = useState(false);
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const [confirmDeleteAllClean, setConfirmDeleteAllClean] = useState(false);
  const [cleanStats, setCleanStats] = useState<CleanCopiesStats>({ totalBytes: 0, count: 0, files: [] });
  const [busyAction, setBusyAction] = useState(false);
  const fileImportRef = useRef<HTMLInputElement | null>(null);

  const fsaSupported = isFileSystemAccessSupported();

  const updateAndFlash = (next: AppSettings) => {
    onUpdateSettings(next);
    setSavedFlash(true);
  };

  useEffect(() => {
    if (!savedFlash) return;
    const t = window.setTimeout(() => setSavedFlash(false), 1800);
    return () => window.clearTimeout(t);
  }, [savedFlash]);

  useEffect(() => {
    if (!onGetCleanCopiesStats) return;
    let active = true;
    onGetCleanCopiesStats()
      .then((stats) => {
        if (active) setCleanStats(stats);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [onGetCleanCopiesStats]);

  const matchesSearch = (id: SettingsSectionId) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return SECTION_KEYWORDS[id].includes(q) || id.includes(q);
  };

  const sampleFilename = `${formatFilenameFromPattern(settings.filenamePattern, {
    sourceName: 'interview_raw.mp4',
    clipName: 'product_demo',
    index: 1,
    layout: settings.defaultLayout,
    mode: settings.defaultMode,
    startSeconds: 70,
  })}.mp4`;

  const appendToken = (token: string) => {
    const current = settings.filenamePattern.trim();
    const sep = current && !current.endsWith('_') && !current.endsWith('-') ? '_' : '';
    updateAndFlash({
      ...settings,
      filenamePattern: `${current}${sep}${token}`,
    });
  };

  const handleQualityPreset = (preset: QualityPreset) => {
    if (preset === 'draft') {
      updateAndFlash({ ...settings, qualityPreset: 'draft', crf: 28, encoderPreset: 'ultrafast' });
    } else if (preset === 'balanced') {
      updateAndFlash({ ...settings, qualityPreset: 'balanced', crf: 23, encoderPreset: 'ultrafast' });
    } else if (preset === 'high') {
      updateAndFlash({ ...settings, qualityPreset: 'high', crf: 18, encoderPreset: 'veryfast' });
    } else {
      updateAndFlash({ ...settings, qualityPreset: 'custom' });
    }
  };

  const handleExportSettings = () => {
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clipper-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setActionStatus('Exported settings JSON.');
  };

  const handleImportSettings = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<AppSettings>;
      updateAndFlash(sanitizeSettings(parsed));
      setActionStatus('Imported settings from JSON.');
    } catch {
      setActionStatus('Could not read settings JSON file. Check formatting.');
    }
  };

  return (
    <section className="mx-auto max-w-[1040px] space-y-6 px-6 py-8">
      {/* Header + Search + Autosave Indicator */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Configuration</p>
          <div className="flex items-center gap-3">
            <h1 className="font-display mt-0.5 text-2xl font-bold text-[var(--text-primary)]">Settings</h1>
            {savedFlash && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-ok-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--status-ok-text)]">
                <Check className="h-3 w-3" aria-hidden="true" />
                <span>Saved</span>
              </span>
            )}
          </div>
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search settings…"
            aria-label="Search settings"
            className="min-h-[42px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] pl-10 pr-4 text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--border-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          />
        </div>
      </div>

      {actionStatus && (
        <div className="flex items-center justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 text-xs font-medium text-[var(--text-primary)]">
          <span>{actionStatus}</span>
          <button
            type="button"
            onClick={() => setActionStatus(null)}
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 1. OUTPUT */}
      {matchesSearch('output') && (
        <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Output</h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Destination folder, filename template tokens, and existing-file policy.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onPickOutputFolder}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-4 py-2 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {outputDirHandle || (window.clipperDesktop && settings.outputFolderPath)
                    ? 'Change folder'
                    : 'Choose folder'}
                </span>
              </button>
              {outputDirHandle && outputDirPermission === 'prompt' && (
                <button
                  type="button"
                  onClick={onRequestOutputPermission}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#F26B35] px-4 py-2 text-xs font-bold text-[#141414]"
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Grant permission</span>
                </button>
              )}
              {(outputDirHandle || (window.clipperDesktop && settings.outputFolderPath)) && (
                <button
                  type="button"
                  onClick={onClearOutputFolder}
                  className="inline-flex min-h-[40px] items-center rounded-full border border-[var(--border-hairline)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-[var(--bg-input)] px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-xs text-[var(--text-muted)]">Output destination</div>
                <div className="font-mono-tabular mt-0.5 truncate text-sm font-semibold text-[var(--text-primary)]">
                  {outputDirHandle
                    ? outputDirHandle.name
                    : outputDirPath
                      ? outputDirPath
                      : 'Browser Downloads folder (choose a folder for direct saves)'}
                </div>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                  outputDirPermission === 'granted' || (window.clipperDesktop && outputDirPath)
                    ? 'bg-[var(--status-ok-bg)] text-[var(--status-ok-text)]'
                    : outputDirPermission === 'prompt'
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                      : 'bg-[var(--bg-badge)] text-[var(--text-secondary)]'
                }`}
              >
                {outputDirPermission === 'granted'
                  ? 'Permission granted'
                  : outputDirPermission === 'prompt'
                    ? 'Needs permission'
                    : outputDirPermission === 'denied'
                      ? 'Denied'
                      : window.clipperDesktop && outputDirPath
                        ? 'Desktop folder'
                        : fsaSupported
                          ? 'Default downloads'
                          : 'Browser downloads'}
              </span>
            </div>
            {outputDirMessage && (
              <p className="mt-2 text-xs text-[var(--accent-text)]">{outputDirMessage}</p>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-primary)]">
                Filename pattern
              </label>
              <input
                type="text"
                value={settings.filenamePattern}
                onChange={(e) => updateAndFlash({ ...settings, filenamePattern: e.target.value })}
                className="font-mono-tabular mt-1.5 min-h-[40px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:bg-[var(--bg-card)] focus-visible:outline-none"
              />
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {PATTERN_TOKENS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => appendToken(t)}
                    className="font-mono-tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="mt-2 text-xs text-[var(--text-secondary)]">
                Preview:{' '}
                <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                  {sampleFilename}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-primary)]">
                When output file already exists
              </label>
              <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1">
                {(
                  [
                    { id: 'skip', label: 'Skip' },
                    { id: 'ask', label: 'Ask' },
                    { id: 'rename', label: 'Auto-rename' },
                  ] as Array<{ id: NameClashBehavior; label: string }>
                ).map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => updateAndFlash({ ...settings, nameClashBehavior: b.id })}
                    className={`min-h-[34px] rounded-full px-2 text-xs font-semibold transition-colors ${
                      settings.nameClashBehavior === b.id
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                Auto-rename adds _1, _2 so existing files are never overwritten. Ask prompts once or
                applies to the batch.
              </p>
              <label className="mt-2.5 flex cursor-pointer items-center gap-2.5 text-xs text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={settings.autoSaveOutput}
                  onChange={(e) =>
                    updateAndFlash({ ...settings, autoSaveOutput: e.target.checked })
                  }
                  className="h-4 w-4 rounded accent-[var(--accent)]"
                />
                <span>Write clips directly to output folder when each job completes</span>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* 1B. SOURCES */}
      {matchesSearch('sources') && (
        <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-4">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Saved Videos Folder</h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Default desktop source directory scanned automatically once on startup.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-primary)]">
                Videos folder path
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="text"
                  value={settings.savedVideosFolder}
                  onChange={(e) =>
                    updateAndFlash({ ...settings, savedVideosFolder: e.target.value })
                  }
                  placeholder="Videos"
                  className="font-mono-tabular min-h-[40px] min-w-0 flex-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--border-strong)] focus:bg-[var(--bg-card)] focus-visible:outline-none"
                />
                {onPickSavedVideosFolder && window.clipperDesktop && (
                  <button
                    type="button"
                    onClick={onPickSavedVideosFolder}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Browse</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col justify-end gap-2">
              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={settings.scanVideosOnStartup}
                  onChange={(e) =>
                    updateAndFlash({ ...settings, scanVideosOnStartup: e.target.checked })
                  }
                  className="h-4 w-4 rounded accent-[var(--accent)]"
                />
                <span>Scan saved Videos folder automatically once at startup</span>
              </label>

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={settings.includeSubfoldersDefault}
                  onChange={(e) =>
                    updateAndFlash({ ...settings, includeSubfoldersDefault: e.target.checked })
                  }
                  className="h-4 w-4 rounded accent-[var(--accent)]"
                />
                <span>Include subfolders by default when scanning folders</span>
              </label>
            </div>
          </div>
        </div>
      )}

      {/* 2. DEFAULTS */}
      {matchesSearch('defaults') && (
        <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-5">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Defaults</h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              Default aspect ratio, Auto/Fast/Exact cut mode, and fit behavior for new cuts.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-primary)]">
                Default aspect ratio
              </label>
              <Select
                value={settings.defaultLayout}
                onChange={(e) =>
                  updateAndFlash({ ...settings, defaultLayout: e.target.value as RatioId })
                }
                className="mt-1.5 min-h-[40px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 text-xs font-semibold text-[var(--text-primary)]"
              >
                {RATIOS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id === 'original'
                      ? 'Original (no change)'
                      : `${r.id} · ${r.label} (${r.width}×${r.height})`}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-primary)]">Cut mode</label>
              <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1">
                {(['auto', 'fast', 'exact'] as CutModeSetting[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => updateAndFlash({ ...settings, defaultMode: m })}
                    className={`min-h-[34px] rounded-full text-xs font-semibold capitalize ${
                      settings.defaultMode === m
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--text-primary)]">Fit mode</label>
              <Select
                value={settings.defaultFitMode}
                onChange={(e) =>
                  updateAndFlash({
                    ...settings,
                    defaultFitMode: e.target.value as FitModeSetting,
                  })
                }
                className="mt-1.5 min-h-[40px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 text-xs font-semibold text-[var(--text-primary)]"
              >
                <option value="auto">Auto (smart blur-pad / scale)</option>
                <option value="none">None (crop to fill)</option>
                <option value="blur-pad">Blur-pad</option>
                <option value="letterbox">Letterbox</option>
              </Select>
            </div>
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <label htmlFor="bulk-threshold-input" className="block text-xs font-semibold text-[var(--text-primary)]">
                Bulk selection threshold
              </label>
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                Single: {SELECTION_MODE_THRESHOLDS.single} video · Multiple:{' '}
                {SELECTION_MODE_THRESHOLDS.multipleMin}–{Math.max(3, settings.bulkThreshold) - 1} videos · Bulk:{' '}
                {Math.max(3, settings.bulkThreshold)}+ videos
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="bulk-threshold-input"
                type="number"
                min={3}
                max={100}
                value={settings.bulkThreshold}
                onChange={(e) =>
                  updateAndFlash({
                    ...settings,
                    bulkThreshold: Math.min(
                      100,
                      Math.max(3, parseInt(e.target.value || String(SELECTION_MODE_THRESHOLDS.bulkMin), 10)),
                    ),
                  })
                }
                className="font-mono-tabular min-h-[38px] w-24 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-bold text-[var(--text-primary)]"
              />
              <span className="text-xs text-[var(--text-secondary)]">videos</span>
            </div>
          </div>
        </div>
      )}

      {/* 3. VIDEO & 4. AUDIO */}
      {(matchesSearch('video') || matchesSearch('audio')) && (
        <div className="grid gap-6 lg:grid-cols-12">
          {matchesSearch('video') && (
            <div className="lg:col-span-7 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-4">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Video</h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Used when re-encoding (Exact mode or aspect ratio framing).
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)]">
                  Quality preset
                </label>
                <div className="mt-1.5 grid grid-cols-4 gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1">
                  {(['draft', 'balanced', 'high', 'custom'] as QualityPreset[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => handleQualityPreset(p)}
                      className={`min-h-[34px] rounded-full text-xs font-semibold capitalize ${
                        settings.qualityPreset === p
                          ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="crf-slider" className="font-semibold text-[var(--text-primary)]">
                    CRF (lower = higher quality)
                  </label>
                  <span className="font-mono-tabular font-bold text-[var(--accent-text)]">
                    {settings.crf}
                  </span>
                </div>
                <RangeSlider
                  id="crf-slider"
                  min={14}
                  max={35}
                  step={1}
                  value={settings.crf}
                  ariaLabel="CRF quality"
                  onChange={(crf) =>
                    updateAndFlash({
                      ...settings,
                      qualityPreset: 'custom',
                      crf: Math.round(crf),
                    })
                  }
                  className="mt-2 w-full"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Encoder preset
                  </label>
                  <Select
                    value={settings.encoderPreset}
                    onChange={(e) =>
                      updateAndFlash({
                        ...settings,
                        qualityPreset: 'custom',
                        encoderPreset: e.target.value as EncoderPreset,
                      })
                    }
                    className="mt-1.5 min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                  >
                    <option value="ultrafast">ultrafast</option>
                    <option value="superfast">superfast</option>
                    <option value="veryfast">veryfast</option>
                    <option value="fast">fast</option>
                    <option value="medium">medium</option>
                  </Select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">Frame rate</label>
                  <Select
                    value={String(settings.fps)}
                    onChange={(e) => {
                      const val = e.target.value;
                      updateAndFlash({
                        ...settings,
                        fps: val === 'keep' ? 'keep' : (parseInt(val, 10) as 24 | 30 | 60),
                      });
                    }}
                    className="mt-1.5 min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                  >
                    <option value="keep">Keep source</option>
                    <option value="24">24 fps</option>
                    <option value="30">30 fps</option>
                    <option value="60">60 fps</option>
                  </Select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">Container</label>
                  <div className="mt-1.5 flex min-h-[38px] items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-secondary)]">
                    MP4 (H.264)
                  </div>
                </div>
              </div>

              <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[var(--text-primary)]">Hardware encoding</span>
                  {encoderInfo && (
                    <span className="font-mono-tabular text-[11px] font-semibold text-[var(--accent-text)]">
                      Active: {settings.hardwareAcceleration === 'cpu' ? 'libx264' : encoderInfo.preferred}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1">
                  {(
                    [
                      { id: 'auto', label: 'Auto (NVENC / QSV / AMF → CPU)' },
                      { id: 'cpu', label: 'CPU only (libx264)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateAndFlash({ ...settings, hardwareAcceleration: opt.id })}
                      className={`min-h-[34px] rounded-full px-3 text-xs font-semibold transition-colors ${
                        settings.hardwareAcceleration === opt.id
                          ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  CRF quality and encoder presets automatically map to GPU quality/preset flags when
                  hardware acceleration is selected, with automatic CPU retry if a GPU run fails.
                </p>
              </div>
            </div>
          )}

          {matchesSearch('audio') && (
            <div className="lg:col-span-5 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-4">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Audio</h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Keep or mute audio tracks and pick AAC encoding bitrate.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)]">Audio track</label>
                <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1">
                  {(['keep', 'mute'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => updateAndFlash({ ...settings, audioMode: m })}
                      className={`min-h-[34px] rounded-full text-xs font-semibold capitalize ${
                        settings.audioMode === m
                          ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)]">
                  Audio bitrate (AAC)
                </label>
                <Select
                  disabled={settings.audioMode === 'mute'}
                  value={settings.audioBitrate}
                  onChange={(e) =>
                    updateAndFlash({
                      ...settings,
                      audioBitrate: e.target.value as '96k' | '128k' | '192k' | '320k',
                    })
                  }
                  className="mt-1.5 min-h-[40px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-4 text-xs font-semibold text-[var(--text-primary)] disabled:opacity-40"
                >
                  <option value="96k">96 kbps</option>
                  <option value="128k">128 kbps (Standard)</option>
                  <option value="192k">192 kbps</option>
                  <option value="320k">320 kbps</option>
                </Select>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 5. QUEUE & 6. LIBRARY */}
      {(matchesSearch('queue') || matchesSearch('library')) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {matchesSearch('queue') && (
            <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-4">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Queue</h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Job concurrency, retries, and history retention.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Jobs at once
                  </label>
                  <Select
                    value={settings.queueConcurrency}
                    onChange={(e) =>
                      updateAndFlash({
                        ...settings,
                        queueConcurrency: parseInt(e.target.value, 10),
                      })
                    }
                    className="font-mono-tabular mt-1.5 min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                  >
                    <option value={1}>1 (Safe)</option>
                    <option value={2}>2</option>
                    <option value={3}>3</option>
                  </Select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Auto-clear (days)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={90}
                    value={settings.autoClearDays}
                    onChange={(e) =>
                      updateAndFlash({
                        ...settings,
                        autoClearDays: Math.max(0, parseInt(e.target.value || '0', 10)),
                      })
                    }
                    className="font-mono-tabular mt-1.5 min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Auto-retry failed
                  </label>
                  <Select
                    value={settings.autoRetryFailed}
                    onChange={(e) =>
                      updateAndFlash({
                        ...settings,
                        autoRetryFailed: parseInt(e.target.value, 10),
                      })
                    }
                    className="font-mono-tabular mt-1.5 min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                  >
                    <option value={0}>0 (Off)</option>
                    <option value={1}>1 retry</option>
                    <option value={2}>2 retries</option>
                    <option value={3}>3 retries</option>
                  </Select>
                </div>
              </div>
            </div>
          )}

          {matchesSearch('library') && (
            <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-4">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Library</h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Default view, sort order, thumbnails, and folder sync.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Default view
                  </label>
                  <Select
                    value={settings.libraryDefaultView}
                    onChange={(e) =>
                      updateAndFlash({
                        ...settings,
                        libraryDefaultView: e.target.value as LibraryViewMode,
                      })
                    }
                    className="mt-1.5 min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                  >
                    <option value="grid">Grid</option>
                    <option value="list">List</option>
                    <option value="compact">Compact table</option>
                    <option value="large">Large preview</option>
                  </Select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Default sort
                  </label>
                  <Select
                    value={settings.libraryDefaultSort}
                    onChange={(e) =>
                      updateAndFlash({
                        ...settings,
                        libraryDefaultSort: e.target.value as LibrarySortOption,
                      })
                    }
                    className="mt-1.5 min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                  >
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                    <option value="name-asc">Name A–Z</option>
                    <option value="name-desc">Name Z–A</option>
                    <option value="duration-desc">Longest</option>
                    <option value="duration-asc">Shortest</option>
                    <option value="size-desc">Largest</option>
                    <option value="size-asc">Smallest</option>
                  </Select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Thumbnail size
                  </label>
                  <Select
                    value={settings.thumbnailSize}
                    onChange={(e) =>
                      updateAndFlash({
                        ...settings,
                        thumbnailSize: e.target.value as 'sm' | 'md' | 'lg',
                      })
                    }
                    className="mt-1.5 min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                  >
                    <option value="sm">Small</option>
                    <option value="md">Medium</option>
                    <option value="lg">Large</option>
                  </Select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={async () => {
                    setBusyAction(true);
                    try {
                      const count = await onRegenerateThumbnails();
                      setActionStatus(`Regenerated thumbnails for ${count} clips.`);
                    } finally {
                      setBusyAction(false);
                    }
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-50"
                >
                  <Image className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Regenerate thumbnails</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction || (!outputDirHandle && !outputDirPath)}
                  onClick={async () => {
                    setBusyAction(true);
                    try {
                      const count = await onRescanFolder();
                      setActionStatus(`Scanned folder: ${count} video files found.`);
                    } finally {
                      setBusyAction(false);
                    }
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-40"
                >
                  <FolderSync className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Rescan folder</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 7. INTERFACE & 8. SHORTCUTS */}
      {(matchesSearch('interface') || matchesSearch('shortcuts')) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {matchesSearch('interface') && (
            <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-4">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Interface</h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Theme appearance, confirmations, completion chime, and motion preferences.
                </p>
              </div>

              <div className="space-y-3 text-sm text-[var(--text-primary)]">
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-[var(--bg-input)] px-4 py-3">
                  <span className="text-xs font-semibold">Dark mode</span>
                  <input
                    type="checkbox"
                    checked={settings.theme === 'dark'}
                    onChange={(e) =>
                      updateAndFlash({
                        ...settings,
                        theme: e.target.checked ? 'dark' : 'light',
                      })
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-[var(--bg-input)] px-4 py-3">
                  <span className="text-xs font-semibold">Confirm before deleting clips</span>
                  <input
                    type="checkbox"
                    checked={settings.confirmBeforeDelete}
                    onChange={(e) =>
                      updateAndFlash({ ...settings, confirmBeforeDelete: e.target.checked })
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-[var(--bg-input)] px-4 py-3">
                  <span className="text-xs font-semibold">
                    Sound &amp; notification when job finishes
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.notifyOnFinish}
                    onChange={(e) => {
                      const next = e.target.checked;
                      if (
                        next &&
                        typeof Notification !== 'undefined' &&
                        Notification.permission === 'default'
                      ) {
                        Notification.requestPermission().catch(() => {});
                      }
                      updateAndFlash({ ...settings, notifyOnFinish: next });
                    }}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl bg-[var(--bg-input)] px-4 py-3">
                  <span className="text-xs font-semibold">Reduced motion</span>
                  <input
                    type="checkbox"
                    checked={settings.reducedMotion}
                    onChange={(e) =>
                      updateAndFlash({ ...settings, reducedMotion: e.target.checked })
                    }
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
              </div>
            </div>
          )}

          {matchesSearch('shortcuts') && (
            <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-4">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">Shortcuts</h2>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Read-only reference for Create editor keyboard controls.
                </p>
              </div>

              <dl className="grid grid-cols-1 gap-2 text-xs">
                {[
                  ['Play / Pause', 'Space or K'],
                  ['Set start here', 'I or ['],
                  ['Set end here', 'O or ]'],
                  ['Add cut', 'Enter or A'],
                  ['Nudge ±1s', '← / → or J / L'],
                  ['Nudge ±0.1s', ', / . or Shift + ← / →'],
                  ['Shortcuts panel', '?'],
                ].map(([label, keys]) => (
                  <div
                    key={label}
                    className="flex items-center justify-between rounded-xl bg-[var(--bg-input)] px-3.5 py-2"
                  >
                    <dt className="text-[var(--text-secondary)]">{label}</dt>
                    <dd className="font-mono-tabular font-semibold text-[var(--text-primary)]">{keys}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}

      {/* 9. STORAGE AND ENGINE */}
      {matchesSearch('storage') && (
        <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                Storage &amp; Engine
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Active engine: <span className="font-semibold text-[var(--text-primary)]">{engineName}</span>
                {encoderInfo?.ffmpegVersion ? ` · ${encoderInfo.ffmpegVersion}` : ''}
              </p>
            </div>
            <Cpu className="h-4 w-4 text-[var(--accent-text)] shrink-0" aria-hidden="true" />
          </div>

          {encoderInfo && (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Detected Hardware Encoders &amp; FFmpeg
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    Preferred: <strong>{encoderInfo.preferred}</strong>
                    {encoderInfo.licensePath ? ' · Bundled GPL build (LICENSE.FFmpeg.txt)' : ''}
                  </div>
                </div>
                {onRefreshEncoders && (
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={async () => {
                      setBusyAction(true);
                      try {
                        await onRefreshEncoders();
                        setActionStatus('Re-tested hardware and software video encoders.');
                      } finally {
                        setBusyAction(false);
                      }
                    }}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busyAction ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>Re-test encoders</span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {encoderInfo.tested.map((t) => (
                  <span
                    key={t.encoder}
                    title={t.reason}
                    className={`font-mono-tabular inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ${
                      t.ok
                        ? 'bg-[var(--status-ok-bg)] text-[var(--status-ok-text)]'
                        : 'bg-[var(--bg-card)] text-[var(--text-muted)]'
                    }`}
                  >
                    <span>{t.encoder}</span>
                    <span>{t.ok ? 'verified' : 'unavailable'}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {onGetCleanCopiesStats && (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Caption clean copies
                  </div>
                  <div className="font-mono-tabular mt-0.5 text-[11px] text-[var(--text-secondary)]">
                    {cleanStats.count} {cleanStats.count === 1 ? 'file' : 'files'} ·{' '}
                    <strong>{formatBytes(cleanStats.totalBytes)}</strong> stored in app data
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                    Kept so you can edit captions later without re-cutting or losing quality.
                    Deleting clean copies never touches your captioned videos.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <span>Auto-delete after</span>
                    <Select
                      value={String(settings.cleanCopyAutoDeleteDays)}
                      aria-label="Auto-delete clean copies after"
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10) as 0 | 7 | 30 | 90;
                        updateAndFlash({
                          ...settings,
                          cleanCopyAutoDeleteDays: [0, 7, 30, 90].includes(val) ? val : 0,
                        });
                      }}
                      className="min-h-[36px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                    >
                      <option value="0">Never</option>
                      <option value="7">7 days</option>
                      <option value="30">30 days</option>
                      <option value="90">90 days</option>
                    </Select>
                  </label>

                  {onDeleteAllCleanCopies && !confirmDeleteAllClean && (
                    <button
                      type="button"
                      disabled={cleanStats.count === 0 || busyAction}
                      onClick={() => setConfirmDeleteAllClean(true)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--status-err-text)]/30 bg-[var(--status-err-bg)] px-3.5 text-xs font-semibold text-[var(--status-err-text)] disabled:opacity-45"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete all clean copies</span>
                    </button>
                  )}
                </div>
              </div>

              {onDeleteAllCleanCopies && confirmDeleteAllClean && (
                <div
                  role="alertdialog"
                  aria-label="Confirm delete all clean copies"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--status-err-text)]/30 bg-[var(--status-err-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--status-err-deep)]"
                >
                  <span>
                    Delete all {cleanStats.count} clean {cleanStats.count === 1 ? 'copy' : 'copies'}{' '}
                    (<strong className="font-mono-tabular">{formatBytes(cleanStats.totalBytes)}</strong>
                    )? Your visible and captioned videos will <strong>not</strong> be touched.
                    Caption editing and re-export will be disabled for affected clips, while .srt
                    export stays available.
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={async () => {
                        setBusyAction(true);
                        try {
                          const res = await onDeleteAllCleanCopies();
                          const nextStats = await onGetCleanCopiesStats();
                          setCleanStats(nextStats);
                          setActionStatus(
                            `Deleted ${res.deletedCount} clean ${res.deletedCount === 1 ? 'copy' : 'copies'} (${formatBytes(res.freedBytes)} freed). Captioned videos were not modified.`,
                          );
                        } finally {
                          setConfirmDeleteAllClean(false);
                          setBusyAction(false);
                        }
                      }}
                      className="min-h-[34px] rounded-full bg-[#B42318] px-3.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      Confirm delete all
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAllClean(false)}
                      className="min-h-[34px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-medium text-[var(--text-secondary)]"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="warn-size" className="font-semibold text-[var(--text-primary)]">
                  Large file confirmation threshold
                </label>
                <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                  {settings.fileSizeWarningMB} MB
                </span>
              </div>
              <RangeSlider
                id="warn-size"
                min={100}
                max={10000}
                step={100}
                value={settings.fileSizeWarningMB}
                ariaLabel="Large file confirmation threshold"
                onChange={(mb) =>
                  updateAndFlash({
                    ...settings,
                    fileSizeWarningMB: Math.round(mb),
                  })
                }
                className="mt-2 w-full"
              />
            </div>

            <div className="flex flex-wrap items-end justify-start sm:justify-end gap-2">
              <button
                type="button"
                onClick={handleExportSettings}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                onClick={() => fileImportRef.current?.click()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle-hover)]"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Import JSON</span>
              </button>
              <input
                ref={fileImportRef}
                type="file"
                accept="application/json,.json"
                onChange={handleImportSettings}
                className="hidden"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4">
            <div className="flex flex-wrap items-center gap-2">
              {confirmClearCache ? (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmClearCache(false);
                      await onClearAppCache();
                      setActionStatus('Cleared local clip library and queue history.');
                    }}
                    className="min-h-[38px] rounded-full bg-[#B42318] px-4 text-xs font-semibold text-white"
                  >
                    Confirm clear cache
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearCache(false)}
                    className="min-h-[38px] rounded-full border border-[var(--border-hairline)] px-4 text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearCache(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--status-err-text)]/30 bg-[var(--status-err-bg)] px-4 text-xs font-semibold text-[var(--status-err-text)]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Clear app cache</span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                updateAndFlash({ ...DEFAULT_SETTINGS });
                setActionStatus('Settings reset to defaults.');
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] px-4 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset to defaults</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
