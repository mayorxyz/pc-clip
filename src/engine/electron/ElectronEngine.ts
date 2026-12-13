import type { DesktopCutJobPayload } from '../../../electron/types';
import { resolveTargetDimensions } from '../../utils/configLoader';
import { resolveFitMode } from '../fitMode';
import {
  CutEngine,
  CutEngineError,
  CutJobInput,
  CutProgress,
  CutResult,
  VideoProbeResult,
} from '../types';

async function probeLocalFileBrowser(file: File): Promise<VideoProbeResult> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<VideoProbeResult>((resolve) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;

      const timer = window.setTimeout(() => {
        cleanup();
        resolve({
          fileName: file.name,
          filePath: file.name,
          sizeBytes: file.size,
          mimeType: file.type || 'video/mp4',
          duration: 0,
          width: 0,
          height: 0,
          hasAudio: true,
          browserPlayable: false,
          readable: false,
          error: 'Timed out reading video metadata in browser preview.',
        });
      }, 6000);

      const cleanup = () => {
        window.clearTimeout(timer);
        video.removeAttribute('src');
        video.load();
      };

      video.onloadedmetadata = () => {
        const w = video.videoWidth || 0;
        const h = video.videoHeight || 0;
        const dur = Number.isFinite(video.duration) ? video.duration : 0;
        cleanup();
        resolve({
          fileName: file.name,
          filePath: file.name,
          sizeBytes: file.size,
          mimeType: file.type || (ext === 'webm' ? 'video/webm' : 'video/mp4'),
          duration: dur,
          width: w,
          height: h,
          fps: 30,
          hasAudio: true,
          browserPlayable: w > 0 && h > 0,
          readable: dur > 0 && w > 0 && h > 0,
          error: dur <= 0 || w <= 0 ? 'Unplayable codec in browser preview (use Windows desktop app).' : undefined,
        });
      };

      video.onerror = () => {
        cleanup();
        resolve({
          fileName: file.name,
          filePath: file.name,
          sizeBytes: file.size,
          mimeType: file.type || 'video/mp4',
          duration: 0,
          width: 0,
          height: 0,
          hasAudio: true,
          browserPlayable: false,
          readable: false,
          error: 'Container/codec requires native FFmpeg desktop app.',
        });
      };

      video.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export class ElectronEngine implements CutEngine {
  readonly name = window.clipperDesktop ? 'FFmpeg Desktop Engine' : 'Browser Preview (Desktop FFmpeg Required for Export)';
  private activeJobId: string | null = null;
  private defaultOutputDir = '';

  setDefaultOutputDir(dir: string): void {
    this.defaultOutputDir = dir;
  }

  async probe(source: File | string): Promise<VideoProbeResult> {
    const bridge = window.clipperDesktop;
    if (bridge) {
      const targetPath =
        typeof source === 'string'
          ? source
          : bridge.files.getPathForFile(source);
      if (targetPath) {
        return await bridge.ffmpeg.probe(targetPath);
      }
    }
    if (source instanceof File) {
      return await probeLocalFileBrowser(source);
    }
    return {
      fileName: String(source).split(/[/\\]/).pop() || 'video.mp4',
      filePath: String(source),
      sizeBytes: 0,
      mimeType: 'video/mp4',
      duration: 0,
      width: 0,
      height: 0,
      hasAudio: false,
      browserPlayable: false,
      readable: false,
      error: 'Desktop runtime required to probe file paths.',
    };
  }

  async openSource(): Promise<void> {
    // Disk paths are streamed natively by FFmpeg without loading source files into RAM
  }

  async closeSource(): Promise<void> {
    // Nothing buffered in renderer RAM
  }

  async outputExists(outputPathOrName: string): Promise<boolean> {
    const bridge = window.clipperDesktop;
    if (!bridge) return false;
    const targetName = outputPathOrName.split(/[/\\]/).pop() || outputPathOrName;
    const outDir = this.defaultOutputDir;
    return await bridge.files.outputExists(outDir, targetName);
  }

  async cut(job: CutJobInput, onProgress: (info: CutProgress) => void): Promise<CutResult> {
    const bridge = window.clipperDesktop;
    if (!bridge) {
      throw new CutEngineError(
        'Real FFmpeg cutting runs inside the Clipper Windows desktop app. Launch via Electron or install the Windows build.',
        'EXECUTION_FAILED',
      );
    }

    this.activeJobId = job.id;
    const sourceW = job.sourceProbe?.width || 1920;
    const sourceH = job.sourceProbe?.height || 1080;
    const targetDims =
      job.resolution && job.resolution.width > 0 && job.resolution.height > 0
        ? { width: job.resolution.width, height: job.resolution.height }
        : resolveTargetDimensions(
            job.layout,
            job.fitMode ?? 'auto',
            sourceW,
            sourceH,
            job.resolution?.preset ?? 'highest',
            job.resolution?.customWidth,
            job.resolution?.customHeight,
          );

    const resolvedFit = resolveFitMode(
      job.fitMode ?? 'auto',
      sourceW,
      sourceH,
      targetDims.width,
      targetDims.height,
      job.layout,
    );

    const unsubscribe = bridge.ffmpeg.onJobProgress((evt) => {
      if (evt.jobId === job.id) {
        onProgress({
          progress: evt.progress,
          stage: evt.stage,
          detail: evt.detail,
          step: evt.step,
          encoderUsed: evt.encoderUsed,
        });
      }
    });

    const payload: DesktopCutJobPayload = {
      id: job.id,
      sourcePath: job.sourcePath,
      outputDir: job.outputDir || this.defaultOutputDir,
      outputName: job.outputName,
      clashBehavior: job.clashBehavior === 'skip' || job.clashBehavior === 'ask' ? job.clashBehavior : 'rename',
      segments: job.segments,
      parts: job.parts?.map((p) => ({
        sourcePath: p.sourcePath,
        start: p.start,
        end: p.end,
        width: p.sourceProbe?.width,
        height: p.sourceProbe?.height,
        rotation: p.sourceProbe?.rotation,
        fps: p.sourceProbe?.fps,
        hasAudio: p.sourceProbe?.hasAudio,
        isHdr: p.sourceProbe?.isHdr,
        isVfr: p.sourceProbe?.isVfr,
      })),
      mode: job.mode,
      forcedExactReason: job.forcedExactReason,
      targetWidth: targetDims.width,
      targetHeight: targetDims.height,
      filterGraph: job.filterGraph ?? null,
      fitMode: resolvedFit.mode,
      cropAlign: job.cropAlign ?? 'center',
      letterboxColor: job.letterboxColor ?? '#000000',
      crf: job.videoOptions?.crf ?? 23,
      encoderPreset: job.videoOptions?.preset ?? 'veryfast',
      fps: job.videoOptions?.fps ?? 'keep',
      audioMode: job.audioOptions?.mode ?? 'keep',
      audioBitrate: job.audioOptions?.bitrate ?? '128k',
      hardwareAcceleration: job.hardwareAcceleration ?? 'auto',
      sourceHasAudio: job.sourceProbe?.hasAudio ?? true,
      sourceIsHdr: job.sourceProbe?.isHdr ?? false,
      sourceIsVfr: job.sourceProbe?.isVfr ?? false,
      sourceWidth: job.sourceProbe?.width,
      sourceHeight: job.sourceProbe?.height,
      sourceFps: job.sourceProbe?.fps,
    };

    try {
      const res = await bridge.ffmpeg.runJob(payload);
      return {
        fileName: res.fileName,
        outputPath: res.outputPath,
        mimeType: 'video/mp4',
        sizeBytes: res.sizeBytes,
        durationSeconds: res.durationSeconds,
        width: res.width,
        height: res.height,
        encoderUsed: res.encoderUsed,
        retriedOnCpu: res.retriedOnCpu,
        simulated: false,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('CANCELLED')) {
        throw new CutEngineError('Job cancelled by user.', 'CANCELLED');
      }
      throw new CutEngineError(msg, 'EXECUTION_FAILED');
    } finally {
      unsubscribe();
      if (this.activeJobId === job.id) {
        this.activeJobId = null;
      }
    }
  }

  async cancel(jobId?: string): Promise<void> {
    const bridge = window.clipperDesktop;
    if (!bridge) return;
    await bridge.ffmpeg.cancelJob(jobId ?? this.activeJobId ?? undefined);
  }
}
