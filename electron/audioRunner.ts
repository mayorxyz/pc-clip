import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { resolveFfmpegBinaries } from './ffmpegResolver';
import { probeMedia } from './ffmpegRunner';
import {
  AudioExtractRequest,
  AudioExtractResult,
  AudioFormatPreset,
  AudioItemResult,
  AudioProgressEvent,
} from './types';
import {
  fromWinLongPath,
  safeJoinPath,
  sanitizeWindowsFileName,
  toWinLongPath,
} from './winPaths';

interface FormatSpec {
  ext: '.mp3' | '.m4a';
  codecArgs: string[];
}

const FORMAT_SPECS: Record<AudioFormatPreset, FormatSpec> = {
  ai: {
    ext: '.mp3',
    codecArgs: ['-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k'],
  },
  high: {
    ext: '.m4a',
    codecArgs: ['-vn', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'],
  },
};

interface ActiveAudioBatch {
  jobId: string;
  proc: ChildProcess | null;
  cancelled: boolean;
  /** Files created for the currently executing input item (deleted on cancel). */
  currentTempFiles: string[];
  currentCreatedOutputs: string[];
}

const activeAudioBatches = new Map<string, ActiveAudioBatch>();

export function formatAudioPartStartStamp(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  return `${String(hrs).padStart(2, '0')}-${String(mins).padStart(2, '0')}-${String(secs).padStart(2, '0')}`;
}

export function resolveUniqueAudioOutputPath(
  outputDir: string,
  baseName: string,
  ext: string,
): { finalPath: string; fileName: string } {
  const safeDir = toWinLongPath(outputDir);
  fs.mkdirSync(safeDir, { recursive: true });
  const safeBase = sanitizeWindowsFileName(baseName, 'audio');
  const normalizedExt = ext.startsWith('.') ? ext : `.${ext}`;

  let candidateName = `${safeBase}${normalizedExt}`;
  let candidatePath = safeJoinPath(safeDir, candidateName);
  let counter = 1;

  while (fs.existsSync(candidatePath)) {
    candidateName = `${safeBase}_${counter}${normalizedExt}`;
    candidatePath = safeJoinPath(safeDir, candidateName);
    counter += 1;
    if (counter > 9999) {
      candidateName = `${safeBase}_${Date.now()}${normalizedExt}`;
      candidatePath = safeJoinPath(safeDir, candidateName);
      break;
    }
  }

  return { finalPath: candidatePath, fileName: candidateName };
}

function unlinkFilesSafe(paths: string[]): void {
  for (const filePath of paths) {
    try {
      const safe = toWinLongPath(filePath);
      if (fs.existsSync(safe)) {
        fs.unlinkSync(safe);
      }
    } catch {
      // Ignore cleanup errors for locked or already-removed files
    }
  }
}

function killProcessGracefully(proc: ChildProcess | null): void {
  if (!proc || proc.killed) return;
  try {
    proc.stdin?.write('q\n');
  } catch {
    // Ignore closed stdin
  }
  const sigtermTimer = setTimeout(() => {
    if (!proc.killed) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
    }
  }, 350);
  sigtermTimer.unref?.();

  const sigkillTimer = setTimeout(() => {
    if (!proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // Ignore
      }
    }
  }, 1200);
  sigkillTimer.unref?.();
}

function killProcessImmediate(proc: ChildProcess | null): void {
  if (!proc || proc.killed) return;
  try {
    proc.kill('SIGTERM');
  } catch {
    // Ignore
  }
  try {
    proc.kill('SIGKILL');
  } catch {
    // Ignore
  }
}

function parseOutTimeSeconds(progressChunk: string): number | null {
  const usMatch = progressChunk.match(/out_time_us=(\d+)/);
  if (usMatch) {
    const val = parseInt(usMatch[1], 10);
    if (Number.isFinite(val) && val >= 0) {
      return val / 1_000_000;
    }
  }
  const msMatch = progressChunk.match(/out_time_ms=(\d+)/);
  if (msMatch) {
    const val = parseInt(msMatch[1], 10);
    if (Number.isFinite(val) && val >= 0) {
      return val / 1_000_000;
    }
  }
  return null;
}

interface PartPlan {
  index: number;
  startSec: number;
  durationSec: number | null;
  baseName: string;
}

