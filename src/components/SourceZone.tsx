import {
  AlertCircle,
  Check,
  Database,
  FileVideo,
  FolderOpen,
  FolderSync,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { DragEvent, UIEvent, useMemo, useRef, useState } from 'react';
import { SourceStatus } from '../engine';
import { SourceVideo } from '../types/app';
import { formatBytes, formatDurationHuman } from '../utils/time';

export type SourceSortField = 'name' | 'duration' | 'size' | 'resolution' | 'status';

interface SourceZoneProps {
  sources: SourceVideo[];
  usedSourceIds: Set<string>;
  selectedSourceIds: string[];
  focusedSourceId: string | null;
  includeSubfolders: boolean;
  savedVideosFolder: string;
  probingProgress: { done: number; total: number } | null;
  onToggleIncludeSubfolders: (val: boolean) => void;
  onAddFiles: () => Promise<void>;
  onAddFolder: () => Promise<void>;
  onRescanSavedVideos: () => Promise<void>;
  onSimulateBulk: (count: number) => Promise<void>;
  onDropFiles: (files: File[]) => Promise<void>;
  onToggleSelectSource: (id: string) => void;
  onSelectAllFiltered: (ids: string[]) => void;
  onClearSelection: () => void;
  onFocusSource: (id: string) => void;
  onRemoveSources: (ids: string[]) => void;
}

const ROW_HEIGHT = 54;
const VIEWPORT_HEIGHT = 360;
const OVERSCAN = 6;

export function SourceZone({
  sources,
  usedSourceIds,
  selectedSourceIds,
  focusedSourceId,
  includeSubfolders,
  savedVideosFolder,
  probingProgress,
  onToggleIncludeSubfolders,
  onAddFiles,
  onAddFolder,
  onRescanSavedVideos,
  onSimulateBulk,
  onDropFiles,
  onToggleSelectSource,
  onSelectAllFiltered,
  onClearSelection,
  onFocusSource,
  onRemoveSources,
}: SourceZoneProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | SourceStatus>('all');
  const [sortBy, setSortBy] = useState<SourceSortField>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [isDragging, setIsDragging] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedSet = useMemo(() => new Set(selectedSourceIds), [selectedSourceIds]);

  const getDisplayStatus = (s: SourceVideo): SourceStatus => {
    if (s.status === 'unreadable') return 'unreadable';
    if (s.status === 'probing') return 'probing';
    if (usedSourceIds.has(s.id)) return 'used';
    return 'ready';
  };

  const counts = useMemo(() => {
    let ready = 0;
    let unreadable = 0;
    let used = 0;
    let probing = 0;
    for (const s of sources) {
      const st = getDisplayStatus(s);
      if (st === 'ready') ready++;
      else if (st === 'unreadable') unreadable++;
      else if (st === 'used') used++;
      else probing++;
    }
    return { ready, unreadable, used, probing };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, usedSourceIds]);

  const filteredSources = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = sources.filter((s) => {
      const st = getDisplayStatus(s);
      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (q) {
        return (
          s.name.toLowerCase().includes(q) ||
          s.relativePath.toLowerCase().includes(q)
        );
      }
      return true;
    });

    const sorted = [...list];
    const mul = sortDir === 'asc' ? 1 : -1;
    sorted.sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name) * mul;
      if (sortBy === 'duration') return ((a.duration ?? 0) - (b.duration ?? 0)) * mul;
      if (sortBy === 'size') return (a.sizeBytes - b.sizeBytes) * mul;
      if (sortBy === 'resolution') {
        const ra = (a.width ?? 0) * (a.height ?? 0);
        const rb = (b.width ?? 0) * (b.height ?? 0);
        return (ra - rb) * mul;
      }
      return getDisplayStatus(a).localeCompare(getDisplayStatus(b)) * mul;
    });

    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, searchQuery, statusFilter, sortBy, sortDir, usedSourceIds]);

  const visibleCount = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT);
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIdx = Math.min(filteredSources.length, startIdx + visibleCount + OVERSCAN * 2);
  const visibleRows = filteredSources.slice(startIdx, endIdx);
  const totalHeight = filteredSources.length * ROW_HEIGHT;

  const handleScroll = (e: UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  };

  const handleSortClick = (field: SourceSortField) => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir('asc');
    }
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = Array.from(e.dataTransfer.files).filter(
      (f) => f.type.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(f.name),
    );
    if (dropped.length > 0) {
      await onDropFiles(dropped);
    }
  };

  const allFilteredSelected =
    filteredSources.length > 0 && filteredSources.every((s) => selectedSet.has(s.id));

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`rounded-3xl border bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] space-y-4 transition-colors ${
        isDragging ? 'border-[#F26B35] ring-2 ring-[#F26B35]/30' : 'border-[var(--border-hairline)]'
      }`}
    >
      {/* Header & Source Acquisition Actions */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-display text-base font-bold text-[#141414]">
              Source files ({sources.length.toLocaleString()})
            </h2>
            {probingProgress && probingProgress.done < probingProgress.total && (
              <span className="font-mono-tabular text-xs font-semibold text-[#C24515]">
                Indexing {probingProgress.done.toLocaleString()} /{' '}
                {probingProgress.total.toLocaleString()}…
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[#5C5954]">
            Saved library: <span className="font-mono-tabular font-medium text-[#141414]">{savedVideosFolder}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>
              {counts.ready} ready, {counts.used} used
              {counts.unreadable > 0 ? `, ${counts.unreadable} unreadable` : ''}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onAddFiles}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#141414] px-4 py-1.5 text-xs font-semibold text-white whitespace-nowrap hover:bg-[#2A2A2A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add files</span>
          </button>

          <button
            type="button"
            onClick={onAddFolder}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] px-3.5 py-1.5 text-xs font-semibold text-[#141414] whitespace-nowrap hover:bg-[#EFECE6]"
          >
            <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add folder</span>
          </button>

          <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-white px-3 py-1.5 text-xs font-medium text-[#141414] select-none">
            <input
              type="checkbox"
              checked={includeSubfolders}
              onChange={(e) => onToggleIncludeSubfolders(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#141414]"
            />
            <span>Include subfolders</span>
          </label>

          <button
            type="button"
            onClick={onRescanSavedVideos}
            title={`Rescan ${savedVideosFolder}`}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-white px-3 py-1.5 text-xs font-medium text-[#5C5954] whitespace-nowrap hover:text-[#141414]"
          >
            <FolderSync className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Rescan Videos</span>
          </button>

          <button
            type="button"
            onClick={() => onSimulateBulk(2400)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[#FFF1EB] px-3 py-1.5 text-xs font-semibold text-[#C24515] whitespace-nowrap hover:bg-[#FFE4D7]"
          >
            <Database className="h-3.5 w-3.5" aria-hidden="true" />
            <span>+ 2,400 mock files</span>
          </button>
        </div>
      </div>

      {/* Indexing Progress Bar (Non-blocking) */}
      {probingProgress && probingProgress.done < probingProgress.total && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFECE6]">
          <div
            className="h-full rounded-full bg-[#F26B35] transition-[width] duration-150"
            style={{
              width: `${Math.max(4, Math.round((probingProgress.done / Math.max(1, probingProgress.total)) * 100))}%`,
            }}
          />
        </div>
      )}

      {/* Search, Status Filter Tabs, Sort, Multi-select Bulk Bar */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#78746E]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (containerRef.current) containerRef.current.scrollTop = 0;
              }}
              placeholder="Filter sources by name…"
              aria-label="Filter sources by name"
              className="min-h-[36px] w-full rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] pl-9 pr-3 text-xs text-[#141414] placeholder-[#78746E] focus:border-[#141414] focus:bg-white focus-visible:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Filter sources by status"
            className="inline-flex items-center gap-0.5 rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] p-0.5"
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'ready', label: 'Ready' },
                { id: 'used', label: 'Used' },
                { id: 'unreadable', label: 'Unreadable' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`min-h-[30px] rounded-full px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-[#141414] text-white'
                    : 'text-[#5C5954] hover:text-[#141414]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedSourceIds.length > 0 && (
            <>
              <span className="font-mono-tabular text-xs font-semibold text-[#141414]">
                {selectedSourceIds.length} selected
              </span>
              <button
                type="button"
                onClick={onClearSelection}
                className="min-h-[32px] rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium text-[#5C5954] hover:text-[#141414]"
              >
                Deselect
              </button>
              <button
                type="button"
                onClick={() => onRemoveSources(selectedSourceIds)}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-full bg-[#B42318] px-3 text-xs font-semibold text-white hover:bg-[#912018]"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>Remove</span>
              </button>
            </>
          )}

          <select
            value={`${sortBy}:${sortDir}`}
            onChange={(e) => {
              const [f, d] = e.target.value.split(':') as [SourceSortField, 'asc' | 'desc'];
              setSortBy(f);
              setSortDir(d);
            }}
            aria-label="Sort sources"
            className="min-h-[36px] rounded-full border border-[var(--border-hairline)] bg-[#F6F4F0] px-3 text-xs font-semibold text-[#141414]"
          >
            <option value="name:asc">Sort: Name A–Z</option>
            <option value="name:desc">Sort: Name Z–A</option>
            <option value="duration:desc">Sort: Longest</option>
            <option value="duration:asc">Sort: Shortest</option>
            <option value="size:desc">Sort: Largest</option>
            <option value="size:asc">Sort: Smallest</option>
            <option value="resolution:desc">Sort: Highest res</option>
            <option value="status:asc">Sort: Status</option>
          </select>
        </div>
      </div>

      {/* Virtualized Table */}
      {sources.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[#F6F4F0] px-6 py-10 text-center">
          <FileVideo className="h-7 w-7 text-[#78746E]" aria-hidden="true" />
          <p className="mt-2.5 text-sm font-semibold text-[#141414]">
            Drop video files or select a source folder
          </p>
          <p className="mt-1 text-xs text-[#5C5954]">
            Supports multi-file drag-and-drop, nested desktop folders, or bulk 2,400-file indexing simulation.
          </p>
        </div>
      ) : filteredSources.length === 0 ? (
        <div className="rounded-2xl bg-[#F6F4F0] px-4 py-8 text-center text-xs text-[#5C5954]">
          No sources match &ldquo;{searchQuery}&rdquo;.
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-white">
          {/* Header Row */}
          <div className="grid grid-cols-[36px_52px_minmax(180px,1.5fr)_84px_84px_100px_96px_38px] items-center gap-2 border-b border-[var(--border-hairline)] bg-[#F6F4F0] px-3 py-2 text-[11px] font-semibold text-[#5C5954]">
            <div className="flex items-center justify-center">
              <input
                type="checkbox"
                checked={allFilteredSelected}
                onChange={() =>
                  allFilteredSelected
                    ? onClearSelection()
                    : onSelectAllFiltered(filteredSources.map((s) => s.id))
                }
                aria-label="Select all filtered sources"
                className="h-3.5 w-3.5 accent-[#141414]"
              />
            </div>
            <div>Thumb</div>
            <button
              type="button"
              onClick={() => handleSortClick('name')}
              className="text-left hover:text-[#141414]"
            >
              Name {sortBy === 'name' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
            </button>
            <button
              type="button"
              onClick={() => handleSortClick('duration')}
              className="text-right hover:text-[#141414]"
            >
              Duration {sortBy === 'duration' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
            </button>
            <button
              type="button"
              onClick={() => handleSortClick('size')}
              className="text-right hover:text-[#141414]"
            >
              Size {sortBy === 'size' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
            </button>
            <button
              type="button"
              onClick={() => handleSortClick('resolution')}
              className="text-right hover:text-[#141414]"
            >
              Resolution {sortBy === 'resolution' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
            </button>
            <button
              type="button"
              onClick={() => handleSortClick('status')}
              className="text-left pl-2 hover:text-[#141414]"
            >
              Status
            </button>
            <div />
          </div>

          {/* Windowed Virtual Scroll Body */}
          <div
            ref={containerRef}
            onScroll={handleScroll}
            style={{ height: `${Math.min(VIEWPORT_HEIGHT, Math.max(ROW_HEIGHT * 2, totalHeight))}px` }}
            className="overflow-y-auto overflow-x-auto"
          >
            <div style={{ height: `${totalHeight}px`, position: 'relative', minWidth: '720px' }}>
              {visibleRows.map((source, localIdx) => {
                const index = startIdx + localIdx;
                const isSelected = selectedSet.has(source.id);
                const isFocused = focusedSourceId === source.id;
                const displayStatus = getDisplayStatus(source);

                return (
                  <div
                    key={source.id}
                    style={{
                      position: 'absolute',
                      top: `${index * ROW_HEIGHT}px`,
                      left: 0,
                      right: 0,
                      height: `${ROW_HEIGHT}px`,
                    }}
                    className={`grid grid-cols-[36px_52px_minmax(180px,1.5fr)_84px_84px_100px_96px_38px] items-center gap-2 border-b border-[var(--border-hairline)]/60 px-3 text-xs transition-colors ${
                      isFocused
                        ? 'bg-[#FFF1EB]/60'
                        : isSelected
                          ? 'bg-[#F9F8F6]'
                          : 'hover:bg-[#F9F8F6]'
                    }`}
                  >
                    <div className="flex items-center justify-center">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => onToggleSelectSource(source.id)}
                        aria-label={`Select ${source.name}`}
                        className="h-3.5 w-3.5 accent-[#141414]"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => onFocusSource(source.id)}
                      className="h-8 w-12 overflow-hidden rounded-lg bg-[#141414] shrink-0"
                    >
                      {source.thumbnailUrl ? (
                        <img
                          src={source.thumbnailUrl}
                          alt={source.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[#78746E]">
                          <FileVideo className="h-3.5 w-3.5" aria-hidden="true" />
                        </div>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onFocusSource(source.id)}
                      className="min-w-0 text-left"
                      title={source.errorReason || source.relativePath}
                    >
                      <div className="truncate font-semibold text-[#141414]">{source.name}</div>
                      <div className="truncate text-[11px] text-[#78746E]">
                        {source.folderName}
                        {source.codec ? ` · ${source.codec.toUpperCase()}` : ''}
                      </div>
                    </button>

                    <div className="font-mono-tabular text-right text-[#141414]">
                      {source.status === 'probing'
                        ? '…'
                        : source.duration
                          ? formatDurationHuman(source.duration)
                          : '--'}
                    </div>

                    <div className="font-mono-tabular text-right text-[#5C5954]">
                      {formatBytes(source.sizeBytes)}
                    </div>

                    <div className="font-mono-tabular text-right text-[#5C5954]">
                      {source.width && source.height ? `${source.width}×${source.height}` : '--'}
                    </div>

                    <div className="pl-2">
                      {displayStatus === 'ready' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#136F3E]">
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>Ready</span>
                        </span>
                      )}
                      {displayStatus === 'used' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#C24515]">
                          <Plus className="h-3 w-3" aria-hidden="true" />
                          <span>Used</span>
                        </span>
                      )}
                      {displayStatus === 'unreadable' && (
                        <span
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B42318]"
                          title={source.errorReason}
                        >
                          <AlertCircle className="h-3 w-3" aria-hidden="true" />
                          <span>Unreadable</span>
                        </span>
                      )}
                      {displayStatus === 'probing' && (
                        <span className="text-[11px] text-[#78746E]">Probing…</span>
                      )}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onRemoveSources([source.id])}
                        aria-label={`Remove ${source.name}`}
                        className="rounded-full p-1 text-[#78746E] hover:bg-[#FCECEC] hover:text-[#B42318]"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
