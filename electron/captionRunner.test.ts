import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildCaptionFfmpegArgs,
  buildWhisperArgs,
  cancelCaptionExtraction,
  computeWhisperThreadCount,
  estimateCaptionDiskBytes,
  extractCaptionsBatch,
  parseWhisperProgressPercent,
  resolveUniqueCaptionOutputTriple,
} from './captionRunner';
import { resolveFfmpegBinaries } from './ffmpegResolver';

// 1. Thread count limiting keeps UI responsive
assert.equal(computeWhisperThreadCount(1), 1);
assert.equal(computeWhisperThreadCount(2), 1);
assert.equal(computeWhisperThreadCount(4), 3);
assert.equal(computeWhisperThreadCount(6), 4);
assert.equal(computeWhisperThreadCount(8), 6);
assert.equal(computeWhisperThreadCount(16), 8);
assert.equal(computeWhisperThreadCount(32), 8);
console.log('PASS computeWhisperThreadCount');

// 2. Disk estimate math (16 kHz mono 16-bit PCM = 32,000 bytes/sec)
const est60 = estimateCaptionDiskBytes(60);
assert.equal(est60.wavBytes, 60 * 32000);
assert.ok(est60.requiredTempBytes > est60.wavBytes);
assert.ok(est60.requiredOutputBytes > est60.outputBytes);
console.log('PASS estimateCaptionDiskBytes');

// 3. FFmpeg temp WAV args
const ffArgs = buildCaptionFfmpegArgs('/in/video.mp4', '/tmp/out.wav');
assert.ok(ffArgs.includes('-vn'));
assert.ok(ffArgs.includes('pcm_s16le'));
assert.deepEqual(ffArgs.slice(ffArgs.indexOf('-ac'), ffArgs.indexOf('-ac') + 2), ['-ac', '1']);
assert.deepEqual(ffArgs.slice(ffArgs.indexOf('-ar'), ffArgs.indexOf('-ar') + 2), ['-ar', '16000']);
assert.equal(ffArgs[ffArgs.length - 1], '/tmp/out.wav');
console.log('PASS buildCaptionFfmpegArgs');

// 4. whisper-cli args (-osrt, -otxt, -ojf, -l auto|en, -t, -pp)
const autoArgs = buildWhisperArgs({
  modelPath: '/models/ggml-large-v3-turbo-q5_0.bin',
  wavPath: '/tmp/audio.wav',
  outputPrefix: '/out/clip',
  language: 'auto',
  threads: 4,
});
assert.deepEqual(autoArgs, [
  '-m',
  '/models/ggml-large-v3-turbo-q5_0.bin',
  '-f',
  '/tmp/audio.wav',
  '-l',
  'auto',
  '-t',
  '4',
  '-osrt',
  '-otxt',
  '-ojf',
  '-of',
  '/out/clip',
  '-pp',
]);
const enArgs = buildWhisperArgs({
  modelPath: '/m.bin',
  wavPath: '/a.wav',
  outputPrefix: '/o/c',
  language: 'en',
  threads: 2,
});
assert.deepEqual(enArgs.slice(enArgs.indexOf('-l'), enArgs.indexOf('-l') + 2), ['-l', 'en']);
console.log('PASS buildWhisperArgs');

// 5. Progress parser
assert.equal(parseWhisperProgressPercent('loading model...'), null);
assert.equal(parseWhisperProgressPercent('whisper_print_progress_callback: progress =  42%'), 42);
assert.equal(
  parseWhisperProgressPercent('progress = 10%\nprogress = 75%\n'),
  75,
);
assert.equal(parseWhisperProgressPercent('progress = 120%'), 100);
console.log('PASS parseWhisperProgressPercent');

