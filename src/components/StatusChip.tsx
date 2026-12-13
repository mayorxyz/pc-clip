import { AlertCircle, CheckCircle2, Clock, Loader2, SkipForward, XCircle } from 'lucide-react';
import { QueueJobStatus } from '../types/app';

interface StatusChipProps {
  status: QueueJobStatus;
}

export function StatusChip({ status }: StatusChipProps) {
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-text)]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span>Running</span>
      </span>
    );
  }

  if (status === 'queued') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Queued</span>
      </span>
    );
  }

  if (status === 'done') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-ok-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--status-ok-text)]">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Done</span>
      </span>
    );
  }

  if (status === 'skipped') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-semibold text-[var(--text-secondary)]">
        <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Skipped</span>
      </span>
    );
  }

  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--status-err-bg)] px-2.5 py-1 text-xs font-semibold text-[var(--status-err-text)]">
        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Failed</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)]">
      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Cancelled</span>
    </span>
  );
}
