import { AlertCircle, CheckCircle2, Clock, Loader2, SkipForward, XCircle } from 'lucide-react';
import { QueueJobStatus } from '../types/app';

interface StatusChipProps {
  status: QueueJobStatus;
}

export function StatusChip({ status }: StatusChipProps) {
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFF1EB] px-2.5 py-1 text-xs font-semibold text-[#C24515]">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span>Running</span>
      </span>
    );
  }

  if (status === 'queued') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFECE6] px-2.5 py-1 text-xs font-medium text-[#5C5954]">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Queued</span>
      </span>
    );
  }

  if (status === 'done') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E8F5EE] px-2.5 py-1 text-xs font-semibold text-[#136F3E]">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Done</span>
      </span>
    );
  }

  if (status === 'skipped') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFECE6] px-2.5 py-1 text-xs font-semibold text-[#5C5954]">
        <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Skipped</span>
      </span>
    );
  }

  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FCECEC] px-2.5 py-1 text-xs font-semibold text-[#B42318]">
        <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Failed</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFECE6] px-2.5 py-1 text-xs font-medium text-[#5C5954]">
      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Cancelled</span>
    </span>
  );
}
