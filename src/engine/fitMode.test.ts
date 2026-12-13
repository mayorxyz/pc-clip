import assert from 'node:assert/strict';
import { getRatioConfig, resolveTargetDimensions } from '../utils/configLoader';
import { buildVideoFilterGraph } from './filterGraph';
import { chooseFit, describeNoneCrop, formatFitLabel, resolveFitMode } from './fitMode';
import { resolveCutMode } from './types';

const cases: Array<{
  name: string;
  sw: number;
  sh: number;
  tw: number;
  th: number;
  expected: 'scale' | 'blur-pad' | 'crop-fill';
}> = [
  { name: '16:9 into 9:16', sw: 1920, sh: 1080, tw: 1080, th: 1920, expected: 'blur-pad' },
  { name: '16:9 into 1:1', sw: 1920, sh: 1080, tw: 1080, th: 1080, expected: 'blur-pad' },
  { name: 'same shape (16:9 into 16:9)', sw: 1920, sh: 1080, tw: 1920, th: 1080, expected: 'scale' },
  { name: '4:3 into 16:9', sw: 1440, sh: 1080, tw: 1920, th: 1080, expected: 'blur-pad' },
  { name: '16:9 into 1.85:1', sw: 1920, sh: 1080, tw: 2000, th: 1080, expected: 'crop-fill' },
  { name: '9:16 into 16:9', sw: 1080, sh: 1920, tw: 1920, th: 1080, expected: 'blur-pad' },
  { name: '16:9 into 2.35:1', sw: 1920, sh: 1080, tw: 2160, th: 920, expected: 'blur-pad' },
  { name: '0x0 target (Original) scales without None', sw: 1920, sh: 1080, tw: 0, th: 0, expected: 'scale' },
];

for (const tc of cases) {
  const res = chooseFit(tc.sw, tc.sh, tc.tw, tc.th);
  assert.equal(
    res.mode,
    tc.expected,
    `${tc.name}: expected ${tc.expected}, got ${res.mode} (diff=${res.aspectDiffRatio.toFixed(4)}, bars=${res.barCoverageRatio.toFixed(4)})`,
  );
  console.log(`PASS chooseFit ${tc.name} -> ${res.mode} (bars=${(res.barCoverageRatio * 100).toFixed(1)}%)`);
}

// Auto never selects 'none' by itself
for (const tc of cases) {
  const auto = resolveFitMode('auto', tc.sw, tc.sh, tc.tw, tc.th, tc.tw === 0 ? 'original' : 'custom');
  assert.notEqual(auto.mode, 'none', `Auto must never select none on ${tc.name}`);
}

// None fit mode: fills frame at target ratio and crops edges (or scales cleanly when within 3%)
const nonePortrait = resolveFitMode('none', 1920, 1080, 1080, 1920, '9:16');
assert.equal(nonePortrait.mode, 'none');
assert.equal(formatFitLabel('none', nonePortrait.mode), 'None (crop to fill)');
const cropPortrait = describeNoneCrop(1920, 1080, 1080, 1920);
assert.equal(cropPortrait.crops, true);
assert.equal(cropPortrait.axis, 'width');
assert.equal(cropPortrait.percent, 68);
assert.equal(cropPortrait.label, 'Crops 68% of the width');

// Legacy stretch setting migrates cleanly to None (crop to fill)
assert.equal(resolveFitMode('stretch', 1920, 1080, 1080, 1920, '9:16').mode, 'none');

// 5.8in preset max 1126x2436 and proportional no-upscale on smaller sources
const phoneCfg = getRatioConfig('5.8in');
assert.equal(phoneCfg.width, 1126);
assert.equal(phoneCfg.height, 2436);
const phoneFrom1080 = resolveTargetDimensions('5.8in', 'none', 1920, 1080, 'highest');
assert.equal(phoneFrom1080.width % 2, 0);
assert.equal(phoneFrom1080.height % 2, 0);
assert.ok(phoneFrom1080.height <= 1920 && phoneFrom1080.width <= 1126);

const noneSquare = resolveFitMode('none', 1920, 1080, 1080, 1080, '1:1');
assert.equal(noneSquare.mode, 'none');
const cropSquare = describeNoneCrop(1920, 1080, 1080, 1080);
assert.equal(cropSquare.axis, 'width');
assert.equal(cropSquare.percent, 44);

const noneFourThree = resolveFitMode('none', 1440, 1080, 1920, 1080, '16:9');
assert.equal(noneFourThree.mode, 'none');
const cropFourThree = describeNoneCrop(1440, 1080, 1920, 1080);
assert.equal(cropFourThree.axis, 'height');
assert.equal(cropFourThree.percent, 25);

const noneSameShape = resolveFitMode('none', 1920, 1080, 1920, 1080, '16:9');
assert.equal(noneSameShape.mode, 'scale', 'None within 3% only scales with no crop');
assert.equal(formatFitLabel('none', noneSameShape.mode), 'None (scales cleanly)');
assert.equal(describeNoneCrop(1920, 1080, 1920, 1080).crops, false);

// Cut mode: None with changed shape resolves Auto -> Exact; Fast only when frame unchanged
assert.equal(resolveCutMode('auto', '9:16', 'keep', 'none', 'highest').mode, 'exact');
assert.equal(resolveCutMode('auto', 'original', 'keep', 'none', 'highest').mode, 'fast');
assert.equal(resolveCutMode('auto', 'original', 'keep', 'auto', '720p').mode, 'exact');

// Filter graphs
assert.equal(
  buildVideoFilterGraph({
    sourceW: 1920,
    sourceH: 1080,
    targetW: 1920,
    targetH: 1080,
    fitMode: 'scale',
  }),
  null,
);
assert.match(
  buildVideoFilterGraph({
    sourceW: 1920,
    sourceH: 1080,
    targetW: 1080,
    targetH: 1920,
    fitMode: 'none',
    cropAlign: 'top-left',
  }) || '',
  /scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:0:0/,
);
assert.equal(
  buildVideoFilterGraph({
    sourceW: 1920,
    sourceH: 1080,
    targetW: 1280,
    targetH: 720,
    fitMode: 'none',
    cropAlign: 'center',
  }),
  'scale=1280:720:flags=lanczos,setsar=1',
);

console.log('PASS all None, Auto, Crop percentage, 5.8in, CutMode & FilterGraph assertions');

