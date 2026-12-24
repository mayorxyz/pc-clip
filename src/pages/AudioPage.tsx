import {
  AlertCircle,
  AudioLines,
  ChevronDown,
  ChevronUp,
  FileAudio,
  FolderOpen,
  Play,
  RotateCcw,
  Subtitles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { ChangeEvent, DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AudioFormatPreset,
  AudioItemStatus,
  AudioProgressEvent,
  CaptionLanguage,
  CaptionProgressEvent,
} from '../../electron/types';
import { StatusChip } from '../components/StatusChip';
import { formatBytes, formatDurationHuman } from '../utils/time';

interface AudioPageProps {
  defaultOutputDir: string;
  onRevealPath?: (filePath: string) => Promise<void> | void;
}

type ActiveActionMode = 'audio' | 'captions' | null;

interface AudioListItem {
  id: string;
  filePath: string;
  fileName: string;
  sizeBytes?: number;
  status: AudioItemStatus;
  progress: number;
  stage: string;
  outputPaths: string[];
  captionOutputPaths: string[];
  lastAction?: 'audio' | 'captions';
  error?: string;
  reason?: string;
  durationSeconds?: number;
  outputSizeBytes?: number;
  partCount?: number;
}

const VIDEO_EXT_RE = /\.(mp4|mov|mkv|avi|webm|m4v|mp3|m4a|wav|flac)$/i;

function basenameFromPath(fullPath: string): string {
  const parts = fullPath.split(/[/\\]/);
  return parts[parts.length - 1] || fullPath;
}

function getPreviewFilename(format: AudioFormatPreset, splitEnabled: boolean): string {
  const ext = format === 'ai' ? '.mp3' : '.m4a';
  if (splitEnabled) {
    return `video_part001_from_00-00-00${ext}`;
  }
  return `video${ext}`;
}

export function AudioPage({ defaultOutputDir, onRevealPath }: AudioPageProps) {
  const [items, setItems] = useState<AudioListItem[]>([]);
  const [format, setFormat] = useState<AudioFormatPreset>('ai');
  const [captionLanguage, setCaptionLanguage] = useState<CaptionLanguage>('auto');
  const [outputDir, setOutputDir] = useState<string>('');
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitMinutes, setSplitMinutes] = useState<string>('10');
  const [isDragging, setIsDragging] = useState(false);
  const [activeMode, setActiveMode] = useState<ActiveActionMode>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{
    tone: 'info' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [expandedItemIds, setExpandedItemIds] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isRunning = activeMode !== null;
  const isDesktop = Boolean(window.clipperDesktop);
  const effectiveOutputDir = outputDir || defaultOutputDir;

  // Keep live per-file progress synchronized from Electron main process
  useEffect(() => {
    const bridge = window.clipperDesktop;
    const unsubs: Array<() => void> = [];

    if (bridge?.audio) {
      unsubs.push(
        bridge.audio.onProgress((evt: AudioProgressEvent) => {
          setItems((prev) =>
            prev.map((item) => {
              if (item.filePath !== evt.filePath) return item;
              return {
                ...item,
                status: evt.status,
                progress: evt.progress,
                stage: evt.stage,
                lastAction: 'audio',
                outputPaths: evt.outputPaths ?? item.outputPaths,
                error: evt.error,
                reason: evt.reason,
                durationSeconds: evt.durationSeconds ?? item.durationSeconds,
                outputSizeBytes: evt.sizeBytes ?? item.outputSizeBytes,
                partCount: evt.partCount ?? item.partCount,
              };
            }),
          );
        }),
      );
    }

    if (bridge?.captions) {
      unsubs.push(
        bridge.captions.onProgress((evt: CaptionProgressEvent) => {
          setItems((prev) =>
            prev.map((item) => {
              if (item.filePath !== evt.filePath) return item;
              return {
                ...item,
                status: evt.status,
                progress: evt.progress,
                stage: evt.stage,
                lastAction: 'captions',
                captionOutputPaths: evt.outputPaths ?? item.captionOutputPaths,
                error: evt.error,
                reason: evt.reason,
                durationSeconds: evt.durationSeconds ?? item.durationSeconds,
                outputSizeBytes: evt.sizeBytes ?? item.outputSizeBytes,
              };
            }),
          );
        }),
      );
    }

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, []);

  const addPaths = async (rawPaths: string[], knownSizes?: Record<string, number>) => {
    if (rawPaths.length === 0) return;

    const bridge = window.clipperDesktop;
    let statMap: Record<string, number> = { ...(knownSizes || {}) };
    if (bridge && rawPaths.some((p) => statMap[p] === undefined)) {
      try {
        const stats = await bridge.files.statFiles(rawPaths);
        for (const st of stats) {
          if (st.exists) {
            statMap[st.filePath] = st.sizeBytes;
          }
        }
      } catch {
        // Ignore stat failures; extraction handles missing files explicitly
      }
    }

    setItems((prev) => {
      const existing = new Set(prev.map((i) => i.filePath.toLowerCase()));
      const additions: AudioListItem[] = [];
      for (const p of rawPaths) {
        const key = p.toLowerCase();
        if (existing.has(key)) continue;
        existing.add(key);
        additions.push({
          id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          filePath: p,
          fileName: basenameFromPath(p),
          sizeBytes: statMap[p],
          status: 'queued',
          progress: 0,
          stage: 'Ready',
          outputPaths: [],
          captionOutputPaths: [],
        });
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
    setBannerMessage(null);
  };

  const handleAddClick = async () => {
    const bridge = window.clipperDesktop;
    if (bridge) {
      const picked = await bridge.dialogs.openFiles();
      if (picked.length > 0) {
        await addPaths(picked);
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleFileInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    await ingestDroppedOrSelectedFiles(files);
  };

  const ingestDroppedOrSelectedFiles = async (files: File[]) => {
    const valid = files.filter((f) => VIDEO_EXT_RE.test(f.name) || f.type.startsWith('video/'));
    if (valid.length === 0) {
      setBannerMessage({
        tone: 'warn',
        text: 'No supported video files detected. Drop MP4, MOV, MKV, AVI, WebM, or M4V files.',
      });
      return;
    }

    const bridge = window.clipperDesktop;
    const paths: string[] = [];
    const sizes: Record<string, number> = {};
    for (const file of valid) {
      let resolvedPath = file.name;
      if (bridge) {
        try {
          const diskPath = bridge.files.getPathForFile(file);
          if (diskPath) resolvedPath = diskPath;
        } catch {
          resolvedPath = file.name;
        }
      }
      paths.push(resolvedPath);
      sizes[resolvedPath] = file.size;
    }
    await addPaths(paths, sizes);
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (isRunning) return;
    const files = Array.from(e.dataTransfer.files ?? []);
    await ingestDroppedOrSelectedFiles(files);
  };

  const handlePickOutputFolder = async () => {
    const bridge = window.clipperDesktop;
    if (!bridge) return;
    const picked = await bridge.dialogs.openFolder();
    if (picked) {
      setOutputDir(picked);
    }
  };

  const handleReveal = async (targetPath: string) => {
    if (!targetPath) return;
    if (onRevealPath) {
      await onRevealPath(targetPath);
      return;
    }
    if (window.clipperDesktop) {
      await window.clipperDesktop.files.revealInFolder(targetPath);
    }
  };

  const handleRemoveItem = (id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearList = () => {
    if (isRunning) return;
    setItems([]);
    setExpandedItemIds({});
    setBannerMessage(null);
  };

  const parsedSplitMinutes = useMemo(() => {
    if (!splitEnabled) return null;
    const n = parseFloat(splitMinutes);
    if (!Number.isFinite(n) || n <= 0) return NaN;
    return n;
  }, [splitEnabled, splitMinutes]);

  const handleStartExtract = async () => {
    if (isRunning || items.length === 0) return;

    const bridge = window.clipperDesktop;
    if (!bridge?.audio) {
      setBannerMessage({
        tone: 'warn',
        text: 'Audio extraction requires the Clipper desktop app with bundled FFmpeg.',
      });
      return;
    }

    if (splitEnabled && (parsedSplitMinutes === null || Number.isNaN(parsedSplitMinutes))) {
      setBannerMessage({
        tone: 'error',
        text: 'Enter a valid split length greater than 0 minutes.',
      });
      return;
    }

    const jobId = `audio_${Date.now()}`;
    setActiveJobId(jobId);
    setActiveMode('audio');
    setBannerMessage(null);

    // Reset all items to queued for this audio run (preserve any prior caption outputs)
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        status: 'queued',
        progress: 0,
        stage: 'Waiting in queue',
        lastAction: 'audio',
        outputPaths: [],
        error: undefined,
        reason: undefined,
        outputSizeBytes: undefined,
        partCount: undefined,
      })),
    );

    try {
      const result = await bridge.audio.extract({
        jobId,
        inputPaths: items.map((i) => i.filePath),
        outputDir: effectiveOutputDir,
        format,
        splitMinutes: parsedSplitMinutes,
      });

      const doneCount = result.items.filter((i) => i.status === 'done').length;
      const skippedCount = result.items.filter((i) => i.status === 'skipped').length;
      const failedCount = result.items.filter((i) => i.status === 'failed').length;

      if (result.cancelled) {
        setBannerMessage({
          tone: 'info',
          text: 'Audio extraction cancelled. Any partial output from the interrupted file was deleted.',
        });
      } else if (failedCount > 0 || skippedCount > 0) {
        const parts: string[] = [];
        if (doneCount > 0) parts.push(`${doneCount} extracted`);
        if (skippedCount > 0) parts.push(`${skippedCount} skipped`);
        if (failedCount > 0) parts.push(`${failedCount} failed`);
        setBannerMessage({
          tone: failedCount > 0 ? 'warn' : 'info',
          text: `Audio finished: ${parts.join(', ')}.`,
        });
      } else {
        setBannerMessage({
          tone: 'info',
          text: `Extracted audio from ${doneCount} ${doneCount === 1 ? 'file' : 'files'}.`,
        });
      }
    } catch (err) {
      setBannerMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Audio extraction failed.',
      });
    } finally {
      setActiveMode(null);
      setActiveJobId(null);
    }
  };

  const handleStartCaptions = async () => {
    if (isRunning || items.length === 0) return;

    const bridge = window.clipperDesktop;
    if (!bridge?.captions) {
      setBannerMessage({
        tone: 'warn',
        text: 'Caption extraction requires the Clipper desktop app with bundled FFmpeg and Whisper.',
      });
      return;
    }

    const jobId = `captions_${Date.now()}`;
    setActiveJobId(jobId);
    setActiveMode('captions');
    setBannerMessage(null);

    // Reset item status for this caption run (preserve any prior audio outputs)
    setItems((prev) =>
      prev.map((item) => ({
        ...item,
        status: 'queued',
        progress: 0,
        stage: 'Waiting in queue',
        lastAction: 'captions',
        captionOutputPaths: [],
        error: undefined,
        reason: undefined,
        outputSizeBytes: undefined,
      })),
    );

    try {
      const result = await bridge.captions.extract({
        jobId,
        inputPaths: items.map((i) => i.filePath),
        outputDir: effectiveOutputDir,
        language: captionLanguage,
      });

      const doneCount = result.items.filter((i) => i.status === 'done').length;
      const skippedCount = result.items.filter((i) => i.status === 'skipped').length;
      const failedCount = result.items.filter((i) => i.status === 'failed').length;

      if (result.cancelled) {
        setBannerMessage({
          tone: 'info',
          text: 'Caption extraction cancelled. Temporary audio and partial caption files were deleted.',
        });
      } else if (failedCount > 0 || skippedCount > 0) {
        const parts: string[] = [];
        if (doneCount > 0) parts.push(`${doneCount} transcribed`);
        if (skippedCount > 0) parts.push(`${skippedCount} skipped`);
        if (failedCount > 0) parts.push(`${failedCount} failed`);
        setBannerMessage({
          tone: failedCount > 0 ? 'warn' : 'info',
          text: `Captions finished: ${parts.join(', ')}.`,
        });
      } else {
        setBannerMessage({
          tone: 'info',
          text: `Extracted captions (.srt, .txt & .json) from ${doneCount} ${doneCount === 1 ? 'file' : 'files'}.`,
        });
      }
    } catch (err) {
      setBannerMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Caption extraction failed.',
      });
    } finally {
      setActiveMode(null);
      setActiveJobId(null);
    }
  };

  const handleCancel = async () => {
    const bridge = window.clipperDesktop;
    if (!bridge || !activeJobId) return;
    if (activeMode === 'captions' && bridge.captions) {
      await bridge.captions.cancel(activeJobId);
      return;
    }
    if (activeMode === 'audio' && bridge.audio) {
      await bridge.audio.cancel(activeJobId);
    }
  };

  const summary = useMemo(() => {
    let done = 0;
    let skipped = 0;
    let failed = 0;
    let running = 0;
    for (const item of items) {
      if (item.status === 'done') done += 1;
      else if (item.status === 'skipped') skipped += 1;
      else if (item.status === 'failed') failed += 1;
      else if (item.status === 'running') running += 1;
    }
    return { done, skipped, failed, running };
  }, [items]);

  const sampleOutputName = getPreviewFilename(format, splitEnabled);

  return (
    <section className="mx-auto max-w-[1040px] space-y-6 px-6 py-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Offline Extraction</p>
          <h1 className="font-display mt-0.5 text-2xl font-bold text-[var(--text-primary)]">
            Audio
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Extract audio tracks or transcribe captions offline, one file at a time, without overwriting existing files.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {items.length > 0 && !isRunning && (
            <button
              type="button"
              onClick={handleClearList}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}

          {isRunning ? (
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-[var(--status-err-text)]/30 bg-[var(--status-err-bg)] px-5 text-xs font-semibold text-[var(--status-err-text)] transition-colors hover:bg-[var(--status-err-bg-hover)]"
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              <span>{activeMode === 'captions' ? 'Cancel captions' : 'Cancel audio'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={items.length === 0}
                onClick={handleStartCaptions}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Subtitles className="h-4 w-4 text-[#F26B35]" aria-hidden="true" />
                <span>
                  Extract captions{items.length > 0 ? ` (${items.length})` : ''}
                </span>
              </button>

              <button
                type="button"
                disabled={items.length === 0}
                onClick={handleStartExtract}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-5 text-xs font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5 text-[#F26B35]" aria-hidden="true" />
                <span>
                  Extract audio{items.length > 0 ? ` (${items.length})` : ''}
                </span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Desktop Notice in Web Preview */}
      {!isDesktop && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--accent-soft)] px-4 py-3 text-xs text-[var(--accent-text)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            You are viewing the web preview. Real offline FFmpeg audio extraction and bundled Whisper
            caption transcription run inside the Clipper desktop app.
          </span>
        </div>
      )}

      {/* Status Banner */}
      {bannerMessage && (
        <div
          role="status"
          className={`flex items-center justify-between gap-4 rounded-2xl border px-4 py-3 text-xs font-medium ${
            bannerMessage.tone === 'error'
              ? 'border-[var(--status-err-text)]/25 bg-[var(--status-err-bg)] text-[var(--status-err-text)]'
              : bannerMessage.tone === 'warn'
                ? 'border-[var(--status-warn-text)]/25 bg-[var(--status-warn-bg)] text-[var(--status-warn-text)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--text-primary)]'
          }`}
        >
          <span>{bannerMessage.text}</span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="shrink-0 opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Settings Card: Output Folder, Format Preset, Split Option */}
      <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)] space-y-5">
        <div className="grid gap-5 md:grid-cols-2">
          {/* Format Preset */}
          <div>
            <label className="block text-xs font-semibold text-[var(--text-primary)]">
              Output format
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1">
              {(
                [
                  { id: 'ai', label: 'For AI' },
                  { id: 'high', label: 'High quality' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setFormat(opt.id)}
                  className={`min-h-[34px] rounded-full px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
                    format === opt.id
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
              {format === 'ai'
                ? 'MP3 · mono · 16 kHz · 32 kbps (compact for transcription)'
                : 'M4A · AAC · 192 kbps (music, podcasts & archival)'}
            </p>
          </div>

          {/* Optional Split */}
          <div>
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="audio-split-toggle"
                className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--text-primary)]"
              >
                <input
                  id="audio-split-toggle"
                  type="checkbox"
                  checked={splitEnabled}
                  disabled={isRunning}
                  onChange={(e) => setSplitEnabled(e.target.checked)}
                  className="h-4 w-4 rounded accent-[var(--accent)]"
                />
                <span>Split into parts</span>
              </label>

              {splitEnabled && (
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-[var(--text-secondary)]">Every</span>
                  <input
                    type="number"
                    min={1}
                    max={600}
                    step={1}
                    value={splitMinutes}
                    disabled={isRunning}
                    aria-label="Split interval in minutes"
                    onChange={(e) => setSplitMinutes(e.target.value)}
                    className="font-mono-tabular min-h-[32px] w-16 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-center text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--border-strong)] focus-visible:outline-none"
                  />
                  <span className="text-xs text-[var(--text-secondary)]">min</span>
                </div>
              )}
            </div>
            <p className="mt-2.5 text-[11px] text-[var(--text-muted)]">
              Output name:{' '}
              <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                {sampleOutputName}
              </span>
            </p>
          </div>
        </div>

        {/* Caption Settings Row (independent from audio extraction) */}
        <div className="border-t border-[var(--border-hairline)] pt-4 grid gap-4 md:grid-cols-2 md:items-center">
          <div>
            <label className="block text-xs font-semibold text-[var(--text-primary)]">
              Caption language
            </label>
            <div className="mt-1.5 grid grid-cols-2 gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] p-1">
              {(
                [
                  { id: 'auto', label: 'Auto' },
                  { id: 'en', label: 'English' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setCaptionLanguage(opt.id)}
                  className={`min-h-[34px] rounded-full px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
                    captionLanguage === opt.id
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="text-[11px] leading-relaxed text-[var(--text-muted)] md:pt-4">
            Outputs{' '}
            <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
              video.srt
            </span>{' '}
            and{' '}
            <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
              video.txt
            </span>{' '}
            (plus full{' '}
            <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
              video.json
            </span>{' '}
            for styled captions later). Runs completely offline with bundled Whisper.
          </div>
        </div>

        {/* Output Folder Row */}
        <div className="border-t border-[var(--border-hairline)] pt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-[var(--text-primary)]">Output folder</div>
            <div
              className="font-mono-tabular mt-0.5 truncate text-xs text-[var(--text-secondary)]"
              title={effectiveOutputDir || 'Default Clipper Exports folder'}
            >
              {effectiveOutputDir || 'Default Clipper Exports folder'}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {outputDir && (
              <button
                type="button"
                disabled={isRunning}
                onClick={() => setOutputDir('')}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] px-3.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Use default</span>
              </button>
            )}
            <button
              type="button"
              disabled={isRunning || !isDesktop}
              onClick={handlePickOutputFolder}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Change folder</span>
            </button>
          </div>
        </div>
      </div>

      {/* Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isRunning) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`rounded-3xl border-2 border-dashed p-8 text-center transition-colors ${
          isDragging
            ? 'border-[#F26B35] bg-[var(--accent-soft)]'
            : 'border-[var(--border-hairline)] bg-[var(--bg-card)] hover:border-[var(--border-hover)]'
        }`}
      >
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--bg-input)] text-[var(--text-primary)]">
          <Upload className="h-5 w-5 text-[#F26B35]" aria-hidden="true" />
        </div>
        <h2 className="font-display mt-3 text-base font-bold text-[var(--text-primary)]">
          Drop videos here to extract audio or captions
        </h2>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          MP4, MOV, MKV, AVI, WebM, M4V · Files with no audio track are skipped automatically
        </p>

        <div className="mt-4 flex justify-center">
          <button
            type="button"
            disabled={isRunning}
            onClick={handleAddClick}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-5 text-xs font-semibold text-[var(--btn-primary-text)] transition-colors hover:bg-[var(--btn-primary-hover)] disabled:opacity-40"
          >
            <AudioLines className="h-4 w-4 text-[#F26B35]" aria-hidden="true" />
            <span>Add videos</span>
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/*,.mp4,.mov,.mkv,.avi,.webm,.m4v"
          onChange={handleFileInputChange}
          className="hidden"
        />
      </div>

      {/* File List */}
      {items.length > 0 && (
        <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-[var(--shadow-card)] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-6 py-4">
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--text-primary)]">
                {items.length} {items.length === 1 ? 'file' : 'files'}
              </span>
              {summary.running > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {activeMode === 'captions'
                      ? 'Transcribing 1 at a time'
                      : 'Extracting 1 at a time'}
                  </span>
                </>
              )}
              {summary.done > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[var(--status-ok-text)]">{summary.done} done</span>
                </>
              )}
              {summary.skipped > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{summary.skipped} skipped</span>
                </>
              )}
              {summary.failed > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[var(--status-err-text)]">{summary.failed} failed</span>
                </>
              )}
            </div>
          </div>

          <ul className="divide-y divide-[var(--border-hairline)]">
            {items.map((item) => {
              const isExpanded = Boolean(expandedItemIds[item.id]);
              const activeOutputs =
                item.lastAction === 'captions' ? item.captionOutputPaths : item.outputPaths;
              const allOutputs = [
                ...item.outputPaths,
                ...item.captionOutputPaths,
              ];
              const hasExpandableOutputs = allOutputs.length > 1;
              const primaryOutput = activeOutputs[0] ?? allOutputs[0];
              const sizeLabel = item.lastAction === 'captions' ? 'captions' : 'audio';

              return (
                <li key={item.id} className="px-6 py-4 space-y-2.5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--bg-input)] text-[var(--text-muted)]">
                        {item.lastAction === 'captions' ? (
                          <Subtitles className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <FileAudio className="h-4 w-4" aria-hidden="true" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {item.fileName}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                          {item.sizeBytes !== undefined && item.sizeBytes > 0 && (
                            <span className="font-mono-tabular">{formatBytes(item.sizeBytes)}</span>
                          )}
                          {item.durationSeconds !== undefined && item.durationSeconds > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">
                                {formatDurationHuman(item.durationSeconds)}
                              </span>
                            </>
                          )}
                          {item.outputSizeBytes !== undefined && item.outputSizeBytes > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                                {formatBytes(item.outputSizeBytes)} {sizeLabel}
                              </span>
                            </>
                          )}
                          {item.stage && (
                            <>
                              {(item.sizeBytes || item.durationSeconds || item.outputSizeBytes) && (
                                <span aria-hidden="true">·</span>
                              )}
                              <span
                                className={
                                  item.status === 'failed'
                                    ? 'text-[var(--status-err-text)]'
                                    : item.status === 'skipped'
                                      ? 'text-[var(--status-warn-text)]'
                                      : ''
                                }
                              >
                                {item.error || item.reason || item.stage}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <StatusChip status={item.status} />

                      {item.status === 'done' && primaryOutput && (
                        <button
                          type="button"
                          onClick={() => handleReveal(primaryOutput)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-input)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)]"
                        >
                          <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Show in folder</span>
                        </button>
                      )}

                      {hasExpandableOutputs && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedItemIds((prev) => ({
                              ...prev,
                              [item.id]: !prev[item.id],
                            }))
                          }
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)]"
                        >
                          <span>{allOutputs.length} files</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      )}

                      {!isRunning && (
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(item.id)}
                          aria-label={`Remove ${item.fileName}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-input)] hover:text-[var(--text-primary)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Per-file Progress Bar */}
                  {(item.status === 'running' || item.status === 'done') && (
                    <div className="flex items-center gap-3 pl-12">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className={`h-full rounded-full transition-[width] duration-200 ${
                            item.status === 'done' ? 'bg-[var(--status-ok-text)]' : 'bg-[#F26B35]'
                          }`}
                          style={{ width: `${Math.max(0, Math.min(100, item.progress))}%` }}
                        />
                      </div>
                      <span className="font-mono-tabular w-9 text-right text-[11px] font-semibold text-[var(--text-secondary)]">
                        {item.progress}%
                      </span>
                    </div>
                  )}

                  {/* Expandable Output Files (split parts / .srt, .txt, .json) */}
                  {hasExpandableOutputs && isExpanded && (
                    <div className="ml-12 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-input)] divide-y divide-[var(--border-hairline)]">
                      {allOutputs.map((outPath) => (
                        <div
                          key={outPath}
                          className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                        >
                          <span className="font-mono-tabular truncate text-[var(--text-primary)]">
                            {basenameFromPath(outPath)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleReveal(outPath)}
                            className="shrink-0 font-semibold text-[var(--accent-text)] hover:underline"
                          >
                            Reveal
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
