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
import { DragEvent, UIEvent, useEffect, useMemo, useRef, useState } from 'react';
import { SourceStatus } from '../engine';
import { SourceVideo } from '../types/app';
import { formatBytes, formatDurationHuman } from '../utils/time';
import Select from './Select';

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
const TABLE_GRID =
  'grid-cols-[36px_52px_minmax(180px,1.5fr)_84px_88px_104px_96px_38px]';
const HIDE_SCROLLBAR = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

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

  useEffect(() => {
    setScrollTop(0);
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }, [searchQuery, statusFilter, sortBy, sortDir]);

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
      className={`min-w-0 space-y-4 overflow-hidden rounded-3xl border bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)] transition-colors ${
        isDragging
          ? 'border-[#F26B35] ring-2 ring-[#F26B35]/30'
          : 'border-[var(--border-hairline)]'
      }`}
    >
      {/* Header & Source Acquisition Actions */}
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)]/70 pb-3.5 xl:flex-row xl:items-center xl:justify-between xl:gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-base font-bold tracking-tight text-[var(--text-primary)]">
              Source files ({sources.length.toLocaleString()})
            </h2>
            {probingProgress && probingProgress.done < probingProgress.total && (
              <span className="font-mono-tabular rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                Indexing {probingProgress.done.toLocaleString()} /{' '}
                {probingProgress.total.toLocaleString()}…
              </span>
            )}
          </div>
          <p className="mt-1 truncate text-xs text-[var(--text-secondary)]">
            Saved library:{' '}
            <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
              {savedVideosFolder}
            </span>
            <span className="mx-1.5 text-[var(--text-faint)]" aria-hidden="true">
              ·
            </span>
            <span className="font-mono-tabular">
              {counts.ready} ready, {counts.used} used
              {counts.unreadable > 0 ? `, ${counts.unreadable} unreadable` : ''}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={onAddFiles}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--btn-primary-bg)] px-3.5 text-xs font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F26B35]"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Add files</span>
          </button>

          <button
            type="button"
            onClick={onAddFolder}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)]"
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Add folder</span>
          </button>

          <label className="inline-flex h-9 cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-input)]">
            <input
              type="checkbox"
              checked={includeSubfolders}
              onChange={(e) => onToggleIncludeSubfolders(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#F26B35]"
            />
            <span>Subfolders</span>
          </label>

          <button
            type="button"
            onClick={onRescanSavedVideos}
            title={`Rescan ${savedVideosFolder}`}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)]"
          >
            <FolderSync className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Rescan</span>
          </button>

          <button
            type="button"
            onClick={() => onSimulateBulk(2400)}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#F26B35]/25 bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent-soft-hover)]"
          >
            <Database className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>+ 2,400 mock</span>
          </button>
        </div>
      </div>

      {/* Indexing Progress Bar (Non-blocking) */}
      {probingProgress && probingProgress.done < probingProgress.total && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
          <div
            className="h-full rounded-full bg-[#F26B35] transition-[width] duration-150"
            style={{
              width: `${Math.max(
                4,
                Math.round(
                  (probingProgress.done / Math.max(1, probingProgress.total)) * 100,
                ),
              )}%`,
            }}
          />
        </div>
      )}

      {/* Search, Status Filter Tabs, Sort, Multi-select Bulk Bar */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2 lg:flex-1">
          <div className="relative min-w-[180px] flex-1 sm:w-56 sm:flex-initial lg:max-w-[320px]">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by name…"
              aria-label="Filter sources by name"
              className="h-9 w-full rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] pr-3 pl-8 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] transition-colors focus:border-[var(--border-strong)] focus:bg-[var(--bg-card)] focus-visible:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Filter sources by status"
            className={`inline-flex h-9 max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-0.5 ${HIDE_SCROLLBAR}`}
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
                className={`h-8 shrink-0 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
          {selectedSourceIds.length > 0 && (
            <div className="flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-2.5 py-1">
              <span className="font-mono-tabular whitespace-nowrap text-xs font-semibold text-[var(--text-primary)]">
                {selectedSourceIds.length} selected
              </span>
              <button
                type="button"
                onClick={onClearSelection}
                className="h-6 whitespace-nowrap rounded-full px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)]"
              >
                Deselect
              </button>
              <button
                type="button"
                onClick={() => onRemoveSources(selectedSourceIds)}
                className="inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full bg-[#B42318] px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#912018]"
              >
                <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Remove</span>
              </button>
            </div>
          )}

          <Select
            value={`${sortBy}:${sortDir}`}
            onChange={(e) => {
              const [f, d] = e.target.value.split(':') as [SourceSortField, 'asc' | 'desc'];
              setSortBy(f);
              setSortDir(d);
            }}
            aria-label="Sort sources"
            className="h-9 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors focus:border-[var(--border-strong)] focus-visible:outline-none"
          >
            <option value="name:asc">Sort: Name A–Z</option>
            <option value="name:desc">Sort: Name Z–A</option>
            <option value="duration:desc">Sort: Longest</option>
            <option value="duration:asc">Sort: Shortest</option>
            <option value="size:desc">Sort: Largest</option>
            <option value="size:asc">Sort: Smallest</option>
            <option value="resolution:desc">Sort: Highest res</option>
            <option value="status:asc">Sort: Status</option>
          </Select>
        </div>
      </div>

      {/* Virtualized Table */}
      {sources.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-input)] px-6 py-10 text-center">
          <FileVideo className="h-7 w-7 text-[var(--text-muted)]" aria-hidden="true" />
          <p className="mt-2.5 text-sm font-semibold text-[var(--text-primary)]">
            Drop video files or select a source folder
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Supports multi-file drag-and-drop, nested desktop folders, or bulk 2,400-file indexing simulation.
          </p>
        </div>
      ) : filteredSources.length === 0 ? (
        <div className="rounded-2xl bg-[var(--bg-input)] px-4 py-8 text-center text-xs text-[var(--text-secondary)]">
          No sources match &ldquo;{searchQuery}&rdquo;.
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)]">
          <div className={`overflow-x-auto ${HIDE_SCROLLBAR}`}>
            <div className="min-w-[732px]">
              {/* Header Row */}
              <div
                className={`grid ${TABLE_GRID} items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 py-2 text-[11px] font-semibold text-[var(--text-secondary)]`}
              >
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
                    className="h-3.5 w-3.5 accent-[#F26B35]"
                  />
                </div>
                <div>Thumb</div>
                <button
                  type="button"
                  onClick={() => handleSortClick('name')}
                  className="text-left transition-colors hover:text-[var(--text-primary)]"
                >
                  Name {sortBy === 'name' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                </button>
                <button
                  type="button"
                  onClick={() => handleSortClick('duration')}
                  className="text-right transition-colors hover:text-[var(--text-primary)]"
                >
                  Duration {sortBy === 'duration' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                </button>
                <button
                  type="button"
                  onClick={() => handleSortClick('size')}
                  className="text-right transition-colors hover:text-[var(--text-primary)]"
                >
                  Size {sortBy === 'size' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                </button>
                <button
                  type="button"
                  onClick={() => handleSortClick('resolution')}
                  className="text-right transition-colors hover:text-[var(--text-primary)]"
                >
                  Resolution {sortBy === 'resolution' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                </button>
                <button
                  type="button"
                  onClick={() => handleSortClick('status')}
                  className="pl-2 text-left transition-colors hover:text-[var(--text-primary)]"
                >
                  Status {sortBy === 'status' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                </button>
                <span className="sr-only">Actions</span>
              </div>

              {/* Windowed Virtual Scroll Body */}
              <div
                ref={containerRef}
                onScroll={handleScroll}
                style={{
                  height: `${Math.min(
                    VIEWPORT_HEIGHT,
                    Math.max(ROW_HEIGHT * 2, totalHeight),
                  )}px`,
                }}
                className={`overflow-y-auto ${HIDE_SCROLLBAR}`}
              >
                <div style={{ height: `${totalHeight}px`, position: 'relative' }}>
                  {visibleRows.map((source, localIdx) => {
                    const index = startIdx + localIdx;
                    const isSelected = selectedSet.has(source.id);
                    const isFocused = focusedSourceId === source.id;
                    const displayStatus = getDisplayStatus(source);

                    return (
                      <div
                        key={source.id}
                        onClick={() => {
                          onFocusSource(source.id);
                          onToggleSelectSource(source.id);
                        }}
                        style={{
                          position: 'absolute',
                          top: `${index * ROW_HEIGHT}px`,
                          left: 0,
                          right: 0,
                          height: `${ROW_HEIGHT}px`,
                        }}
                        className={`grid ${TABLE_GRID} cursor-pointer items-center gap-2 border-b border-[var(--border-hairline)]/60 px-3 text-xs transition-colors ${
                          isFocused
                            ? 'bg-[var(--accent-soft)]'
                            : isSelected
                              ? 'bg-[var(--bg-surface-soft)]'
                              : 'hover:bg-[var(--bg-surface-soft)]'
                        }`}
                      >
                        <div
                          className="flex items-center justify-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => onToggleSelectSource(source.id)}
                            aria-label={`Select ${source.name}`}
                            className="h-3.5 w-3.5 cursor-pointer accent-[#F26B35]"
                          />
                        </div>

                        <div className="h-8 w-12 shrink-0 overflow-hidden rounded-lg bg-[#141414]">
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
                        </div>

                        <div
                          className="min-w-0 text-left"
                          title={source.errorReason || source.relativePath}
                        >
                          <div className="truncate font-semibold text-[var(--text-primary)]">
                            {source.name}
                          </div>
                          <div className="truncate text-[11px] text-[var(--text-muted)]">
                            {source.folderName}
                            {source.codec ? ` · ${source.codec.toUpperCase()}` : ''}
                          </div>
                        </div>

                        <div className="font-mono-tabular whitespace-nowrap text-right text-[var(--text-primary)]">
                          {source.status === 'probing'
                            ? '…'
                            : source.duration
                              ? formatDurationHuman(source.duration)
                              : '--'}
                        </div>

                        <div className="font-mono-tabular whitespace-nowrap text-right text-[var(--text-secondary)]">
                          {formatBytes(source.sizeBytes)}
                        </div>

                        <div className="font-mono-tabular whitespace-nowrap text-right text-[var(--text-secondary)]">
                          {source.width && source.height
                            ? `${source.width}×${source.height}`
                            : '--'}
                        </div>

                        <div className="whitespace-nowrap pl-2">
                          {displayStatus === 'ready' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--status-ok-text)]">
                              <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>Ready</span>
                            </span>
                          )}
                          {displayStatus === 'used' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent-text)]">
                              <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>Used</span>
                            </span>
                          )}
                          {displayStatus === 'unreadable' && (
                            <span
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--status-err-text)]"
                              title={source.errorReason}
                            >
                              <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>Unreadable</span>
                            </span>
                          )}
                          {displayStatus === 'probing' && (
                            <span className="text-[11px] text-[var(--text-muted)]">Probing…</span>
                          )}
                        </div>

                        <div
                          className="flex justify-end"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => onRemoveSources([source.id])}
                            aria-label={`Remove ${source.name}`}
                            className="rounded-full p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--status-err-bg)] hover:text-[var(--status-err-text)]"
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
          </div>
        </div>
      )}
    </div>
  );
}