function buildPartPlans(
  rawFileName: string,
  totalDurationSec: number,
  splitMinutes?: number | null,
): PartPlan[] {
  const safeBase = sanitizeWindowsFileName(rawFileName, 'audio');
  const validSplit =
    typeof splitMinutes === 'number' && Number.isFinite(splitMinutes) && splitMinutes > 0
      ? splitMinutes * 60
      : null;

  if (!validSplit) {
    return [
      {
        index: 0,
        startSec: 0,
        durationSec: totalDurationSec > 0 ? totalDurationSec : null,
        baseName: safeBase,
      },
    ];
  }

  if (totalDurationSec <= 0) {
    return [
      {
        index: 0,
        startSec: 0,
        durationSec: null,
        baseName: `${safeBase}_part001_from_00-00-00`,
      },
    ];
  }

  const plans: PartPlan[] = [];
  let offset = 0;
  let partIdx = 0;
  while (totalDurationSec - offset > 0.05) {
    const remaining = totalDurationSec - offset;
    const dur = Math.min(validSplit, remaining);
    const partNum = String(partIdx + 1).padStart(3, '0');
    const stamp = formatAudioPartStartStamp(offset);
    plans.push({
      index: partIdx,
      startSec: offset,
      durationSec: dur,
      baseName: `${safeBase}_part${partNum}_from_${stamp}`,
    });
    offset += validSplit;
    partIdx += 1;
  }

  return plans.length > 0
    ? plans
    : [
        {
          index: 0,
          startSec: 0,
          durationSec: totalDurationSec,
          baseName: `${safeBase}_part001_from_00-00-00`,
        },
      ];
}

function runFfmpegAudioSegment(params: {
  batch: ActiveAudioBatch;
  ffmpegPath: string;
  args: string[];
  partDurationSec: number | null;
  onOutTime: (elapsedSec: number) => void;
}): Promise<{ ok: boolean; cancelled: boolean; stderr: string; exitCode: number | null }> {
  const { batch, ffmpegPath, args, onOutTime } = params;

  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath, args, { windowsHide: true });
    batch.proc = proc;

    let stderr = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      const sec = parseOutTimeSeconds(chunk.toString('utf8'));
      if (sec !== null) {
        onOutTime(sec);
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    proc.on('close', (code) => {
      if (batch.proc === proc) {
        batch.proc = null;
      }
      resolve({
        ok: !batch.cancelled && code === 0,
        cancelled: batch.cancelled,
        stderr,
        exitCode: code,
      });
    });

    proc.on('error', (err) => {
      if (batch.proc === proc) {
        batch.proc = null;
      }
      resolve({
        ok: false,
        cancelled: batch.cancelled,
        stderr: `${stderr}\n${err.message}`.trim(),
        exitCode: -1,
      });
    });
  });
}

