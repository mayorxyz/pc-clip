import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveFfmpegBinaries } from '../electron/ffmpegResolver';
import {
  cancelPreviewProxy,
  checkDiskSpace,
  ensurePreviewProxy,
  generateDiskThumbnail,
  probeMedia,
  resolveUniqueDiskOutputPath,
  runCutJob,
} from '../electron/ffmpegRunner';
import { detectEncoders } from '../electron/gpuDetector';
import { getAppDataPaths } from '../electron/storageStore';
import { sanitizeWindowsFileName, toWinLongPath } from '../electron/winPaths';
import { resolveFitMode } from '../src/engine/fitMode';
import { RATIOS, resolveTargetDimensions } from '../src/utils/configLoader';

function runFfmpegSync(args: string[]): void {
  const { ffmpegPath } = resolveFfmpegBinaries();
  execFileSync(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    stdio: 'pipe',
  });
}

async function main() {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-verify-'));
  const appPaths = getAppDataPaths(path.join(workDir, 'appdata'));
  const srcDir = path.join(workDir, 'sources');
  const outDir = path.join(workDir, 'exports');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  console.log('--- Stage 0: Verify GPU/CPU detector (>=256x256 test encode) & Windows helpers ---');
  const encCaps = await detectEncoders(true);
  assert.ok(encCaps.available.includes('libx264'), 'libx264 must verify cleanly on 256x256 test encode');
  assert.equal(sanitizeWindowsFileName('Clip: 01 / 日本語?*', 'clip'), 'Clip_ 01 _ 日本語__');
  assert.equal(sanitizeWindowsFileName('CON', 'clip'), 'CON_clip');
  assert.ok(toWinLongPath('C:\\very\\long\\path'.repeat(20)).length >= 260);
  console.log(`PASS Stage 0: preferred=${encCaps.preferred}, ffmpeg=${encCaps.ffmpegVersion}`);

  // Synthesize real test sources on disk
  const landscapePath = path.join(srcDir, 'landscape_1080p.mp4');
  const rotatedBasePath = path.join(srcDir, 'phone_base.mp4');
  const rotatedPortraitPath = path.join(srcDir, 'phone_rotated_90.mp4');
  const silentWebmPath = path.join(srcDir, 'silent_720p.webm');
  const mkvAudioPath = path.join(srcDir, 'clip_hevc_style.mkv');
  const hdrClipPath = path.join(srcDir, 'hdr_bt2020.mp4');

  // 1920x1080 4s with 48kHz stereo audio
  runFfmpegSync([
    '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p',
    '-g', '30', '-c:a', 'aac', '-b:a', '96k',
    landscapePath,
  ]);

  // Rotated portrait phone simulation (1280x720 coded with Display Matrix rotation -> 720x1280 display)
  runFfmpegSync([
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=523:sample_rate=44100:duration=3',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '30', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    rotatedBasePath,
  ]);
  runFfmpegSync([
    '-display_rotation', '90',
    '-i', rotatedBasePath,
    '-c', 'copy',
    rotatedPortraitPath,
  ]);

  // Silent WebM 640x480 24fps (mixed spec & missing audio test)
  runFfmpegSync([
    '-f', 'lavfi', '-i', 'testsrc2=size=640x480:rate=24:duration=2.5',
    '-c:v', 'libvpx', '-b:v', '400k', '-an',
    silentWebmPath,
  ]);

  // MKV container (triggers Chromium proxy requirement)
  runFfmpegSync([
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=2.5',
    '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000:duration=2.5',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    mkvAudioPath,
  ]);

  // HDR tagged stream
  runFfmpegSync([
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc',
    hdrClipPath,
  ]);

  console.log('--- Stage 1: Probe (rotation, HDR, silent, MKV proxy + thumbnail) ---');
  const pLand = await probeMedia(landscapePath);
  assert.equal(pLand.readable, true);
  assert.equal(pLand.width, 1920);
  assert.equal(pLand.height, 1080);
  assert.equal(pLand.browserPlayable, true);

  const pPort = await probeMedia(rotatedPortraitPath);
  assert.equal(pPort.readable, true);
  assert.ok(pPort.rotation === 90 || pPort.rotation === 270, `Expected 90/270 rotation, got ${pPort.rotation}`);
  assert.equal(pPort.width, 720, 'Display width of rotated 1280x720 must be 720');
  assert.equal(pPort.height, 1280, 'Display height of rotated 1280x720 must be 1280');

  const pSilent = await probeMedia(silentWebmPath);
  assert.equal(pSilent.hasAudio, false);

  const pMkv = await probeMedia(mkvAudioPath);
  assert.equal(pMkv.browserPlayable, false, 'MKV should require preview proxy');

  const pHdr = await probeMedia(hdrClipPath);
  assert.equal(pHdr.isHdr, true, 'HDR smpte2084/bt2020 source must be detected');

  const thumb = await generateDiskThumbnail(landscapePath, appPaths.thumbnailsDir, pLand.duration, false);
  assert.ok(thumb && thumb.startsWith('data:image/jpeg;base64,'), 'Real thumbnail must be generated');

  const proxyUrl = await ensurePreviewProxy(mkvAudioPath, appPaths.proxyDir, pMkv.duration, false, () => {});
  assert.ok(proxyUrl && proxyUrl.startsWith('clipper-media://local?path='), 'MKV proxy must build cleanly');
  cancelPreviewProxy(mkvAudioPath);
  console.log('PASS Stage 1');

  console.log('--- Stage 2: Fast cut & auto-rename non-overwrite ---');
  const fastOut1 = await runCutJob(
    {
      id: 'job_fast_1',
      sourcePath: landscapePath,
      outputDir: outDir,
      outputName: 'Fast Clip 日本語',
      clashBehavior: 'rename',
      segments: [{ start: 1, end: 3.5 }],
      mode: 'fast',
      targetWidth: 1920,
      targetHeight: 1080,
      filterGraph: null,
      fitMode: 'scale',
      cropAlign: 'center',
      letterboxColor: '#000000',
      crf: 23,
      encoderPreset: 'ultrafast',
      fps: 'keep',
      audioMode: 'keep',
      audioBitrate: '128k',
      hardwareAcceleration: 'auto',
      sourceHasAudio: true,
      sourceIsHdr: false,
      sourceIsVfr: false,
    },
    appPaths,
    () => {},
  );
  assert.equal(fastOut1.fileName, 'Fast Clip 日本語.mp4');
  assert.equal(fastOut1.encoderUsed, 'stream-copy');
  assert.ok(fs.existsSync(fastOut1.outputPath));

  const fastOut2 = await runCutJob(
    {
      id: 'job_fast_2',
      sourcePath: landscapePath,
      outputDir: outDir,
      outputName: 'Fast Clip 日本語',
      clashBehavior: 'rename',
      segments: [{ start: 1, end: 3.5 }],
      mode: 'fast',
      targetWidth: 1920,
      targetHeight: 1080,
      filterGraph: null,
      fitMode: 'scale',
      cropAlign: 'center',
      letterboxColor: '#000000',
      crf: 23,
      encoderPreset: 'ultrafast',
      fps: 'keep',
      audioMode: 'keep',
      audioBitrate: '128k',
      hardwareAcceleration: 'auto',
      sourceHasAudio: true,
      sourceIsHdr: false,
      sourceIsVfr: false,
    },
    appPaths,
    () => {},
  );
  assert.equal(fastOut2.fileName, 'Fast Clip 日本語_1.mp4', 'Duplicate name must auto-number and never overwrite');
  assert.ok(fs.existsSync(fastOut1.outputPath) && fs.existsSync(fastOut2.outputPath));
  console.log('PASS Stage 2');

  console.log('--- Stage 3: Exact frame-accurate cut & HDR tone-map ---');
  const exactOut = await runCutJob(
    {
      id: 'job_exact_hdr',
      sourcePath: hdrClipPath,
      outputDir: outDir,
      outputName: 'hdr_tonemapped',
      clashBehavior: 'rename',
      segments: [{ start: 0.25, end: 1.5 }],
      mode: 'exact',
      targetWidth: 640,
      targetHeight: 360,
      filterGraph: null,
      fitMode: 'scale',
      cropAlign: 'center',
      letterboxColor: '#000000',
      crf: 24,
      encoderPreset: 'ultrafast',
      fps: 'keep',
      audioMode: 'mute',
      audioBitrate: '128k',
      hardwareAcceleration: 'auto',
      sourceHasAudio: false,
      sourceIsHdr: true,
      sourceIsVfr: false,
    },
    appPaths,
    () => {},
  );
  assert.ok(Math.abs(exactOut.durationSeconds - 1.25) < 0.2, `Expected ~1.25s, got ${exactOut.durationSeconds}`);
  const probedHdrOut = await probeMedia(exactOut.outputPath);
  assert.equal(probedHdrOut.isHdr, false, 'Tone-mapped output must be SDR');
  console.log('PASS Stage 3');

  console.log('--- Stage 4: Every Ratio x Every Fit Mode on Landscape AND Rotated Portrait ---');
  const fitModes: Array<'auto' | 'none' | 'blur-pad' | 'letterbox'> = ['auto', 'none', 'blur-pad', 'letterbox'];
  const testSources = [
    { label: 'landscape', path: landscapePath, probe: pLand, sw: pLand.width, sh: pLand.height },
    { label: 'portrait', path: rotatedPortraitPath, probe: pPort, sw: pPort.width, sh: pPort.height },
  ];

  // Use 480p ceiling during fast verification while asserting exact dimensions from resolveTargetDimensions('highest') for every pair
  let combosTested = 0;
  for (const src of testSources) {
    for (const ratio of RATIOS) {
      const highestDims = resolveTargetDimensions(ratio.id, 'auto', src.sw, src.sh, 'highest');
      assert.equal(highestDims.width % 2, 0, `${ratio.id} highest width must be even`);
      assert.equal(highestDims.height % 2, 0, `${ratio.id} highest height must be even`);
      assert.ok(
        Math.max(highestDims.width, highestDims.height) <= Math.max(src.sw, src.sh) * 1.02 ||
          highestDims.upscaled === false,
        `${ratio.id} highest should not upscale ${src.sw}x${src.sh}`,
      );

      // Run actual FFmpeg encodes at 480p preset (same aspect ratio, even dimensions) across every ratio x fit mode
      const testDims = resolveTargetDimensions(ratio.id, 'auto', src.sw, src.sh, ratio.id === 'original' ? 'highest' : '480p');
      const runW = ratio.id === 'original' ? src.sw : testDims.width;
      const runH = ratio.id === 'original' ? src.sh : testDims.height;

      for (const fit of fitModes) {
        const resolvedFit = resolveFitMode(fit, src.sw, src.sh, runW, runH, ratio.id);
        const res = await runCutJob(
          {
            id: `matrix_${src.label}_${ratio.id}_${fit}`.replace(/[^a-zA-Z0-9_]/g, '_'),
            sourcePath: src.path,
            outputDir: outDir,
            outputName: `${src.label}_${ratio.id.replace(/[:.]/g, '_')}_${fit}`,
            clashBehavior: 'rename',
            segments: [{ start: 0.5, end: 1.5 }],
            mode: 'exact',
            targetWidth: runW,
            targetHeight: runH,
            filterGraph: 'reencode',
            fitMode: resolvedFit.mode,
            cropAlign: 'top-left',
            letterboxColor: '#000000',
            crf: 30,
            encoderPreset: 'ultrafast',
            fps: 'keep',
            audioMode: 'keep',
            audioBitrate: '96k',
            hardwareAcceleration: 'cpu',
            sourceHasAudio: true,
            sourceIsHdr: false,
            sourceIsVfr: false,
          },
          appPaths,
          () => {},
        );
        assert.equal(res.width, runW, `${src.label} ${ratio.id} ${fit} width mismatch`);
        assert.equal(res.height, runH, `${src.label} ${ratio.id} ${fit} height mismatch`);
        assert.equal(res.width % 2, 0);
        assert.equal(res.height % 2, 0);
        combosTested += 1;
      }
    }
  }
  console.log(`PASS Stage 4: Verified all ${combosTested} Ratio x Fit combinations on Landscape & Rotated Portrait!`);

  console.log('--- Stage 5: Mixed-spec cross-video Join (with silent audio synthesis) & Disk preflight ---');
  const diskOk = checkDiskSpace(outDir, appPaths.tempDir, 1024 * 1024, true);
  assert.equal(diskOk.ok, true);
  const uniqueTarget = resolveUniqueDiskOutputPath(outDir, 'Join Export');
  assert.equal(uniqueTarget.fileName, 'Join Export.mp4');

  const joinRes = await runCutJob(
    {
      id: 'job_mixed_join',
      sourcePath: landscapePath,
      outputDir: outDir,
      outputName: 'Join Mixed Specs',
      clashBehavior: 'rename',
      segments: [],
      parts: [
        {
          sourcePath: landscapePath,
          start: 0.5,
          end: 2.0,
          width: pLand.width,
          height: pLand.height,
          hasAudio: true,
          fps: pLand.fps,
        },
        {
          sourcePath: silentWebmPath,
          start: 0.5,
          end: 2.0,
          width: pSilent.width,
          height: pSilent.height,
          hasAudio: false,
          fps: pSilent.fps,
        },
        {
          sourcePath: rotatedPortraitPath,
          start: 0.5,
          end: 2.0,
          width: pPort.width,
          height: pPort.height,
          rotation: pPort.rotation,
          hasAudio: true,
          fps: pPort.fps,
        },
      ],
      mode: 'exact',
      forcedExactReason: 'Mixed source specs',
      targetWidth: 720,
      targetHeight: 1280,
      filterGraph: 'mixed',
      fitMode: 'blur-pad',
      cropAlign: 'center',
      letterboxColor: '#000000',
      crf: 28,
      encoderPreset: 'ultrafast',
      fps: 30,
      audioMode: 'keep',
      audioBitrate: '128k',
      hardwareAcceleration: 'cpu',
      sourceHasAudio: true,
      sourceIsHdr: false,
      sourceIsVfr: false,
    },
    appPaths,
    () => {},
  );
  const joinProbe = await probeMedia(joinRes.outputPath);
  assert.equal(joinProbe.width, 720);
  assert.equal(joinProbe.height, 1280);
  assert.equal(joinProbe.hasAudio, true, 'Merged output with silent part must synthesize silent AAC track');
  assert.ok(Math.abs(joinProbe.duration - 4.5) < 0.35, `Expected ~4.5s merged duration, got ${joinProbe.duration}`);
  console.log(`PASS Stage 5: Joined 3 mixed-spec clips -> ${joinProbe.width}x${joinProbe.height}, ${joinProbe.duration.toFixed(2)}s`);

  fs.rmSync(workDir, { recursive: true, force: true });
  console.log('ALL REAL FFMPEG VERIFICATION STAGES PASSED!');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
