import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Download,
  Edit3,
  Film,
  Filter,
  FolderOpen,
  FolderSync,
  Grid,
  Layers,
  LayoutGrid,
  List,
  Play,
  Plus,
  Scissors,
  Search,
  Subtitles,
  Table,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { RATIOS } from '../utils/configLoader';
import {
  LibrarySortOption,
  LibraryViewMode,
  loadLastLibraryView,
  SavedClipRecord,
  saveLastLibraryView,
} from '../utils/storage';
import { QueueJob } from '../types/app';
import { formatBytes, formatDateShort, formatDurationHuman, formatShortTime } from '../utils/time';
import Select from '../components/Select';

interface LibraryPageProps {
  clips: SavedClipRecord[];
  jobs: QueueJob[];
  loading: boolean;
  defaultView: LibraryViewMode;
  defaultSort: LibrarySortOption;
  thumbnailSize: 'sm' | 'md' | 'lg';
  confirmBeforeDelete: boolean;
  outputDirName: string | null;
  scanningFolder: boolean;
  onRescanFolder: () => Promise<void>;
  onPlayClip: (clip: SavedClipRecord) => void;
  onSaveClip: (clip: SavedClipRecord) => void;
  onRevealClip?: (filePath: string) => Promise<void> | void;
  onAddCaptions?: (clip: SavedClipRecord) => void;
  onRenameClip: (id: string, newName: string) => Promise<void>;
  onDeleteClips: (ids: string[]) => Promise<void>;
  onGoToCreate: () => void;
  onGoToQueue: () => void;
}

type DateFilter = 'any' | 'today' | '7d' | '30d' | 'custom';
type SizeFilter = 'any' | 'under50' | '50to500' | 'over500' | 'custom';
type DurationFilter = 'any' | 'under30s' | '30to60s' | '1to5m' | 'over5m';

const MB = 1024 * 1024;

