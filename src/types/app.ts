import { CutJobInput, CutResult, CutStep, IndexedSourceFile } from '../engine';

export type PageId = 'library' | 'create' | 'audio' | 'captions' | 'queue' | 'settings';

export type SourceVideo = IndexedSourceFile;

export type QueueJobStatus =
  | 'queued'
  | 'running'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'skipped';

export interface QueueJob {
  id: string;
  batchId?: string;
  sourceId: string;
  sourcePath: string;
  cutInput: CutJobInput;
  sourceName: string;
  status: QueueJobStatus;
  progress: number;
  stage: string;
  detail?: string;
  step?: CutStep;
  encoderUsed?: string;
  retriedOnCpu?: boolean;
  logPath?: string;
  error?: string;
  result?: CutResult;
  savedClipId?: string;
  savedMethod?: 'folder' | 'download' | 'disk';
  retryCount?: number;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}
