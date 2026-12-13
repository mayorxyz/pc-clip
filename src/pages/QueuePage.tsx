import {
  Check,
  ChevronDown,
  Clock,
  Download,
  FileText,
  Film,
  FolderOpen,
  Play,
  RotateCcw,
  SkipForward,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { StatusChip } from '../components/StatusChip';
import { CutStep, formatCutModeLabel } from '../engine';
import { QueueJob, QueueJobStatus } from '../types/app';
import { SavedClipRecord } from '../utils/storage';
import { formatBytes, formatDateShort, formatDurationHuman, formatShortTime } from '../utils/time';

interface QueuePageProps {
  jobs: QueueJob[];
  savedClips: SavedClipRecord[];
  openSourceIds: string[];
  onCancelJob: (jobId: string) => void;
  onCancelAllPending: () => void;
  onRetryJob: (jobId: string) => void;
  onRetryAllFailed: () => void;
  onRemoveJob: (jobId: string) => void;
  onClearFinished: () => Promise<void>;
  onClearFailed: () => Promise<void>;
  onClearAllHistory: () => Promise<void>;
  onPlayClip: (clip: SavedClipRecord) => void;
  onPlayJobResult: (job: QueueJob) => void;
  onSaveClip: (clip: Pick<SavedClipRecord, 'blob' | 'fileName' | 'filePath'>) => void;
  onRevealClip?: (filePath: string) => Promise<void> | void;
  onOpenLog?: (logPath: string) => Promise<void> | void;
  onGoToCreate: () => void;
  onGoToLibrary: () => void;
}

interface TimelineStepDef {
  id: CutStep;
  title: string;
  subtitle: string;
}

const TIMELINE_STEPS: TimelineStepDef[] = [
  { id: 'reading', title: 'Reading file', subtitle: 'Opening local source stream once per file' },
  { id: 'cutting', title: 'Cutting', subtitle: 'Seeking and extracting segment boundaries' },
  { id: 'encoding', title: 'Encoding', subtitle: 'Applying fit mode & video encoding' },
  { id: 'saving', title: 'Saved', subtitle: 'Writing output clip to disk & library' },
];

const STEP_ORDER: Record<CutStep, number> = {
  reading: 0,
  cutting: 1,
  encoding: 2,
  saving: 3,
};

function getJobStepState(
  job: QueueJob,
  stepId: CutStep,
): 'done' | 'running' | 'waiting' | 'skipped' {
  const needsEncoding =
    job.cutInput.mode === 'exact' ||
    job.cutInput.layout !== 'original' ||
    job.cutInput.segments.length > 1 ||
    Boolean(job.cutInput.parts && job.cutInput.parts.length > 1);

  if (stepId === 'encoding' && !needsEncoding) {
    return 'skipped';
  }
  if (job.status === 'done') return 'done';
  if (job.status === 'skipped') return stepId === 'saving' ? 'skipped' : 'waiting';
  if (job.status === 'queued') return 'waiting';
  if (job.status === 'cancelled' || job.status === 'failed') {
    const activeIdx = job.step ? STEP_ORDER[job.step] : 0;
    return STEP_ORDER[stepId] < activeIdx ? 'done' : 'waiting';
  }

  const currentStep: CutStep = job.step ?? 'reading';
  const activeIdx = STEP_ORDER[currentStep];
  const idx = STEP_ORDER[stepId];
  if (idx < activeIdx) return 'done';
  if (idx === activeIdx) return 'running';
  return 'waiting';
}

interface SourceGroup {
  sourceId: string;
  sourceName: string;
  sourcePath: string;
  isOpen: boolean;
  jobs: QueueJob[];
  runningCount: number;
  queuedCount: number;
  doneCount: number;
  failedCount: number;
  skippedCount: number;
}

export function QueuePage({
  jobs,
  savedClips,
  openSourceIds,
  onCancelJob,
  onCancelAllPending,
  onRetryJob,
  onRetryAllFailed,
  onRemoveJob,
  onClearFinished,
  onClearFailed,
  onClearAllHistory,
  onPlayClip,
  onPlayJobResult,
  onSaveClip,
  onRevealClip,
  onOpenLog,
  onGoToCreate,
  onGoToLibrary,
}: QueuePageProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | QueueJobStatus>('all');
  const [showClearMenu, setShowClearMenu] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const openSet = useMemo(() => new Set(openSourceIds), [openSourceIds]);

  const activeRunningJobs = useMemo(
    () => jobs.filter((j) => j.status === 'running'),
    [jobs],
  );
  const waitingJobs = useMemo(() => jobs.filter((j) => j.status === 'queued'), [jobs]);
  const failedJobs = useMemo(() => jobs.filter((j) => j.status === 'failed'), [jobs]);
  const skippedJobs = useMemo(() => jobs.filter((j) => j.status === 'skipped'), [jobs]);

  const historyJobs = useMemo(() => {
    return jobs
      .filter(
        (j) =>
          j.status === 'done' ||
          j.status === 'failed' ||
          j.status === 'cancelled' ||
          j.status === 'skipped',
      )
      .slice()
      .sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt));
  }, [jobs]);

  // Tick elapsed clock while any job is running or waiting
  useEffect(() => {
    if (activeRunningJobs.length === 0 && waitingJobs.length === 0) return;
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [activeRunningJobs.length, waitingJobs.length]);

  const currentJob = activeRunningJobs[0] ?? waitingJobs[0] ?? null;
  const elapsedSec = currentJob?.startedAt
    ? Math.max(0, Math.floor((nowMs - currentJob.startedAt) / 1000))
    : 0;

  // Overall batch progress across active batch (or all queued+running+batch peers)
  const batchSummary = useMemo(() => {
    if (!currentJob) return null;
    const batchId = currentJob.batchId;
    const batchJobs = batchId
      ? jobs.filter((j) => j.batchId === batchId)
      : jobs.filter((j) => j.status === 'running' || j.status === 'queued');

    if (batchJobs.length === 0) return null;

    const totalClips = batchJobs.length;
    const completedClips = batchJobs.filter(
      (j) =>
        j.status === 'done' ||
        j.status === 'skipped' ||
        j.status === 'failed' ||
        j.status === 'cancelled',
    ).length;

    const currentClipNumber = Math.min(totalClips, completedClips + 1);

    // Count distinct source files in the batch, ordered by appearance
    const fileOrder: string[] = [];
    const fileStatus = new Map<string, { total: number; finished: number }>();
    for (const j of batchJobs) {
      if (!fileStatus.has(j.sourceId)) {
        fileOrder.push(j.sourceId);
        fileStatus.set(j.sourceId, { total: 0, finished: 0 });
      }
      const stat = fileStatus.get(j.sourceId)!;
      stat.total += 1;
      if (
        j.status === 'done' ||
        j.status === 'skipped' ||
        j.status === 'failed' ||
        j.status === 'cancelled'
      ) {
        stat.finished += 1;
      }
    }

    const totalFiles = fileOrder.length;
    const activeFileIdx = fileOrder.indexOf(currentJob.sourceId);
    const currentFileNumber = activeFileIdx >= 0 ? activeFileIdx + 1 : 1;

    // Overall weighted percentage
    const sumProgress = batchJobs.reduce((sum, j) => {
      if (
        j.status === 'done' ||
        j.status === 'skipped' ||
        j.status === 'failed' ||
        j.status === 'cancelled'
      ) {
        return sum + 100;
      }
      if (j.status === 'running') {
        return sum + j.progress;
      }
      return sum;
    }, 0);
    const overallPercent = Math.round(sumProgress / Math.max(1, totalClips));

    // ETA remaining from completed clip timings in this batch
    const finishedTimed = batchJobs.filter(
      (j) => j.status === 'done' && j.startedAt && j.finishedAt && j.finishedAt > j.startedAt,
    );
    const remainingClips = Math.max(0, totalClips - completedClips);
    let etaSeconds: number | null = null;
    if (finishedTimed.length > 0 && remainingClips > 0) {
      const avgMs =
        finishedTimed.reduce((acc, j) => acc + ((j.finishedAt ?? 0) - (j.startedAt ?? 0)), 0) /
        finishedTimed.length;
      const currentProgressRatio = currentJob.status === 'running' ? currentJob.progress / 100 : 0;
      const remainingAdjusted = Math.max(0.2, remainingClips - currentProgressRatio);
      etaSeconds = Math.max(1, Math.round((avgMs * remainingAdjusted) / 1000));
    } else if (remainingClips > 0) {
      // Initial estimate before first clip finishes
      const avgSec = currentJob.cutInput.mode === 'exact' ? 1.8 : 1.0;
      etaSeconds = Math.max(1, Math.round(remainingClips * avgSec));
    }

    return {
      totalClips,
      completedClips,
      currentClipNumber,
      totalFiles,
      currentFileNumber,
      overallPercent,
      etaSeconds,
    };
  }, [currentJob, jobs]);

  // Group Active & Queued jobs by source file so user sees source reuse ("opened once")
  const activeSourceGroups = useMemo<SourceGroup[]>(() => {
    const activePool = jobs.filter((j) => {
      if (statusFilter === 'running') return j.status === 'running';
      if (statusFilter === 'queued') return j.status === 'queued';
      if (statusFilter === 'all') return j.status === 'running' || j.status === 'queued';
      return false;
    });

    if (activePool.length === 0) return [];

    // Include peer stats from the same batch so user sees e.g. "4/12 clips done in this file"
    const groupMap = new Map<string, SourceGroup>();
    for (const j of activePool) {
      let grp = groupMap.get(j.sourceId);
      if (!grp) {
        const allForSource = jobs.filter(
          (peer) =>
            peer.sourceId === j.sourceId &&
            (j.batchId ? peer.batchId === j.batchId : true),
        );
        grp = {
          sourceId: j.sourceId,
          sourceName: j.sourceName,
          sourcePath: j.sourcePath,
          isOpen: openSet.has(j.sourceId),
          jobs: [],
          runningCount: allForSource.filter((p) => p.status === 'running').length,
          queuedCount: allForSource.filter((p) => p.status === 'queued').length,
          doneCount: allForSource.filter((p) => p.status === 'done').length,
          failedCount: allForSource.filter((p) => p.status === 'failed').length,
          skippedCount: allForSource.filter((p) => p.status === 'skipped').length,
        };
        groupMap.set(j.sourceId, grp);
      }
      grp.jobs.push(j);
    }

    // Running source groups first, then queued
    return Array.from(groupMap.values()).sort((a, b) => {
      if (a.runningCount !== b.runningCount) return b.runningCount - a.runningCount;
      return (a.jobs[0]?.createdAt ?? 0) - (b.jobs[0]?.createdAt ?? 0);
    });
  }, [jobs, openSet, statusFilter]);

  const filteredHistory = useMemo(() => {
    if (statusFilter === 'queued' || statusFilter === 'running') return [];
    if (statusFilter === 'all') return historyJobs;
    return historyJobs.filter((item) => item.status === statusFilter);
  }, [historyJobs, statusFilter]);

  const totalTicks = 36;
  const filledTicks = batchSummary
    ? Math.round((batchSummary.overallPercent / 100) * totalTicks)
    : 0;

  const hasAnyItems = jobs.length > 0;

  return (
    <section className="mx-auto max-w-[1160px] space-y-6 px-6 py-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Batch queue &amp; disk history</p>
          <h1 className="font-display mt-0.5 text-2xl font-bold text-[var(--text-primary)]">Queue</h1>
          <p className="font-mono-tabular mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span>{activeRunningJobs.length} running</span>
            <span aria-hidden="true">·</span>
            <span>{waitingJobs.length} queued</span>
            {skippedJobs.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{skippedJobs.length} skipped</span>
              </>
            )}
            {failedJobs.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-[var(--status-err-text)]">{failedJobs.length} failed</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{historyJobs.length} completed/history</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {failedJobs.length > 0 && (
            <button
              type="button"
              onClick={onRetryAllFailed}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--accent)]/50 bg-[var(--accent-soft)] px-4 py-2 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--accent-soft-hover)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry failed ({failedJobs.length})</span>
            </button>
          )}

          {/* Clear Menu */}
          {historyJobs.length > 0 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowClearMenu((s) => !s)}
                aria-expanded={showClearMenu}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear</span>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              {showClearMenu && (
                <div className="absolute right-0 top-12 z-30 w-52 overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-1.5 shadow-xl">
                  <button
                    type="button"
                    onClick={async () => {
                      setShowClearMenu(false);
                      await onClearFinished();
                    }}
                    className="flex w-full items-center rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    Clear finished
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setShowClearMenu(false);
                      await onClearFailed();
                    }}
                    className="flex w-full items-center rounded-xl px-3 py-2 text-left text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    Clear failed, skipped &amp; cancelled
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowClearMenu(false);
                      setConfirmClearAll(true);
                    }}
                    className="flex w-full items-center rounded-xl px-3 py-2 text-left text-xs font-semibold text-[var(--status-err-text)] hover:bg-[var(--status-err-bg)]"
                  >
                    Clear all history
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onGoToCreate}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[var(--btn-primary-bg)] px-4 py-2 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
          >
            <span>Add cuts</span>
          </button>
        </div>
      </div>

      {/* Confirm Clear All History Banner */}
      {confirmClearAll && (
        <div
          role="alertdialog"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--status-err-text)]/30 bg-[var(--status-err-bg)] px-5 py-3.5 text-sm text-[var(--status-err-deep)]"
        >
          <span className="font-medium">
            Clear all finished, failed, skipped, and cancelled queue history? Saved clips remain in
            Library.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setConfirmClearAll(false);
                await onClearAllHistory();
              }}
              className="min-h-[36px] rounded-full bg-[#B42318] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#912018]"
            >
              Confirm clear all
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearAll(false)}
              className="min-h-[36px] rounded-full border border-[var(--status-err-text)]/30 bg-[var(--bg-card)] px-4 py-1.5 text-xs font-semibold text-[var(--text-primary)]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Status Filter Pills */}
      {hasAnyItems && (
        <div
          role="group"
          aria-label="Filter queue by status"
          className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] p-1"
        >
          {(['all', 'running', 'queued', 'done', 'skipped', 'failed', 'cancelled'] as const).map(
            (status) => {
              const active = statusFilter === status;
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`min-h-[32px] rounded-full px-3.5 py-1 text-xs font-semibold capitalize transition-colors ${
                    active
                      ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {status}
                </button>
              );
            },
          )}
        </div>
      )}

      {!hasAnyItems ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-6 py-16 text-center shadow-[var(--shadow-card)]">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--bg-input)] text-[var(--text-primary)]">
            <Film className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="font-display mt-4 text-lg font-bold text-[var(--text-primary)]">Queue is empty</h2>
          <p className="mt-1.5 max-w-md text-sm text-[var(--text-secondary)]">
            Review cuts in Create and click Add to queue to run grouped batches with live progress.
          </p>
          <button
            type="button"
            onClick={onGoToCreate}
            className="mt-6 inline-flex min-h-[44px] items-center rounded-full bg-[var(--btn-primary-bg)] px-5 py-2.5 text-sm font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
          >
            Go to Create
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Column (5 cols): Overall Batch Dark Card + Current Job Timeline */}
          <div className="lg:col-span-5 space-y-5">
            {currentJob && batchSummary ? (
              <>
              <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-hero)] p-6 text-white shadow-[0_8px_24px_rgba(20,20,20,0.08)]">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono-tabular text-xs font-semibold text-[#F26B35]">
                        Clip {batchSummary.currentClipNumber} of {batchSummary.totalClips} · File{' '}
                        {batchSummary.currentFileNumber} of {batchSummary.totalFiles}
                      </div>
                      <h2 className="font-display mt-1 truncate text-xl font-bold text-white">
                        {currentJob.cutInput.outputName}
                      </h2>
                      <div className="mt-0.5 truncate text-xs text-[#A8A39B]">
                        {currentJob.sourceName} ·{' '}
                        {currentJob.cutInput.parts && currentJob.cutInput.parts.length > 1
                          ? `${currentJob.cutInput.parts.length} parts · `
                          : ''}
                        {currentJob.cutInput.layout === 'original'
                          ? 'Original'
                          : currentJob.cutInput.layout}{' '}
                        ·{' '}
                        {currentJob.cutInput.forcedExactReason
                          ? 'Exact (mixed specs)'
                          : formatCutModeLabel(
                              currentJob.cutInput.requestedMode ?? currentJob.cutInput.mode,
                              currentJob.cutInput.mode,
                            )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono-tabular text-2xl font-bold text-[#F26B35]">
                        {batchSummary.overallPercent}%
                      </div>
                      <div className="font-mono-tabular text-[11px] text-[#A8A39B]">
                        {batchSummary.etaSeconds !== null
                          ? `~${formatShortTime(batchSummary.etaSeconds)} ETA`
                          : `${formatShortTime(elapsedSec)} elapsed`}
                      </div>
                    </div>
                  </div>

                  {/* Overall Batch Segmented Orange Progress Bar */}
                  <div
                    role="progressbar"
                    aria-label="Overall batch progress"
                    aria-valuenow={batchSummary.overallPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="mt-4 flex items-center gap-1"
                  >
                    {Array.from({ length: totalTicks }).map((_, i) => (
                      <span
                        key={i}
                        className={`h-4 flex-1 rounded-[2px] transition-colors ${
                          i < filledTicks ? 'bg-[#F26B35]' : 'bg-[#2C2C2C]'
                        }`}
                      />
                    ))}
                  </div>

                  {/* Current clip mini bar + ETA / Elapsed footer */}
                  <div className="mt-4 rounded-2xl bg-[#1F1F1F] p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate text-[#D5D0C7]">{currentJob.stage}</span>
                      <span className="font-mono-tabular shrink-0 font-bold text-white">
                        {currentJob.progress}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#2E2E2E]">
                      <div
                        className="h-full rounded-full bg-[#F26B35] transition-[width] duration-150"
                        style={{ width: `${Math.max(4, currentJob.progress)}%` }}
                      />
                    </div>
                    <div className="font-mono-tabular mt-2 flex items-center justify-between text-[11px] text-[#A8A39B]">
                      <span>Elapsed: {formatShortTime(elapsedSec)}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {batchSummary.etaSeconds !== null
                          ? `${formatShortTime(batchSummary.etaSeconds)} left`
                          : 'Calculating…'}
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onCancelJob(currentJob.id)}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-full border border-[#333333] bg-[#222222] px-4 py-2 text-xs font-semibold text-white hover:bg-[#2F2F2F]"
                    >
                      <XCircle className="h-4 w-4 text-[#F26B35]" aria-hidden="true" />
                      <span>Cancel current</span>
                    </button>
                    {activeRunningJobs.length + waitingJobs.length > 1 && (
                      <button
                        type="button"
                        onClick={onCancelAllPending}
                        className="inline-flex min-h-[40px] items-center justify-center rounded-full border border-[#333333] bg-[#1B1B1B] px-4 py-2 text-xs font-semibold text-[#D5D0C7] hover:text-white"
                      >
                        Cancel batch ({activeRunningJobs.length + waitingJobs.length})
                      </button>
                    )}
                  </div>
                </div>

                {/* Vertical Step Timeline */}
                <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 shadow-[var(--shadow-card)]">
                  <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                    Current clip pipeline
                  </h2>
                  <ol className="mt-5 space-y-5">
                    {TIMELINE_STEPS.map((step, idx) => {
                      const state = getJobStepState(currentJob, step.id);
                      const isLast = idx === TIMELINE_STEPS.length - 1;

                      return (
                        <li
                          key={step.id}
                          className="relative flex items-start justify-between gap-4"
                        >
                          {!isLast && (
                            <span
                              aria-hidden="true"
                              className={`absolute left-[11px] top-7 h-[calc(100%-4px)] w-px ${
                                state === 'done' ? 'bg-[var(--border-strong)]' : 'bg-[var(--border-hairline)]'
                              }`}
                            />
                          )}
                          <div className="flex items-start gap-3.5 min-w-0">
                            <span
                              aria-hidden="true"
                              className={`relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${
                                state === 'done'
                                  ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]'
                                  : state === 'running'
                                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                                    : 'border-[var(--border-hover)] bg-[var(--bg-card)]'
                              }`}
                            >
                              {state === 'done' && <Check className="h-3.5 w-3.5" />}
                              {state === 'running' && (
                                <span className="h-2 w-2 rounded-full bg-[#F26B35]" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-[var(--text-primary)]">
                                {step.title}
                              </div>
                              <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                                {state === 'skipped'
                                  ? 'Skipped in Fast stream-copy mode'
                                  : step.subtitle}
                              </div>
                            </div>
                          </div>
                          <span
                            className={`text-xs font-semibold shrink-0 ${
                              state === 'done'
                                ? 'text-[var(--text-primary)]'
                                : state === 'running'
                                  ? 'text-[var(--accent-text)]'
                                  : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {state === 'done'
                              ? 'Done'
                              : state === 'running'
                                ? 'Running'
                                : state === 'skipped'
                                  ? 'Skipped'
                                  : 'Waiting'}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </>
            ) : (
              <div className="lg:sticky lg:top-6 rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-hero)] p-6 text-white shadow-[0_8px_24px_rgba(20,20,20,0.08)]">
                <div className="text-xs text-[#A8A39B]">Worker idle</div>
                <h2 className="font-display mt-1 text-xl font-bold text-white">
                  No active jobs running
                </h2>
                <p className="mt-1.5 text-xs text-[#A8A39B]">
                  Queued batches save continuously to local app storage. Start more cuts or retry
                  any failed clips from history.
                </p>
                <button
                  type="button"
                  onClick={onGoToCreate}
                  className="mt-5 inline-flex min-h-[40px] items-center rounded-full bg-white px-5 py-2 text-xs font-semibold text-[#141414] hover:bg-[#EFECE6]"
                >
                  Create new cuts
                </button>
              </div>
            )}
          </div>

          {/* Right Column (7 cols): Grouped-by-Source Active & Waiting + Persisted History */}
          <div className="lg:col-span-7 space-y-5">
            {activeSourceGroups.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-[var(--text-secondary)]">
                    Active &amp; Queued by Source ({activeSourceGroups.length}{' '}
                    {activeSourceGroups.length === 1 ? 'file' : 'files'})
                  </h2>
                  <span className="text-[11px] font-medium text-[var(--text-muted)]">
                    Each source file opens once per group
                  </span>
                </div>

                {activeSourceGroups.map((group) => (
                  <section
                    key={group.sourceId}
                    className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-[var(--shadow-card)] space-y-3"
                  >
                    {/* Source Group Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                            group.isOpen || group.runningCount > 0
                              ? 'bg-[var(--accent-soft)] text-[var(--accent-text)]'
                              : 'bg-[var(--bg-input)] text-[var(--text-secondary)]'
                          }`}
                        >
                          <FolderOpen className="h-4 w-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-bold text-[var(--text-primary)]">
                            {group.sourceName}
                          </div>
                          <div className="font-mono-tabular truncate text-[11px] text-[var(--text-muted)]">
                            {group.sourcePath}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {group.isOpen || group.runningCount > 0 ? (
                          <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                            Source stream open
                          </span>
                        ) : (
                          <span className="rounded-full bg-[var(--bg-input)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                            Opens once on start
                          </span>
                        )}
                        <span className="font-mono-tabular rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                          {group.doneCount + group.skippedCount + group.failedCount}/
                          {group.doneCount +
                            group.skippedCount +
                            group.failedCount +
                            group.runningCount +
                            group.queuedCount}{' '}
                          clips
                        </span>
                      </div>
                    </div>

                    {/* Jobs in this source group */}
                    <div className="space-y-2">
                      {group.jobs.map((job) => (
                        <div
                          key={job.id}
                          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-soft)] px-4 py-3"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="truncate text-sm font-bold text-[var(--text-primary)]">
                                  {job.cutInput.outputName}
                                </h3>
                                <StatusChip status={job.status} />
                                {job.encoderUsed && (
                                  <span className="font-mono-tabular rounded-full bg-[var(--bg-card)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                                    {job.encoderUsed}
                                  </span>
                                )}
                              </div>
                              <p className="font-mono-tabular mt-0.5 text-[11px] text-[var(--text-secondary)]">
                                {job.cutInput.layout === 'original'
                                  ? 'Original'
                                  : job.cutInput.layout}{' '}
                                ·{' '}
                                {job.cutInput.forcedExactReason
                                  ? 'Exact (mixed specs)'
                                  : formatCutModeLabel(
                                      job.cutInput.requestedMode ?? job.cutInput.mode,
                                      job.cutInput.mode,
                                    )}{' '}
                                ·{' '}
                                {job.cutInput.parts && job.cutInput.parts.length > 0
                                  ? `${job.cutInput.parts.length} ${job.cutInput.parts.length === 1 ? 'part' : 'parts'}`
                                  : `${job.cutInput.segments.length} ${job.cutInput.segments.length === 1 ? 'seg' : 'segs'}`}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => onCancelJob(job.id)}
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-[var(--status-err-text)]/30 bg-[var(--status-err-bg)] px-3 text-xs font-semibold text-[var(--status-err-text)] shrink-0"
                            >
                              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Cancel</span>
                            </button>
                          </div>

                          <div className="mt-2.5">
                            <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                              <span>{job.stage}</span>
                              <span className="font-mono-tabular font-bold text-[var(--text-primary)]">
                                {job.progress}%
                              </span>
                            </div>
                            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-hairline)]">
                              <div
                                className="h-full rounded-full bg-[#F26B35] transition-[width] duration-150"
                                style={{
                                  width: `${Math.max(job.status === 'running' ? 4 : 0, job.progress)}%`,
                                }}
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            )}

            {/* Persisted & Session History (Newest First) */}
            <div className="space-y-3">
              <h2 className="font-display text-sm font-bold text-[var(--text-secondary)]">
                History ({filteredHistory.length})
              </h2>

              {filteredHistory.length === 0 ? (
                <div className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-8 text-center text-sm text-[var(--text-secondary)]">
                  No completed, skipped, or failed jobs match this filter.
                </div>
              ) : (
                filteredHistory.map((item) => {
                  const linkedClip = item.savedClipId
                    ? savedClips.find((c) => c.id === item.savedClipId) ?? null
                    : null;
                  const totalDur = item.cutInput.segments.reduce(
                    (s, seg) => s + Math.max(0, seg.end - seg.start),
                    0,
                  );

                    const resolvedEncoder = item.encoderUsed ?? item.result?.encoderUsed;
                    const retriedOnCpu = item.retriedOnCpu ?? item.result?.retriedOnCpu;
                    const canPlayDone = Boolean(
                      (item.result?.outputPath && window.clipperDesktop) ||
                        (item.result?.blob && item.result.blob.size > 0) ||
                        (linkedClip &&
                          !linkedClip.missing &&
                          (linkedClip.filePath || (linkedClip.blob && linkedClip.blob.size > 0))),
                    );

                    return (
                    <article
                      key={item.id}
                      className="rounded-3xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 shadow-[var(--shadow-card)]"
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <h3 className="font-display truncate text-base font-bold text-[var(--text-primary)]">
                              {item.cutInput.outputName}
                            </h3>
                            <StatusChip status={item.status} />
                            {resolvedEncoder && (
                              <span className="font-mono-tabular rounded-full bg-[var(--bg-input)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                                {resolvedEncoder}
                              </span>
                            )}
                            {retriedOnCpu && (
                              <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                                Retried on CPU
                              </span>
                            )}
                          </div>
                          <p className="font-mono-tabular mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
                            <span>{item.sourceName}</span>
                            <span>·</span>
                            <span>
                              {item.cutInput.parts && item.cutInput.parts.length > 0
                                ? `${item.cutInput.parts.length} ${item.cutInput.parts.length === 1 ? 'part' : 'parts'}`
                                : `${item.cutInput.segments.length} ${item.cutInput.segments.length === 1 ? 'seg' : 'segs'}`}{' '}
                              ({formatDurationHuman(totalDur)})
                            </span>
                            <span>·</span>
                            <span>
                              {item.cutInput.layout === 'original'
                                ? 'Original'
                                : item.cutInput.layout}
                            </span>
                            <span>·</span>
                            <span>
                              {item.cutInput.forcedExactReason
                                ? 'Exact (mixed specs)'
                                : formatCutModeLabel(
                                    item.cutInput.requestedMode ?? item.cutInput.mode,
                                    item.cutInput.mode,
                                  )}
                            </span>
                            {item.result?.sizeBytes ? (
                              <>
                                <span>·</span>
                                <span className="font-semibold text-[var(--text-primary)]">
                                  {formatBytes(item.result.sizeBytes)}
                                </span>
                              </>
                            ) : null}
                            <span>·</span>
                            <span>{formatDateShort(item.finishedAt ?? item.createdAt)}</span>
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {item.status === 'done' && (item.result || linkedClip) && (
                            <>
                              <button
                                type="button"
                                disabled={!canPlayDone}
                                onClick={() => {
                                  if (item.result) {
                                    onPlayJobResult(item);
                                  } else if (linkedClip) {
                                    onPlayClip(linkedClip);
                                  }
                                }}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-3.5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)] disabled:opacity-45"
                              >
                                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Play</span>
                              </button>
                              {item.result?.outputPath && window.clipperDesktop && onRevealClip ? (
                                <button
                                  type="button"
                                  onClick={() => onRevealClip(item.result!.outputPath)}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                                >
                                  <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Show in folder</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (item.result) {
                                      onSaveClip({
                                        blob: item.result.blob,
                                        fileName: item.result.fileName,
                                        filePath: item.result.outputPath,
                                      });
                                    } else if (linkedClip) {
                                      onSaveClip(linkedClip);
                                    }
                                  }}
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                                >
                                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Save</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={onGoToLibrary}
                                className="inline-flex min-h-[36px] items-center rounded-full border border-[var(--border-hairline)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                              >
                                Library
                              </button>
                            </>
                          )}

                          {(item.status === 'failed' ||
                            item.status === 'cancelled' ||
                            item.status === 'skipped') && (
                            <>
                              <button
                                type="button"
                                onClick={() => onRetryJob(item.id)}
                                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[var(--btn-primary-bg)] px-3.5 text-xs font-semibold text-[var(--btn-primary-text)] hover:bg-[var(--btn-primary-hover)]"
                              >
                                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>{item.status === 'skipped' ? 'Re-run' : 'Retry'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onRemoveJob(item.id)}
                                aria-label={`Remove ${item.cutInput.outputName}`}
                                className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-full border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {item.status === 'failed' && item.error && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--status-err-bg)] px-4 py-2.5 text-xs font-medium text-[var(--status-err-deep)]">
                          <span className="min-w-0 flex-1 break-words">{item.error}</span>
                          {item.logPath && onOpenLog && (
                            <button
                              type="button"
                              onClick={() => onOpenLog(item.logPath!)}
                              className="inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-full border border-[var(--status-err-text)]/35 bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--status-err-deep)] hover:bg-[var(--bg-subtle)]"
                            >
                              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Open log</span>
                            </button>
                          )}
                        </div>
                      )}

                      {item.status === 'skipped' && (
                        <div className="mt-3 flex items-center gap-2 rounded-2xl bg-[var(--bg-input)] px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)]">
                          <SkipForward className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                          <span>{item.detail || item.stage || 'Skipped because output file already exists.'}</span>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
