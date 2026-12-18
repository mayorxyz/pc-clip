import assert from 'node:assert/strict';
import { parseFfmpegVersionCapabilities } from './gpuDetector';

const cases: Array<{
  line: string;
  isNewFfmpeg: boolean;
  supportsFpsMode: boolean;
}> = [
  {
    line: 'ffmpeg version N-130238-gbd505dec27-20261218 Copyright (c) 2000-2026 the FFmpeg developers',
    isNewFfmpeg: true,
    supportsFpsMode: true,
  },
  {
    line: 'ffmpeg version N-118000-g1234567',
    isNewFfmpeg: true,
    supportsFpsMode: true,
  },
  {
    line: 'ffmpeg version 8.0 Copyright (c) 2000-2025 the FFmpeg developers',
    isNewFfmpeg: true,
    supportsFpsMode: true,
  },
  {
    line: 'ffmpeg version 7.0.2-static https://johnvansickle.com/ffmpeg/',
    isNewFfmpeg: true,
    supportsFpsMode: true,
  },
  {
    line: 'ffmpeg version n7.1-4-gabcdef Copyright (c) 2000-2024 the FFmpeg developers',
    isNewFfmpeg: true,
    supportsFpsMode: true,
  },
  {
    line: 'ffmpeg version 6.1.1 Copyright (c) 2000-2023 the FFmpeg developers',
    isNewFfmpeg: false,
    supportsFpsMode: true,
  },
  {
    line: 'ffmpeg version n6.1.1-12-gabcdef Copyright (c) 2000-2023 the FFmpeg developers',
    isNewFfmpeg: false,
    supportsFpsMode: true,
  },
  {
    line: 'ffmpeg version 6.0-static https://johnvansickle.com/ffmpeg/',
    isNewFfmpeg: false,
    supportsFpsMode: true,
  },
  {
    line: 'ffmpeg version 5.1.4 Copyright (c) 2000-2023 the FFmpeg developers',
    isNewFfmpeg: false,
    supportsFpsMode: true,
  },
  {
    line: 'ffmpeg version 5.0.3 Copyright (c) 2000-2023 the FFmpeg developers',
    isNewFfmpeg: false,
    supportsFpsMode: false,
  },
  {
    line: 'ffmpeg version 4.4.2-0ubuntu0.22.04.1 Copyright (c) 2000-2021 the FFmpeg developers',
    isNewFfmpeg: false,
    supportsFpsMode: false,
  },
];

for (const tc of cases) {
  const result = parseFfmpegVersionCapabilities(tc.line);
  assert.equal(result.isNewFfmpeg, tc.isNewFfmpeg, `isNewFfmpeg failed for: ${tc.line}`);
  assert.equal(result.supportsFpsMode, tc.supportsFpsMode, `supportsFpsMode failed for: ${tc.line}`);
}

console.log(`PASS parseFfmpegVersionCapabilities (${cases.length} version cases)`);
