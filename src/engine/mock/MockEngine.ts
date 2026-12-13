import { resolveTargetDimensions } from '../../utils/configLoader';
import { buildVideoFilterGraph } from '../filterGraph';
import { resolveFitMode } from '../fitMode';
import {
  CutEngine,
  CutEngineError,
  CutJobInput,
  CutProgress,
  CutResult,
  VideoProbeResult,
} from '../types';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function getSourceName(source: File | string): string {
  if (typeof source === 'string') {
    const parts = source.split(/[/\\]/);
    return parts[parts.length - 1] || source;
  }
  return source.name;
}

export class MockEngine implements CutEngine {
  readonly name = 'MockEngine (Desktop FFmpeg Prototype)';

  private openSources = new Set<string>();
  private cancelledJobs = new Set<string>();
  private globalCancel = false;
  private knownOutputs = new Set<string>([
    'demo_intro_hook_9x16.mp4',
    'demo_01_orig.mp4',
    'existing_output_clip.mp4',
  ]);
  private cutAttemptCounter = 0;

  async probe(source: File | string): Promise<VideoProbeResult> {
    const fileName = getSourceName(source);
    const sizeBytes = typeof source === 'string' ? 320 * 1024 * 1024 : source.size;

    await sleep(60);

    if (fileName.includes('corrupt') || sizeBytes === 0) {
      return {
        fileName,
        filePath: typeof source === 'string' ? source : source.name,
        sizeBytes,
        mimeType: 'video/mp4',
        duration: 0,
        width: 0,
        height: 0,
        hasAudio: false,
        browserPlayable: false,
        readable: false,
        error: 'moov atom missing — file header is unreadable.',
      };
    }

    return {
      fileName,
      filePath: typeof source === 'string' ? source : source.name,
      sizeBytes,
      mimeType: fileName.endsWith('.webm') ? 'video/webm' : 'video/mp4',
      duration: 185.4,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
      codec: 'h264',
      pixelFormat: 'yuv420p',
      rotation: 0,
      audioCodec: 'aac',
      audioSampleRate: 48000,
      audioChannels: 2,
      browserPlayable: typeof source !== 'string',
      readable: true,
    };
  }

  async openSource(sourceId: string, source: File | string): Promise<void> {
    this.globalCancel = false;
    if (this.openSources.has(sourceId)) return;
    const name = getSourceName(source);
    if (name.includes('corrupt')) {
      throw new CutEngineError(
        `Unable to open "${name}": file header is unreadable on disk.`,
        'FILE_UNREADABLE',
      );
    }
    // Simulate opening the file demuxer once per source group
    await sleep(160);
    this.openSources.add(sourceId);
  }

  async closeSource(sourceId: string): Promise<void> {
    this.openSources.delete(sourceId);
    await sleep(25);
  }

  async outputExists(outputPathOrName: string): Promise<boolean> {
    const clean = outputPathOrName.split(/[/\\]/).pop()?.toLowerCase() ?? '';
    return this.knownOutputs.has(clean) || clean.includes('existing_');
  }

  async cut(job: CutJobInput, onProgress: (info: CutProgress) => void): Promise<CutResult> {
    this.globalCancel = false;
    this.cancelledJobs.delete(job.id);
    this.cutAttemptCounter += 1;

    const parts = job.parts && job.parts.length > 0 ? job.parts : null;
    if (!job.segments.length && !parts) {
      throw new CutEngineError('At least one start/end segment is required.', 'EXECUTION_FAILED');
    }

    if (parts) {
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        if (!Number.isFinite(p.start) || !Number.isFinite(p.end) || p.end <= p.start) {
          throw new CutEngineError(
            `Part ${i + 1} (${p.sourcePath}) has invalid range (${p.start}s to ${p.end}s).`,
            'EXECUTION_FAILED',
          );
        }
      }
    } else {
      for (let i = 0; i < job.segments.length; i++) {
        const seg = job.segments[i];
        if (!Number.isFinite(seg.start) || !Number.isFinite(seg.end) || seg.end <= seg.start) {
          throw new CutEngineError(
            `Segment ${i + 1} has invalid range (${seg.start}s to ${seg.end}s).`,
            'EXECUTION_FAILED',
          );
        }
      }
    }

    const totalSegDuration = parts
      ? parts.reduce((sum, p) => sum + Math.max(0.1, p.end - p.start), 0)
      : job.segments.reduce((sum, s) => sum + Math.max(0.1, s.end - s.start), 0);

    const srcW = job.sourceProbe?.width || 1920;
    const srcH = job.sourceProbe?.height || 1080;
    const dims = job.resolution
      ? { width: job.resolution.width, height: job.resolution.height }
      : resolveTargetDimensions(
          job.layout,
          job.fitMode ?? 'auto',
          srcW,
          srcH,
          'highest',
        );
    const fitDecision = resolveFitMode(
      job.fitMode ?? 'auto',
      srcW,
      srcH,
      dims.width,
      dims.height,
      job.layout,
    );
    const filterGraph =
      job.filterGraph !== undefined
        ? job.filterGraph
        : buildVideoFilterGraph({
            sourceW: srcW,
            sourceH: srcH,
            targetW: dims.width,
            targetH: dims.height,
            fitMode: fitDecision.mode,
            cropAlign: job.cropAlign,
            letterboxColor: job.letterboxColor,
          });