export function LibraryPage({
  clips,
  jobs,
  loading,
  defaultView,
  defaultSort,
  thumbnailSize,
  confirmBeforeDelete,
  outputDirName,
  scanningFolder,
  onRescanFolder,
  onPlayClip,
  onSaveClip,
  onRevealClip,
  onAddCaptions,
  onRenameClip,
  onDeleteClips,
  onGoToCreate,
  onGoToQueue,
}: LibraryPageProps) {
  const [viewMode, setViewMode] = useState<LibraryViewMode>(() =>
    loadLastLibraryView(defaultView),
  );
  const [sortBy, setSortBy] = useState<LibrarySortOption>(defaultSort);
  const [searchQuery, setSearchQuery] = useState('');

  // Filters state
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [dateFilter, setDateFilter] = useState<DateFilter>('any');
  const [customDateStart, setCustomDateStart] = useState('');
  const [customDateEnd, setCustomDateEnd] = useState('');
  const [sizeFilter, setSizeFilter] = useState<SizeFilter>('any');
  const [customSizeMinMB, setCustomSizeMinMB] = useState('');
  const [customSizeMaxMB, setCustomSizeMaxMB] = useState('');
  const [durationFilter, setDurationFilter] = useState<DurationFilter>('any');
  const [ratioFilter, setRatioFilter] = useState<string>('any');

  // Selection, rename, copy, delete
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    saveLastLibraryView(viewMode);
  }, [viewMode]);

  useEffect(() => {
    setSortBy(defaultSort);
  }, [defaultSort]);

  const runningJob = useMemo(
    () =>
      jobs.find((j) => j.status === 'running') ??
      jobs.find((j) => j.status === 'queued') ??
      null,
    [jobs],
  );
  const latestClip = clips[0] ?? null;
  const activeQueueCount = useMemo(
    () => jobs.filter((j) => j.status === 'running' || j.status === 'queued').length,
    [jobs],
  );

  // Filter & Sort logic
  const filteredClips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const list = clips.filter((clip) => {
      if (q) {
        const hit =
          clip.name.toLowerCase().includes(q) ||
          clip.fileName.toLowerCase().includes(q) ||
          clip.sourceName.toLowerCase().includes(q);
        if (!hit) return false;
      }

      if (ratioFilter !== 'any' && clip.layout !== ratioFilter) {
        return false;
      }

      // Date filter
      if (dateFilter === 'today') {
        if (clip.createdAt < startOfToday.getTime()) return false;
      } else if (dateFilter === '7d') {
        if (clip.createdAt < now - 7 * 86400_000) return false;
      } else if (dateFilter === '30d') {
        if (clip.createdAt < now - 30 * 86400_000) return false;
      } else if (dateFilter === 'custom') {
        if (customDateStart) {
          const minTs = new Date(customDateStart).getTime();
          if (Number.isFinite(minTs) && clip.createdAt < minTs) return false;
        }
        if (customDateEnd) {
          const maxTs = new Date(customDateEnd).getTime() + 86400_000 - 1;
          if (Number.isFinite(maxTs) && clip.createdAt > maxTs) return false;
        }
      }

      // Size filter
      if (sizeFilter === 'under50' && clip.sizeBytes >= 50 * MB) return false;
      if (sizeFilter === '50to500' && (clip.sizeBytes < 50 * MB || clip.sizeBytes > 500 * MB))
        return false;
      if (sizeFilter === 'over500' && clip.sizeBytes <= 500 * MB) return false;
      if (sizeFilter === 'custom') {
        const minB = customSizeMinMB ? parseFloat(customSizeMinMB) * MB : 0;
        const maxB = customSizeMaxMB ? parseFloat(customSizeMaxMB) * MB : Infinity;
        if (Number.isFinite(minB) && clip.sizeBytes < minB) return false;
        if (Number.isFinite(maxB) && clip.sizeBytes > maxB) return false;
      }

      // Duration filter
      if (durationFilter === 'under30s' && clip.durationSeconds >= 30) return false;
      if (
        durationFilter === '30to60s' &&
        (clip.durationSeconds < 30 || clip.durationSeconds > 60)
      )
        return false;
      if (
        durationFilter === '1to5m' &&
        (clip.durationSeconds <= 60 || clip.durationSeconds > 300)
      )
        return false;
      if (durationFilter === 'over5m' && clip.durationSeconds <= 300) return false;

      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'newest':
          return b.createdAt - a.createdAt;
        case 'oldest':
          return a.createdAt - b.createdAt;
        case 'name-asc':
          return a.fileName.localeCompare(b.fileName);
        case 'name-desc':
          return b.fileName.localeCompare(a.fileName);
        case 'duration-desc':
          return b.durationSeconds - a.durationSeconds;
        case 'duration-asc':
          return a.durationSeconds - b.durationSeconds;
        case 'size-desc':
          return b.sizeBytes - a.sizeBytes;
        case 'size-asc':
          return a.sizeBytes - b.sizeBytes;
        default:
          return b.createdAt - a.createdAt;
      }
    });

    return sorted;
  }, [
    clips,
    searchQuery,
    ratioFilter,
    dateFilter,
    customDateStart,
    customDateEnd,
    sizeFilter,
    customSizeMinMB,
    customSizeMaxMB,
    durationFilter,
    sortBy,
  ]);

  // Active filter chips
  const activeFilterChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onClear: () => void }> = [];
    if (dateFilter !== 'any') {
      const labelMap: Record<DateFilter, string> = {
        any: '',
        today: 'Date: Today',
        '7d': 'Date: Past 7 days',
        '30d': 'Date: Past 30 days',
        custom: `Date: ${customDateStart || '…'} to ${customDateEnd || '…'}`,
      };
      chips.push({
        key: 'date',
        label: labelMap[dateFilter],
        onClear: () => {
          setDateFilter('any');
          setCustomDateStart('');
          setCustomDateEnd('');
        },
      });
    }
    if (sizeFilter !== 'any') {
      const labelMap: Record<SizeFilter, string> = {
        any: '',
        under50: 'Size: < 50 MB',
        '50to500': 'Size: 50–500 MB',
        over500: 'Size: > 500 MB',
        custom: `Size: ${customSizeMinMB || '0'}–${customSizeMaxMB || '∞'} MB`,
      };
      chips.push({
        key: 'size',
        label: labelMap[sizeFilter],
        onClear: () => {
          setSizeFilter('any');
          setCustomSizeMinMB('');
          setCustomSizeMaxMB('');
        },
      });
    }
    if (durationFilter !== 'any') {
      const labelMap: Record<DurationFilter, string> = {
        any: '',
        under30s: 'Duration: < 30s',
        '30to60s': 'Duration: 30–60s',
        '1to5m': 'Duration: 1–5 min',
        over5m: 'Duration: > 5 min',
      };
      chips.push({
        key: 'duration',
        label: labelMap[durationFilter],
        onClear: () => setDurationFilter('any'),
      });
    }
    if (ratioFilter !== 'any') {
      chips.push({
        key: 'ratio',
        label: `Ratio: ${ratioFilter === 'original' ? 'Original' : ratioFilter}`,
        onClear: () => setRatioFilter('any'),
      });
    }
    return chips;
  }, [
    dateFilter,
    customDateStart,
    customDateEnd,
    sizeFilter,
    customSizeMinMB,
    customSizeMaxMB,
    durationFilter,
    ratioFilter,
  ]);

  const clearAllFilters = () => {
    setSearchQuery('');
    setDateFilter('any');
    setCustomDateStart('');
    setCustomDateEnd('');
    setSizeFilter('any');
    setCustomSizeMinMB('');
    setCustomSizeMaxMB('');
    setDurationFilter('any');
    setRatioFilter('any');
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAllVisible = () => {
    const visibleIds = filteredClips.map((c) => c.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const requestDelete = async (ids: string[]) => {
    if (ids.length === 0) return;
    if (!confirmBeforeDelete) {
      setDeleting(true);
      try {
        await onDeleteClips(ids);
        setSelectedIds((prev) => prev.filter((id) => !ids.includes(id)));
      } finally {
        setDeleting(false);
      }
      return;
    }
    setConfirmDeleteIds(ids);
  };

  const executeConfirmDelete = async () => {
    if (!confirmDeleteIds) return;
    setDeleting(true);
    try {
      await onDeleteClips(confirmDeleteIds);
      setSelectedIds((prev) => prev.filter((id) => !confirmDeleteIds.includes(id)));
    } finally {
      setDeleting(false);
      setConfirmDeleteIds(null);
    }
  };

  const handleCopyName = async (clip: SavedClipRecord) => {
    try {
      await navigator.clipboard.writeText(clip.fileName);
      setCopiedId(clip.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === clip.id ? null : curr)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const startRename = (clip: SavedClipRecord) => {
    setRenamingId(clip.id);
    setRenameText(clip.fileName.replace(/\.[^.]+$/, ''));
  };

  const commitRename = async (clip: SavedClipRecord) => {
    const trimmed = renameText.trim();
    setRenamingId(null);
    if (!trimmed || trimmed === clip.fileName.replace(/\.[^.]+$/, '')) return;
    await onRenameClip(clip.id, trimmed);
  };

  const thumbHeightClass =
    thumbnailSize === 'sm' ? 'h-32' : thumbnailSize === 'lg' ? 'h-56' : 'h-40';

  return (
    <section className="mx-auto max-w-[1260px] space-y-6 px-6 py-8">
      {/* Page Title */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Clip archive</p>
          <h1 className="font-display mt-0.5 text-2xl font-bold text-[var(--text-primary)]">Library</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {outputDirName && (
            <button
              type="button"
              disabled={scanningFolder}
              onClick={onRescanFolder}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <FolderSync className={`h-3.5 w-3.5 ${scanningFolder ? 'animate-spin' : ''}`} />
              <span>{scanningFolder ? 'Scanning…' : `Rescan ${outputDirName}`}</span>
            </button>
          )}
          <span className="font-mono-tabular text-xs font-semibold text-[var(--text-secondary)]">
            {filteredClips.length === clips.length
              ? `${clips.length} ${clips.length === 1 ? 'clip' : 'clips'}`
              : `${filteredClips.length} of ${clips.length} clips`}
          </span>
        </div>
      </div>

      {/* Primary Near-Black Hero Card: Active Job or Latest Clip */}
      <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-hero)] p-7 text-white shadow-[0_8px_24px_rgba(20,20,20,0.08)]">
        {runningJob ? (
          <div className="space-y-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 text-xs text-[#A8A39B]">
                  <span>{runningJob.status === 'running' ? 'Active job' : 'Next in queue'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{runningJob.sourceName}</span>
                </div>
                <h2 className="font-display mt-1.5 truncate text-2xl font-bold text-white">
                  {runningJob.cutInput.outputName}
                </h2>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <div className="text-xs text-[#A8A39B]">Progress</div>
                <div className="font-mono-tabular mt-0.5 text-3xl font-bold text-[#F26B35]">
                  {runningJob.progress}%
                </div>
              </div>
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-[#2A2A2A]">
              <div
                className="h-full rounded-full bg-[#F26B35] transition-[width] duration-150"
                style={{ width: `${Math.max(4, runningJob.progress)}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onGoToCreate}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-[#141414] hover:bg-[#EFECE6]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>New clip</span>
              </button>
              <button
                type="button"
                onClick={onGoToQueue}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[#333333] bg-[#222222] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#2E2E2E]"
              >
                <Layers className="h-4 w-4 text-[#F26B35]" aria-hidden="true" />
                <span>View queue ({activeQueueCount})</span>
              </button>
            </div>
          </div>
        ) : latestClip ? (
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-[#A8A39B]">
                <span>Latest clip</span>
                <span aria-hidden="true">·</span>
                <span className="truncate">{latestClip.sourceName}</span>
              </div>
              <h2 className="font-display mt-1.5 truncate text-2xl font-bold text-white">
                {latestClip.fileName}
              </h2>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onGoToCreate}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-white px-5 py-2 text-sm font-semibold text-[#141414] hover:bg-[#EFECE6]"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>New clip</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(latestClip.missing)}
                  onClick={() => onPlayClip(latestClip)}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-[#333333] bg-[#222222] px-5 py-2 text-sm font-medium text-white hover:bg-[#2E2E2E] disabled:opacity-45"
                >
                  <Play className="h-4 w-4 text-[#F26B35]" aria-hidden="true" />
                  <span>{latestClip.missing ? 'Missing on disk' : 'Play latest'}</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-6 shrink-0">
              <div>
                <div className="text-xs text-[#A8A39B]">Duration</div>
                <div className="font-mono-tabular mt-0.5 text-2xl font-bold text-white">
                  {formatShortTime(latestClip.durationSeconds)}
                </div>
              </div>
              <div className="h-8 w-px bg-[#2C2C2C]" aria-hidden="true" />
              <div>
                <div className="text-xs text-[#A8A39B]">Ratio</div>
                <div className="font-mono-tabular mt-0.5 text-2xl font-bold text-[#F26B35]">
                  {latestClip.layout === 'original' ? 'Orig' : latestClip.layout}
                </div>
              </div>
              <div className="h-8 w-px bg-[#2C2C2C]" aria-hidden="true" />
              <div>
                <div className="text-xs text-[#A8A39B]">Size</div>
                <div className="font-mono-tabular mt-0.5 text-2xl font-bold text-white">
                  {formatBytes(latestClip.sizeBytes)}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-xs text-[#A8A39B]">Local video clipper</div>
              <h2 className="font-display mt-1.5 text-2xl font-bold text-white">
                Ready for your first clip
              </h2>
              <p className="mt-1.5 max-w-lg text-sm text-[#A8A39B]">
                Add local sources in Create, match batch cuts, and export straight to your folder.
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToCreate}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#141414] whitespace-nowrap shrink-0 hover:bg-[#EFECE6]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>New clip</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Library Container */}
      <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-5">
        {/* Top Toolbar: Search, Filter Toggle, Sort, View Switcher */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px] max-w-md">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by clip name or source file…"
                aria-label="Search clips"
                className="min-h-[42px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] pl-10 pr-4 text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--border-strong)] focus:bg-[var(--bg-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowFiltersPanel((s) => !s)}
              aria-expanded={showFiltersPanel}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold transition-colors ${
                showFiltersPanel || activeFilterChips.length > 0
                  ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-input)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Filters</span>
              {activeFilterChips.length > 0 && (
                <span className="font-mono-tabular rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[11px] font-bold text-[#141414]">
                  {activeFilterChips.length}
                </span>
              )}
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Sort Select */}
            <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span className="hidden sm:inline">Sort:</span>
              <Select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as LibrarySortOption)}
                aria-label="Sort clips"
                className="min-h-[40px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--border-strong)] focus-visible:outline-none"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="name-asc">Name A–Z</option>
                <option value="name-desc">Name Z–A</option>
                <option value="duration-desc">Duration longest</option>
                <option value="duration-asc">Duration shortest</option>
                <option value="size-desc">Size largest</option>
                <option value="size-asc">Size smallest</option>
              </Select>
            </label>

            {/* 4-View Switcher */}
            <div
              role="group"
              aria-label="Library view mode"
              className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1"
            >
              {(
                [
                  { id: 'grid', label: 'Grid', icon: Grid },
                  { id: 'list', label: 'List', icon: List },
                  { id: 'compact', label: 'Compact', icon: Table },
                  { id: 'large', label: 'Large', icon: LayoutGrid },
                ] as Array<{ id: LibraryViewMode; label: string; icon: typeof Grid }>
              ).map((v) => {
                const Icon = v.icon;
                const active = viewMode === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setViewMode(v.id)}
                    title={v.label}
                    aria-label={`${v.label} view`}
                    aria-pressed={active}
                    className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden xl:inline">{v.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Dropdown Filter Panel */}
        {showFiltersPanel && (
          <div className="grid grid-cols-1 gap-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] p-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Date */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[var(--text-primary)]">Date</label>
              <Select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value as DateFilter)}
                className="min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs text-[var(--text-primary)]"
              >
                <option value="any">Any date</option>
                <option value="today">Today</option>
                <option value="7d">Past 7 days</option>
                <option value="30d">Past 30 days</option>
                <option value="custom">Custom range</option>
              </Select>
              {dateFilter === 'custom' && (
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <input
                    type="date"
                    value={customDateStart}
                    onChange={(e) => setCustomDateStart(e.target.value)}
                    aria-label="Start date"
                    className="min-h-[34px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[11px] text-[var(--text-primary)]"
                  />
                  <input
                    type="date"
                    value={customDateEnd}
                    onChange={(e) => setCustomDateEnd(e.target.value)}
                    aria-label="End date"
                    className="min-h-[34px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[11px] text-[var(--text-primary)]"
                  />
                </div>
              )}
            </div>

            {/* Size */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[var(--text-primary)]">File size</label>
              <Select
                value={sizeFilter}
                onChange={(e) => setSizeFilter(e.target.value as SizeFilter)}
                className="min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs text-[var(--text-primary)]"
              >
                <option value="any">Any size</option>
                <option value="under50">Under 50 MB</option>
                <option value="50to500">50–500 MB</option>
                <option value="over500">Over 500 MB</option>
                <option value="custom">Custom (MB)</option>
              </Select>
              {sizeFilter === 'custom' && (
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <input
                    type="number"
                    min={0}
                    placeholder="Min MB"
                    value={customSizeMinMB}
                    onChange={(e) => setCustomSizeMinMB(e.target.value)}
                    className="font-mono-tabular min-h-[34px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)]"
                  />
                  <input
                    type="number"
                    min={0}
                    placeholder="Max MB"
                    value={customSizeMaxMB}
                    onChange={(e) => setCustomSizeMaxMB(e.target.value)}
                    className="font-mono-tabular min-h-[34px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)]"
                  />
                </div>
              )}
            </div>

            {/* Duration */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[var(--text-primary)]">Duration</label>
              <Select
                value={durationFilter}
                onChange={(e) => setDurationFilter(e.target.value as DurationFilter)}
                className="min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs text-[var(--text-primary)]"
              >
                <option value="any">Any duration</option>
                <option value="under30s">Under 30s</option>
                <option value="30to60s">30–60s</option>
                <option value="1to5m">1–5 min</option>
                <option value="over5m">Over 5 min</option>
              </Select>
            </div>

            {/* Aspect Ratio */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-[var(--text-primary)]">Aspect ratio</label>
              <Select
                value={ratioFilter}
                onChange={(e) => setRatioFilter(e.target.value)}
                className="min-h-[38px] w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs text-[var(--text-primary)]"
              >
                <option value="any">Any ratio</option>
                {RATIOS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id === 'original' ? 'Original' : `${r.id} · ${r.label}`}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        )}

        {/* Active Filter Chips + Bulk Selection Bar */}
        {(activeFilterChips.length > 0 || selectedIds.length > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4">
            <div className="flex flex-wrap items-center gap-2">
              {activeFilterChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.onClear}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--accent-soft-hover)]"
                >
                  <span>{chip.label}</span>
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              ))}
              {activeFilterChips.length > 0 && (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline px-2 py-1"
                >
                  Clear filters
                </button>
              )}
            </div>

            {selectedIds.length > 0 && (
              <div className="flex items-center gap-2">
                <span className="font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">
                  {selectedIds.length} selected
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="min-h-[34px] rounded-full border border-[var(--border-hairline)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  Deselect
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => requestDelete(selectedIds)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-[#B42318] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#912018] disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Delete selected</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Inline Bulk/Single Confirm Banner */}
        {confirmDeleteIds && (
          <div
            role="alertdialog"
            aria-label="Confirm clip deletion"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--status-err-text)]/30 bg-[var(--status-err-bg)] px-4 py-3 text-sm text-[var(--status-err-deep)]"
          >
            <span className="font-medium">
              Delete {confirmDeleteIds.length}{' '}
              {confirmDeleteIds.length === 1 ? 'clip' : 'clips'} permanently from your library
              {outputDirName ? ' (and output folder if present)' : ''}?
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={executeConfirmDelete}
                className="min-h-[36px] rounded-full bg-[#B42318] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#912018] disabled:opacity-50"
              >
                {deleting ? 'Deleting…' : 'Confirm delete'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteIds(null)}
                className="min-h-[36px] rounded-full border border-[var(--status-err-text)]/30 bg-[var(--bg-card)] px-4 py-1.5 text-xs font-semibold text-[var(--text-primary)]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="h-56 animate-pulse rounded-2xl bg-[var(--bg-input)]" />
            ))}
          </div>
        )}

        {/* Empty State: No clips yet */}
        {!loading && clips.length === 0 && (
          <div className="flex flex-col items-center justify-center py-14 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--bg-input)] text-[var(--text-primary)]">
              <Film className="h-6 w-6" aria-hidden="true" />
            </div>
            <h3 className="font-display mt-4 text-base font-bold text-[var(--text-primary)]">
              No clips yet
            </h3>
            <p className="mt-1 max-w-sm text-sm text-[var(--text-secondary)]">
              Cut clips in Create or pick an output folder with existing clips in Settings.
            </p>
            <button
              type="button"
              onClick={onGoToCreate}
              className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-5 py-2.5 text-sm font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
            >
              <Scissors className="h-4 w-4" aria-hidden="true" />
              <span>Create first clip</span>
            </button>
          </div>
        )}

        {/* Empty State: No results for search/filter */}
        {!loading && clips.length > 0 && filteredClips.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              No results for this search or filter.
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Try adjusting your search query, date range, or aspect ratio filter.
            </p>
            <button
              type="button"
              onClick={clearAllFilters}
              className="mt-4 min-h-[40px] rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              Clear filters
            </button>
          </div>
        )}

        {/* Select-All Bar when clips are visible */}
        {!loading && filteredClips.length > 0 && viewMode !== 'compact' && (
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <label className="inline-flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={
                  filteredClips.length > 0 &&
                  filteredClips.every((c) => selectedIds.includes(c.id))
                }
                onChange={toggleSelectAllVisible}
                className="h-4 w-4 rounded accent-[var(--accent)]"
              />
              <span>Select all visible ({filteredClips.length})</span>
            </label>
          </div>
        )}

        {/* VIEW 1 & 4: GRID / LARGE PREVIEW */}
        {!loading && filteredClips.length > 0 && (viewMode === 'grid' || viewMode === 'large') && (
          <div
            className={`grid gap-5 ${
              viewMode === 'large'
                ? 'grid-cols-1 md:grid-cols-2'
                : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
            }`}
          >
            {filteredClips.map((clip) => {
              const isSelected = selectedIds.includes(clip.id);
              const isRenaming = renamingId === clip.id;

              return (
                <article
                  key={clip.id}
                  className={`group flex flex-col overflow-hidden rounded-2xl border bg-[var(--bg-surface-soft)] transition-all ${
                    isSelected
                      ? 'border-[var(--border-strong)] ring-1 ring-[var(--border-strong)]'
                      : 'border-[var(--border-hairline)] hover:border-[var(--border-hover)]'
                  }`}
                >
                  {/* Thumbnail Stage */}
                  <div
                    className={`relative w-full overflow-hidden bg-[#141414] ${
                      viewMode === 'large' ? 'h-64' : thumbHeightClass
                    }`}
                  >
                    {clip.thumbnailDataUrl ? (
                      <img
                        src={clip.thumbnailDataUrl}
                        alt={clip.fileName}
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#78746E]">
                        <Film className="h-8 w-8" aria-hidden="true" />
                      </div>
                    )}

                    {/* Top-left selection checkbox */}
                    <label className="absolute left-3 top-3 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-white/90 shadow-sm">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(clip.id)}
                        aria-label={`Select ${clip.fileName}`}
                        className="h-3.5 w-3.5 accent-[#141414]"
                      />
                    </label>

                    {/* Play center overlay button */}
                    {!clip.missing ? (
                      <button
                        type="button"
                        onClick={() => onPlayClip(clip)}
                        aria-label={`Play ${clip.fileName}`}
                        className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors hover:bg-black/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
                      >
                        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#141414]/85 text-white opacity-90 shadow-md transition-transform group-hover:scale-105">
                          <Play className="ml-0.5 h-4 w-4 text-[#F26B35]" aria-hidden="true" />
                        </span>
                      </button>
                    ) : (
                      <span className="pointer-events-none absolute right-2.5 top-3 inline-flex items-center gap-1 rounded-full bg-[#B42318]/90 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                        <span>Missing on disk</span>
                      </span>
                    )}

                    {/* Bottom-right duration chip */}
                    <span className="font-mono-tabular pointer-events-none absolute bottom-2.5 right-2.5 rounded-full bg-[#141414]/85 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                      {formatShortTime(clip.durationSeconds)}
                    </span>
                  </div>

                  {/* Card Info */}
                  <div className="flex flex-1 flex-col justify-between bg-[var(--bg-card)] p-4">
                    <div>
                      {isRenaming ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(clip);
                              if (e.key === 'Escape') setRenamingId(null);
                            }}
                            onBlur={() => commitRename(clip)}
                            aria-label="New clip name"
                            className="min-h-[34px] flex-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)]"
                          />
                        </div>
                      ) : (
                        <h3 className="truncate text-sm font-bold text-[var(--text-primary)]" title={clip.fileName}>
                          {clip.fileName}
                        </h3>
                      )}

                      <p className="mt-1 truncate text-xs text-[var(--text-secondary)]">
                        {clip.sourceName}
                      </p>
                      <p className="font-mono-tabular mt-1.5 text-[11px] text-[var(--text-muted)]">
                        {clip.layout === 'original' ? 'Original' : clip.layout} ·{' '}
                        {formatBytes(clip.sizeBytes)} · {formatDateShort(clip.createdAt)}
                      </p>
                      {clip.missing && (
                        <p className="mt-1.5 text-[11px] font-semibold text-[var(--status-err-text)]">
                          File moved or deleted from disk
                        </p>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border-hairline)] pt-3">
                      <div className="flex items-center gap-1.5">
                        {clip.filePath && window.clipperDesktop && onRevealClip ? (
                          <button
                            type="button"
                            disabled={Boolean(clip.missing)}
                            onClick={() => onRevealClip(clip.filePath!)}
                            title="Show in folder"
                            aria-label={`Show ${clip.fileName} in folder`}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                          >
                            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Show in folder</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(clip.missing)}
                            onClick={() => onSaveClip(clip)}
                            title="Save / Download"
                            aria-label={`Save ${clip.fileName}`}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Save</span>
                          </button>
                        )}
                        {onAddCaptions && (
                          <button
                            type="button"
                            disabled={Boolean(clip.missing)}
                            onClick={() => onAddCaptions(clip)}
                            title="Add captions"
                            aria-label={`Add captions to ${clip.fileName}`}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                          >
                            <Subtitles className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
                            <span>Add captions</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyName(clip)}
                          title="Copy filename"
                          aria-label={`Copy name ${clip.fileName}`}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        >
                          {copiedId === clip.id ? (
                            <>
                              <Check className="h-3 w-3 text-[var(--status-ok-text)]" aria-hidden="true" />
                              <span className="text-[var(--status-ok-text)]">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" aria-hidden="true" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startRename(clip)}
                          title="Rename"
                          aria-label={`Rename ${clip.fileName}`}
                          className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => requestDelete([clip.id])}
                          title="Delete"
                          aria-label={`Delete ${clip.fileName}`}
                          className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--status-err-bg)] hover:text-[var(--status-err-text)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* VIEW 2: LIST (Horizontal Rows with Thumbnails) */}
        {!loading && filteredClips.length > 0 && viewMode === 'list' && (
          <div className="space-y-2.5">
            {filteredClips.map((clip) => {
              const isSelected = selectedIds.includes(clip.id);
              const isRenaming = renamingId === clip.id;

              return (
                <div
                  key={clip.id}
                  className={`flex flex-col gap-3 rounded-2xl border p-3.5 sm:flex-row sm:items-center sm:justify-between ${
                    isSelected
                      ? 'border-[var(--border-strong)] bg-[var(--bg-surface-soft)] ring-1 ring-[var(--border-strong)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] hover:bg-[var(--bg-surface-soft)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelect(clip.id)}
                      aria-label={`Select ${clip.fileName}`}
                      className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                    <button
                      type="button"
                      disabled={Boolean(clip.missing)}
                      onClick={() => onPlayClip(clip)}
                      className="relative h-14 w-24 shrink-0 overflow-hidden rounded-xl bg-[#141414] disabled:opacity-50"
                    >
                      {clip.thumbnailDataUrl ? (
                        <img
                          src={clip.thumbnailDataUrl}
                          alt={clip.fileName}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[#78746E]">
                          <Film className="h-4 w-4" aria-hidden="true" />
                        </div>
                      )}
                    </button>
                    <div className="min-w-0">
                      {isRenaming ? (
                        <input
                          type="text"
                          autoFocus
                          value={renameText}
                          onChange={(e) => setRenameText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(clip);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          onBlur={() => commitRename(clip)}
                          className="min-h-[32px] rounded-full border border-[var(--border-strong)] bg-[var(--bg-input)] px-3 text-sm font-semibold text-[var(--text-primary)]"
                        />
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-bold text-[var(--text-primary)]">
                            {clip.fileName}
                          </span>
                          {clip.missing && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-err-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-err-text)]">
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                              <span>Missing on disk</span>
                            </span>
                          )}
                        </div>
                      )}
                      <div className="font-mono-tabular mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                        <span>{clip.sourceName}</span>
                        <span>·</span>
                        <span>{formatDurationHuman(clip.durationSeconds)}</span>
                        <span>·</span>
                        <span>{clip.layout === 'original' ? 'Original' : clip.layout}</span>
                        <span>·</span>
                        <span>{formatBytes(clip.sizeBytes)}</span>
                        <span>·</span>
                        <span>{formatDateShort(clip.createdAt)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={Boolean(clip.missing)}
                      onClick={() => onPlayClip(clip)}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-3.5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Play</span>
                    </button>
                    {clip.filePath && window.clipperDesktop && onRevealClip ? (
                      <button
                        type="button"
                        disabled={Boolean(clip.missing)}
                        onClick={() => onRevealClip(clip.filePath!)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                      >
                        <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Show in folder</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={Boolean(clip.missing)}
                        onClick={() => onSaveClip(clip)}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Save</span>
                      </button>
                    )}
                    {onAddCaptions && (
                      <button
                        type="button"
                        disabled={Boolean(clip.missing)}
                        onClick={() => onAddCaptions(clip)}
                        aria-label={`Add captions to ${clip.fileName}`}
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                      >
                        <Subtitles className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
                        <span>Add captions</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCopyName(clip)}
                      aria-label={`Copy ${clip.fileName}`}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {copiedId === clip.id ? (
                        <Check className="h-3.5 w-3.5 text-[var(--status-ok-text)]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => startRename(clip)}
                      aria-label={`Rename ${clip.fileName}`}
                      className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => requestDelete([clip.id])}
                      aria-label={`Delete ${clip.fileName}`}
                      className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--status-err-text)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* VIEW 3: COMPACT TABLE (Dense Rows with Columns) */}
        {!loading && filteredClips.length > 0 && viewMode === 'compact' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] font-semibold text-[var(--text-muted)]">
                  <th className="w-9 py-2.5 pr-2">
                    <input
                      type="checkbox"
                      aria-label="Select all clips"
                      checked={
                        filteredClips.length > 0 &&
                        filteredClips.every((c) => selectedIds.includes(c.id))
                      }
                      onChange={toggleSelectAllVisible}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                  </th>
                  <th className="py-2.5 pr-3">Clip</th>
                  <th className="px-3 py-2.5">Source</th>
                  <th className="px-3 py-2.5 text-right">Duration</th>
                  <th className="px-3 py-2.5">Ratio</th>
                  <th className="px-3 py-2.5 text-right">Size</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="py-2.5 pl-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredClips.map((clip) => {
                  const isSelected = selectedIds.includes(clip.id);
                  const isRenaming = renamingId === clip.id;

                  return (
                    <tr
                      key={clip.id}
                      className={isSelected ? 'bg-[var(--accent-soft)]/50' : 'hover:bg-[var(--bg-surface-soft)]'}
                    >
                      <td className="py-2.5 pr-2">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(clip.id)}
                          aria-label={`Select ${clip.fileName}`}
                          className="h-3.5 w-3.5 accent-[var(--accent)]"
                        />
                      </td>
                      <td className="py-2.5 pr-3 font-semibold text-[var(--text-primary)]">
                        {isRenaming ? (
                          <input
                            type="text"
                            autoFocus
                            value={renameText}
                            onChange={(e) => setRenameText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(clip);
                              if (e.key === 'Escape') setRenamingId(null);
                            }}
                            onBlur={() => commitRename(clip)}
                            className="rounded-full border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1 text-xs text-[var(--text-primary)]"
                          />
                        ) : (
                          <div className="flex items-center gap-2">
                            <span>{clip.fileName}</span>
                            {clip.missing && (
                              <span className="rounded-full bg-[var(--status-err-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-err-text)]">
                                Missing
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[var(--text-secondary)] max-w-[160px] truncate">
                        {clip.sourceName}
                      </td>
                      <td className="font-mono-tabular px-3 py-2.5 text-right font-semibold text-[var(--text-primary)]">
                        {formatDurationHuman(clip.durationSeconds)}
                      </td>
                      <td className="font-mono-tabular px-3 py-2.5 text-[var(--text-primary)]">
                        {clip.layout === 'original' ? 'Original' : clip.layout}
                      </td>
                      <td className="font-mono-tabular px-3 py-2.5 text-right text-[var(--text-secondary)]">
                        {formatBytes(clip.sizeBytes)}
                      </td>
                      <td className="font-mono-tabular px-3 py-2.5 text-[var(--text-secondary)] whitespace-nowrap">
                        {formatDateShort(clip.createdAt)}
                      </td>
                      <td className="py-2.5 pl-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            disabled={Boolean(clip.missing)}
                            onClick={() => onPlayClip(clip)}
                            aria-label={`Play ${clip.fileName}`}
                            className="rounded-full bg-[var(--btn-primary-bg)] px-2.5 py-1 font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
                          >
                            Play
                          </button>
                          {clip.filePath && window.clipperDesktop && onRevealClip ? (
                            <button
                              type="button"
                              disabled={Boolean(clip.missing)}
                              onClick={() => onRevealClip(clip.filePath!)}
                              aria-label={`Show ${clip.fileName} in folder`}
                              className="rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                            >
                              Folder
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(clip.missing)}
                              onClick={() => onSaveClip(clip)}
                              aria-label={`Save ${clip.fileName}`}
                              className="rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                            >
                              Save
                            </button>
                          )}
                          {onAddCaptions && (
                            <button
                              type="button"
                              disabled={Boolean(clip.missing)}
                              onClick={() => onAddCaptions(clip)}
                              aria-label={`Add captions to ${clip.fileName}`}
                              className="rounded-full border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-45"
                            >
                              Captions
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCopyName(clip)}
                            aria-label={`Copy ${clip.fileName}`}
                            className="rounded-full p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            {copiedId === clip.id ? (
                              <Check className="h-3.5 w-3.5 text-[var(--status-ok-text)]" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => startRename(clip)}
                            aria-label={`Rename ${clip.fileName}`}
                            className="rounded-full p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => requestDelete([clip.id])}
                            aria-label={`Delete ${clip.fileName}`}
                            className="rounded-full p-1 text-[var(--text-muted)] hover:text-[var(--status-err-text)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