export async function extractAudioBatch(
  req: AudioExtractRequest,
  onProgress: (evt: AudioProgressEvent) => void,
): Promise<AudioExtractResult> {
  const { ffmpegPath } = resolveFfmpegBinaries();
  const formatSpec = FORMAT_SPECS[req.format] ?? FORMAT_SPECS.ai;
  const outputDirClean = fromWinLongPath(req.outputDir);
  const safeOutputDir = toWinLongPath(outputDirClean);
  fs.mkdirSync(safeOutputDir, { recursive: true });

  const batch: ActiveAudioBatch = {
    jobId: req.jobId,
    proc: null,
    cancelled: false,
    currentTempFiles: [],
    currentCreatedOutputs: [],
  };
  activeAudioBatches.set(req.jobId, batch);

  const results: AudioItemResult[] = [];
  const total = req.inputPaths.length;

  try {
    for (let i = 0; i < total; i++) {
      const rawPath = req.inputPaths[i];
      const displayPath = fromWinLongPath(rawPath);
      const fileName = path.basename(displayPath);

      if (batch.cancelled) {
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'cancelled',
          progress: 0,
          stage: 'Cancelled',
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'cancelled',
          outputPaths: [],
        });
        continue;
      }

      batch.currentTempFiles = [];
      batch.currentCreatedOutputs = [];

      onProgress({
        jobId: req.jobId,
        filePath: displayPath,
        fileName,
        index: i,
        total,
        status: 'running',
        progress: 2,
        stage: 'Inspecting audio stream',
      });

      const safeIn = toWinLongPath(displayPath);
      if (!fs.existsSync(safeIn)) {
        const msg = 'Source file not found on disk.';
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'failed',
          progress: 0,
          stage: 'File missing',
          error: msg,
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'failed',
          outputPaths: [],
          error: msg,
        });
        continue;
      }

      const probe = await probeMedia(displayPath);

      if (batch.cancelled) {
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'cancelled',
          progress: 0,
          stage: 'Cancelled',
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'cancelled',
          outputPaths: [],
        });
        continue;
      }

      if (!probe.hasAudio) {
        const isUnreadableError =
          Boolean(probe.error) &&
          probe.error !== 'No video stream found inside container.' &&
          probe.error !== 'Container duration or dimensions are invalid.';

        if (isUnreadableError) {
          onProgress({
            jobId: req.jobId,
            filePath: displayPath,
            fileName,
            index: i,
            total,
            status: 'failed',
            progress: 0,
            stage: 'Could not read file',
            error: probe.error,
          });
          results.push({
            filePath: displayPath,
            fileName,
            status: 'failed',
            outputPaths: [],
            error: probe.error,
          });
        } else {
          const reason = 'No audio track found in this file.';
          onProgress({
            jobId: req.jobId,
            filePath: displayPath,
            fileName,
            index: i,
            total,
            status: 'skipped',
            progress: 0,
            stage: 'Skipped — no audio track',
            reason,
          });
          results.push({
            filePath: displayPath,
            fileName,
            status: 'skipped',
            outputPaths: [],
            reason,
          });
        }
        continue;
      }

      const plans = buildPartPlans(fileName, probe.duration, req.splitMinutes);
      const outputPaths: string[] = [];
      let totalOutputBytes = 0;
      let itemFailedError: string | null = null;
      let lastPctSent = 2;
      let lastSendTime = 0;

      for (const plan of plans) {
        if (batch.cancelled) break;

        const uniqueTarget = resolveUniqueAudioOutputPath(
          safeOutputDir,
          plan.baseName,
          formatSpec.ext,
        );
        const tmpFileName = `.${path.basename(uniqueTarget.finalPath)}.${process.pid}.${Date.now()}.${Math.random()
          .toString(36)
          .slice(2, 6)}.tmp${formatSpec.ext}`;
        const tmpPath = safeJoinPath(safeOutputDir, tmpFileName);
        batch.currentTempFiles.push(tmpPath);

        const partLabel =
          plans.length > 1
            ? `Extracting part ${plan.index + 1} of ${plans.length}`
            : `Extracting ${req.format === 'ai' ? 'MP3' : 'M4A'} audio`;

        const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
        if (plan.startSec > 0) {
          args.push('-ss', plan.startSec.toFixed(3));
        }
        args.push('-i', safeIn);
        if (plan.durationSec !== null && plan.durationSec > 0) {
          args.push('-t', plan.durationSec.toFixed(3));
        }
        args.push(
          '-map',
          '0:a:0',
          ...formatSpec.codecArgs,
          '-progress',
          'pipe:1',
          '-nostats',
          tmpPath,
        );

        const runRes = await runFfmpegAudioSegment({
          batch,
          ffmpegPath,
          args,
          partDurationSec: plan.durationSec,
          onOutTime: (elapsedSec) => {
            if (batch.cancelled) return;
            const now = Date.now();
            let pct = 50;
            if (probe.duration > 0) {
              const globalSec = Math.min(probe.duration, plan.startSec + elapsedSec);
              pct = Math.max(3, Math.min(98, Math.round((globalSec / probe.duration) * 95) + 2));
            }
            if (pct !== lastPctSent && now - lastSendTime >= 150) {
              lastPctSent = pct;
              lastSendTime = now;
              onProgress({
                jobId: req.jobId,
                filePath: displayPath,
                fileName,
                index: i,
                total,
                status: 'running',
                progress: pct,
                stage: partLabel,
                partCount: plans.length,
              });
            }
          },
        });

        if (batch.cancelled || runRes.cancelled) {
          unlinkFilesSafe(batch.currentTempFiles);
          unlinkFilesSafe(batch.currentCreatedOutputs);
          batch.currentTempFiles = [];
          batch.currentCreatedOutputs = [];
          break;
        }

        if (!runRes.ok) {
          unlinkFilesSafe([tmpPath]);
          batch.currentTempFiles = batch.currentTempFiles.filter((p) => p !== tmpPath);
          const tail = runRes.stderr.trim().split(/\r?\n/).pop() || `FFmpeg exited with code ${runRes.exitCode}`;
          itemFailedError =
            plans.length > 1 ? `Part ${plan.index + 1} failed: ${tail}` : tail;
          // Remove partial split outputs for this failed file so nothing incomplete remains
          unlinkFilesSafe(batch.currentCreatedOutputs);
          batch.currentCreatedOutputs = [];
          break;
        }

        // Guard against race conditions — never overwrite an existing file on rename
        let finalDest = uniqueTarget.finalPath;
        if (fs.existsSync(finalDest)) {
          finalDest = resolveUniqueAudioOutputPath(
            safeOutputDir,
            plan.baseName,
            formatSpec.ext,
          ).finalPath;
        }

        fs.renameSync(tmpPath, finalDest);
        batch.currentTempFiles = batch.currentTempFiles.filter((p) => p !== tmpPath);
        batch.currentCreatedOutputs.push(finalDest);
        outputPaths.push(fromWinLongPath(finalDest));

        try {
          totalOutputBytes += fs.statSync(finalDest).size;
        } catch {
          // Ignore stat error
        }

        if (plans.length > 1) {
          const pct = Math.max(
            3,
            Math.min(98, Math.round(((plan.index + 1) / plans.length) * 95) + 2),
          );
          onProgress({
            jobId: req.jobId,
            filePath: displayPath,
            fileName,
            index: i,
            total,
            status: 'running',
            progress: pct,
            stage: `Saved part ${plan.index + 1} of ${plans.length}`,
            partCount: plans.length,
          });
        }
      }

      if (batch.cancelled) {
        unlinkFilesSafe(batch.currentTempFiles);
        unlinkFilesSafe(batch.currentCreatedOutputs);
        batch.currentTempFiles = [];
        batch.currentCreatedOutputs = [];

        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'cancelled',
          progress: 0,
          stage: 'Cancelled — partial output deleted',
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'cancelled',
          outputPaths: [],
        });
        continue;
      }

      if (itemFailedError) {
        onProgress({
          jobId: req.jobId,
          filePath: displayPath,
          fileName,
          index: i,
          total,
          status: 'failed',
          progress: 0,
          stage: 'Extraction failed',
          error: itemFailedError,
        });
        results.push({
          filePath: displayPath,
          fileName,
          status: 'failed',
          outputPaths: [],
          error: itemFailedError,
        });
        continue;
      }

      batch.currentCreatedOutputs = [];
      onProgress({
        jobId: req.jobId,
        filePath: displayPath,
        fileName,
        index: i,
        total,
        status: 'done',
        progress: 100,
        stage:
          outputPaths.length > 1
            ? `Saved ${outputPaths.length} parts`
            : `Saved ${path.basename(outputPaths[0])}`,
        outputPaths,
        durationSeconds: probe.duration > 0 ? probe.duration : undefined,
        sizeBytes: totalOutputBytes,
        partCount: outputPaths.length,
      });
      results.push({
        filePath: displayPath,
        fileName,
        status: 'done',
        outputPaths,
        durationSeconds: probe.duration > 0 ? probe.duration : undefined,
        sizeBytes: totalOutputBytes,
      });
    }
  } finally {
    unlinkFilesSafe(batch.currentTempFiles);
    activeAudioBatches.delete(req.jobId);
  }

  return {
    jobId: req.jobId,
    cancelled: batch.cancelled,
    items: results,
  };
}

export function cancelAudioExtraction(jobId?: string): void {
  if (jobId) {
    const batch = activeAudioBatches.get(jobId);
    if (!batch) return;
    batch.cancelled = true;
    killProcessGracefully(batch.proc);
    unlinkFilesSafe(batch.currentTempFiles);
    unlinkFilesSafe(batch.currentCreatedOutputs);
    batch.currentTempFiles = [];
    batch.currentCreatedOutputs = [];
    return;
  }

  for (const batch of activeAudioBatches.values()) {
    batch.cancelled = true;
    killProcessGracefully(batch.proc);
    unlinkFilesSafe(batch.currentTempFiles);
    unlinkFilesSafe(batch.currentCreatedOutputs);
    batch.currentTempFiles = [];
    batch.currentCreatedOutputs = [];
  }
}

export function killAllAudioWork(): void {
  for (const batch of activeAudioBatches.values()) {
    batch.cancelled = true;
    killProcessImmediate(batch.proc);
    unlinkFilesSafe(batch.currentTempFiles);
    unlinkFilesSafe(batch.currentCreatedOutputs);
    batch.currentTempFiles = [];
    batch.currentCreatedOutputs = [];
  }
  activeAudioBatches.clear();
}