    const distinctSourceCount = parts
      ? new Set(parts.map((p) => p.sourceId)).size
      : 1;
    const shapeOrScaleModified =
      filterGraph !== null ||
      (job.resolution !== undefined && job.resolution.preset !== 'highest');
    const needsEncode =
      job.mode === 'exact' ||
      shapeOrScaleModified ||
      Boolean(job.forcedExactReason) ||
      distinctSourceCount > 1;
    const isAlreadyOpen = this.openSources.has(job.sourceId);

    const checkCancelled = () => {
      if (this.globalCancel || this.cancelledJobs.has(job.id)) {
        throw new CutEngineError('Cut job was cancelled.', 'CANCELLED');
      }
    };

    // Step 1: Reading / Opening source (fast if source already opened in batch group)
    onProgress({
      progress: 8,
      step: 'reading',
      stage: parts && distinctSourceCount > 1
        ? `Opening ${distinctSourceCount} source streams`
        : isAlreadyOpen
          ? 'Reusing open source stream'
          : 'Opening source file',
      detail: job.sourcePath,
    });
    await sleep(isAlreadyOpen ? 70 : 210);
    checkCancelled();

    // Deterministic or realistic occasional mock failure (~4.5% chance on first attempt)
    const failureSeed = this.cutAttemptCounter % 21 === 0 || job.outputName.toLowerCase().includes('fail_test');

    // Step 2: Cutting / Demuxing
    const partOrSegCount = parts ? parts.length : job.segments.length;
    const cutSteps = needsEncode ? 4 : 6;
    for (let i = 1; i <= cutSteps; i++) {
      checkCancelled();
      const pct = needsEncode ? 15 + i * 7 : 18 + i * 12;
      onProgress({
        progress: Math.min(88, pct),
        step: 'cutting',
        stage: parts
          ? `Concatenating ${partOrSegCount} parts`
          : needsEncode
            ? 'Seeking segment keyframes'
            : 'Stream-copying packets',
        detail: parts
          ? `${partOrSegCount} parts across ${distinctSourceCount} ${distinctSourceCount === 1 ? 'file' : 'files'} · ${needsEncode ? 'exact' : job.mode}`
          : `${job.segments.length} ${job.segments.length === 1 ? 'segment' : 'segments'} · ${job.mode}`,
      });
      await sleep(needsEncode ? 95 : 110);
    }

    if (failureSeed && !job.outputName.includes('_retried')) {
      const reasons = [
        'Non-monotonous DTS in audio stream during muxing. Retry to rebuild packet timestamps.',
        'Source keyframe alignment drifted beyond threshold. Retry or switch row to Exact mode.',
        'Transient disk write lock while flushing MP4 moov atom. Click Retry to re-run.',
      ];
      throw new CutEngineError(
        reasons[this.cutAttemptCounter % reasons.length],
        'EXECUTION_FAILED',
      );
    }

    // Step 3: Encoding (when Exact, mixed-spec join, or non-original ratio)
    if (needsEncode) {
      const encodeSteps = 7;
      for (let i = 1; i <= encodeSteps; i++) {
        checkCancelled();
        const pct = 44 + Math.round((i / encodeSteps) * 48);
        onProgress({
          progress: Math.min(93, pct),
          step: 'encoding',
          stage: job.forcedExactReason ? 'Normalizing streams & encoding' : 'Encoding frames',
          detail: `${dims.width}×${dims.height} · ${fitDecision.mode} · CRF ${job.videoOptions?.crf ?? 23}`,
        });
        await sleep(110);
      }
    }

    checkCancelled();

    // Step 4: Writing to disk
    onProgress({
      progress: 96,
      step: 'saving',
      stage: 'Writing output to disk',
      detail: job.outputName,
    });
    await sleep(90);
    checkCancelled();

    const fileName = /\.(mp4|webm|mov)$/i.test(job.outputName)
      ? job.outputName
      : `${job.outputName}.mp4`;
    const outputPath = job.outputPath || fileName;
    this.knownOutputs.add(fileName.toLowerCase());

    const estimatedBitrateBps = needsEncode ? 3_800_000 : 5_200_000;
    const simulatedBytes = Math.max(
      240_000,
      Math.round((estimatedBitrateBps / 8) * totalSegDuration),
    );

    const payload = JSON.stringify({
      simulated: true,
      fileName,
      sourcePath: job.sourcePath,
      layout: job.layout,
      fitMode: fitDecision.mode,
      cropAlign: job.cropAlign ?? 'center',
      letterboxColor: job.letterboxColor ?? '#000000',
      resolution: job.resolution ?? { preset: 'highest', width: dims.width, height: dims.height },
      filterGraph,
      mode: needsEncode ? 'exact' : job.mode,
      forcedExactReason: job.forcedExactReason,
      width: dims.width,
      height: dims.height,
      durationSeconds: totalSegDuration,
      segments: job.segments,
      partsCount: parts?.length ?? job.segments.length,
    });
    const blob = new Blob([payload], { type: 'application/x-clipper-mock' });

    onProgress({
      progress: 100,
      step: 'saving',
      stage: 'Saved to disk',
      detail: fileName,
    });

    return {
      blob,
      fileName,
      outputPath,
      mimeType: 'video/mp4',
      sizeBytes: simulatedBytes,
      durationSeconds: totalSegDuration,
      width: dims.width,
      height: dims.height,
      simulated: true,
    };
  }

  async cancel(jobId?: string): Promise<void> {
    if (jobId) {
      this.cancelledJobs.add(jobId);
    } else {
      this.globalCancel = true;
    }
  }
}