async function runIntegrationTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-caption-test-'));
  const outDir = path.join(tmpRoot, 'out');
  const tempDir = path.join(tmpRoot, 'temp');
  const cancelOutDir = path.join(tmpRoot, 'out-cancel');
  const cancelTempDir = path.join(tmpRoot, 'temp-cancel');
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(tempDir, { recursive: true });
  fs.mkdirSync(cancelOutDir, { recursive: true });
  fs.mkdirSync(cancelTempDir, { recursive: true });

  const prevCliEnv = process.env.CLIPPER_WHISPER_PATH;
  const prevModelEnv = process.env.CLIPPER_WHISPER_MODEL_PATH;

  try {
    // 6. Non-overwrite triple resolution (collision on .json alone must bump all three)
    fs.writeFileSync(path.join(outDir, 'demo.json'), '{}');
    const t1 = resolveUniqueCaptionOutputTriple(outDir, 'demo');
    assert.equal(path.basename(t1.srtPath), 'demo_1.srt');
    assert.equal(path.basename(t1.txtPath), 'demo_1.txt');
    assert.equal(path.basename(t1.jsonPath), 'demo_1.json');
    fs.rmSync(path.join(outDir, 'demo.json'));
    console.log('PASS resolveUniqueCaptionOutputTriple');

    // 7. Missing bundled engine returns clean error (no network calls),
    // even when resources/bin contains downloaded whisper binaries/models.
    const fakeCwd = path.join(tmpRoot, 'fake-cwd');
    const exeSuffix = process.platform === 'win32' ? '.exe' : '';
    fs.mkdirSync(path.join(fakeCwd, 'resources', 'bin', 'whisper'), { recursive: true });
    fs.mkdirSync(path.join(fakeCwd, 'resources', 'bin', 'models'), { recursive: true });
    fs.writeFileSync(path.join(fakeCwd, 'resources', 'bin', 'whisper', `whisper-cli${exeSuffix}`), 'stub');
    fs.writeFileSync(path.join(fakeCwd, 'resources', 'bin', 'models', 'ggml-large-v3-turbo-q5_0.bin'), 'stub');

    const prevCwd = process.cwd();
    const missingBin = path.join(tmpRoot, 'missing-whisper-cli');
    process.env.CLIPPER_WHISPER_PATH = missingBin;
    process.env.CLIPPER_WHISPER_MODEL_PATH = path.join(tmpRoot, 'missing-model.bin');
    let missingRes;
    try {
      process.chdir(fakeCwd);
      missingRes = await extractCaptionsBatch(
        {
          jobId: 'cap-missing',
          inputPaths: [path.join(tmpRoot, 'nope.mp4')],
          outputDir: outDir,
          language: 'auto',
        },
        tempDir,
        () => {},
      );
    } finally {
      process.chdir(prevCwd);
    }
    console.log('INFO missingRes.items[0].error =', JSON.stringify(missingRes.items[0].error));
    assert.equal(missingRes.items[0].status, 'failed');
    assert.ok(
      missingRes.items[0].error?.toLowerCase().includes('missing'),
      `Expected missing error, got: ${String(missingRes.items[0].error)}`,
    );
    console.log('PASS missing bundled whisper error');

    // Synthesize real media fixtures with FFmpeg
    const { ffmpegPath, ffprobePath } = resolveFfmpegBinaries();
    const sampleVideo = path.join(tmpRoot, 'talk.mp4');
    const silentVideo = path.join(tmpRoot, 'silent.mp4');

    execFileSync(
      ffmpegPath,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=160x120:rate=15:duration=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=2',
        '-shortest',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-ac',
        '2',
        sampleVideo,
      ],
      { stdio: 'pipe' },
    );

    execFileSync(
      ffmpegPath,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=160x120:rate=15:duration=1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-an',
        silentVideo,
      ],
      { stdio: 'pipe' },
    );

    // Verify FFmpeg WAV properties directly with ffprobe using the exact same arg builder
    const checkWav = path.join(tmpRoot, 'check.wav');
    execFileSync(ffmpegPath, buildCaptionFfmpegArgs(sampleVideo, checkWav), { stdio: 'pipe' });
    const wavProbe = JSON.parse(
      execFileSync(
        ffprobePath,
        [
          '-v',
          'error',
          '-select_streams',
          'a:0',
          '-show_entries',
          'stream=codec_name,sample_rate,channels',
          '-of',
          'json',
          checkWav,
        ],
        { encoding: 'utf8' },
      ),
    );
    assert.equal(wavProbe.streams[0].codec_name, 'pcm_s16le');
    assert.equal(wavProbe.streams[0].sample_rate, '16000');
    assert.equal(wavProbe.streams[0].channels, 1);
    console.log('PASS FFmpeg 16kHz mono WAV extraction probe');

    // Build cross-platform mock whisper-cli script run via Node (works on Windows, macOS, Linux)
    const mockCli = path.join(tmpRoot, 'mock-whisper-cli.cjs');
    const mockModel = path.join(tmpRoot, 'ggml-large-v3-turbo-q5_0.bin');
    const argsLog = path.join(tmpRoot, 'whisper-args.log');
    fs.writeFileSync(mockModel, 'stub-model');

    fs.writeFileSync(
      mockCli,
      `const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(argsLog)}, JSON.stringify(args) + '\\n');
const get = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
};
const prefix = get('-of');
const wav = get('-f');
const mode = process.env.MOCK_WHISPER_MODE || 'normal';
if (!wav || !fs.existsSync(wav)) {
  console.error('Missing wav input');
  process.exit(2);
}
if (mode === 'slow') {
  console.error('whisper_print_progress_callback: progress =  30%');
  setTimeout(() => {
    fs.writeFileSync(prefix + '.srt', 'partial');
    console.error('whisper_print_progress_callback: progress =  80%');
  }, 5000);
  setTimeout(() => process.exit(0), 10000);
} else {
  console.error('whisper_print_progress_callback: progress =  50%');
  fs.writeFileSync(prefix + '.srt', '1\\n00:00:00,000 --> 00:00:02,000\\nHello world\\n');
  fs.writeFileSync(prefix + '.txt', 'Hello world\\n');
  fs.writeFileSync(prefix + '.json', JSON.stringify({ transcription: [{ text: 'Hello world' }] }));
  console.error('whisper_print_progress_callback: progress = 100%');
}
`,
    );

    const runWithMockNodeCli = {
      resolveWhisperCommand: (cliPath: string, args: string[]) => ({
        command: process.execPath,
        args: [cliPath, ...args],
      }),
    };

    process.env.CLIPPER_WHISPER_PATH = mockCli;
    process.env.CLIPPER_WHISPER_MODEL_PATH = mockModel;

    // 8. End-to-end Auto run (verifies real 16kHz mono WAV was passed and deleted afterward)
    const seenProgress: number[] = [];
    let wavSeenDuringRun: string | null = null;
    const origRunRes = await extractCaptionsBatch(
      {
        jobId: 'cap-auto',
        inputPaths: [sampleVideo],
        outputDir: outDir,
        language: 'auto',
      },
      tempDir,
      (ev) => {
        seenProgress.push(ev.progress);
      },
      runWithMockNodeCli,
    );

    assert.equal(origRunRes.cancelled, false);
    assert.equal(origRunRes.items[0].status, 'done');
    const item0 = origRunRes.items[0];
    assert.ok(item0.srtPath && fs.existsSync(item0.srtPath));
    assert.ok(item0.txtPath && fs.existsSync(item0.txtPath));
    assert.ok(item0.jsonPath && fs.existsSync(item0.jsonPath));
    assert.equal(path.basename(item0.srtPath!), 'talk.srt');
    assert.equal(path.basename(item0.txtPath!), 'talk.txt');
    assert.equal(path.basename(item0.jsonPath!), 'talk.json');
    assert.equal(fs.readdirSync(tempDir).length, 0, 'temp WAV must be deleted after completion');
    assert.ok(seenProgress.includes(100));

    // Confirm recorded whisper-cli args
    const loggedRuns = fs
      .readFileSync(argsLog, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string[]);
    assert.equal(loggedRuns.length, 1);
    assert.equal(loggedRuns[0][loggedRuns[0].indexOf('-l') + 1], 'auto');
    assert.ok(loggedRuns[0].includes('-osrt'));
    assert.ok(loggedRuns[0].includes('-otxt'));
    assert.ok(loggedRuns[0].includes('-ojf'));
    assert.ok(loggedRuns[0].includes('-pp'));
    wavSeenDuringRun = loggedRuns[0][loggedRuns[0].indexOf('-f') + 1];
    assert.ok(wavSeenDuringRun.endsWith('.wav'));
    console.log('PASS extractCaptionsBatch (auto + SRT/TXT/JSON + 16kHz mono WAV + cleanup)');

    // 9. Second run with English language does not overwrite talk.*
    const enRes = await extractCaptionsBatch(
      {
        jobId: 'cap-en',
        inputPaths: [sampleVideo],
        outputDir: outDir,
        language: 'en',
      },
      tempDir,
      () => {},
      runWithMockNodeCli,
    );
    assert.equal(enRes.items[0].status, 'done');
    assert.equal(path.basename(enRes.items[0].srtPath!), 'talk_1.srt');
    assert.equal(path.basename(enRes.items[0].txtPath!), 'talk_1.txt');
    assert.equal(path.basename(enRes.items[0].jsonPath!), 'talk_1.json');
    const loggedRuns2 = fs
      .readFileSync(argsLog, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string[]);
    assert.equal(loggedRuns2[1][loggedRuns2[1].indexOf('-l') + 1], 'en');
    console.log('PASS extractCaptionsBatch (en + non-overwrite triple)');

    // 10. Silent video is skipped with explicit reason
    const silentRes = await extractCaptionsBatch(
      {
        jobId: 'cap-silent',
        inputPaths: [silentVideo],
        outputDir: outDir,
        language: 'auto',
      },
      tempDir,
      () => {},
      runWithMockNodeCli,
    );
    assert.equal(silentRes.items[0].status, 'skipped');
    assert.ok(silentRes.items[0].reason?.toLowerCase().includes('no audio'));
    console.log('PASS extractCaptionsBatch (skip silent video)');

    // 11. Cancel mid-run deletes temp WAV and partial outputs
    process.env.MOCK_WHISPER_MODE = 'slow';
    const cancelPromise = extractCaptionsBatch(
      {
        jobId: 'cap-cancel',
        inputPaths: [sampleVideo],
        outputDir: cancelOutDir,
        language: 'auto',
      },
      cancelTempDir,
      (ev) => {
        if (ev.status === 'running' && ev.progress >= 15) {
          setTimeout(() => cancelCaptionExtraction('cap-cancel'), 40);
        }
      },
      runWithMockNodeCli,
    );
    const cancelRes = await cancelPromise;
    assert.equal(cancelRes.cancelled, true);
    assert.equal(cancelRes.items[0].status, 'cancelled');
    assert.equal(fs.readdirSync(cancelTempDir).length, 0, 'temp WAV must be removed on cancel');
    assert.equal(fs.readdirSync(cancelOutDir).length, 0, 'no partial caption files may remain on cancel');
    console.log('PASS extractCaptionsBatch (cancel cleanup)');
  } finally {
    delete process.env.MOCK_WHISPER_MODE;
    if (prevCliEnv === undefined) delete process.env.CLIPPER_WHISPER_PATH;
    else process.env.CLIPPER_WHISPER_PATH = prevCliEnv;
    if (prevModelEnv === undefined) delete process.env.CLIPPER_WHISPER_MODEL_PATH;
    else process.env.CLIPPER_WHISPER_MODEL_PATH = prevModelEnv;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runIntegrationTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
