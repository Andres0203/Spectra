import assert from 'node:assert/strict';
import test from 'node:test';
import { holdFeedback, targetOverlay } from '../src/graph-data.js';
import { LiveAnalysis } from '../src/live/analysis.js';
import { TestSource } from '../src/capture/test-source.js';
import { spectralSeries } from '../src/spectral-display.js';
import { normalizeConfig } from '../src/registry.js';

test('a feedback warning is held after its tone stops and then expires', () => {
  const cache = {};
  const frame = (timeMs, feedback, epoch = 1) => ({ epoch, timeMs, feedback });
  const tone = { hz: 1000, severity: 'high', status: 'high', event: { id: 1 } };
  assert.equal(holdFeedback(cache, frame(0, [tone]), 8)[0].held, false);
  const later = holdFeedback(cache, frame(7900, []), 8);
  assert.equal(later.length, 1);
  assert.equal(later[0].held, true);
  assert.equal(holdFeedback(cache, frame(8100, []), 8).length, 0);
  holdFeedback(cache, frame(9000, [tone]), 8);
  // The same tone coming back replaces its held entry instead of stacking.
  const back = holdFeedback(cache, frame(9500, [{ hz: 1003, severity: 'warn', status: 'rising' }]), 8);
  assert.equal(back.length, 1);
  assert.deepEqual(back[0].event, { id: 1 });
  assert.equal(holdFeedback(cache, frame(9600, [], 2), 8).length, 0, 'a new capture epoch clears warnings');
});

test('the RTA target overlay follows the measured level in band and density views', () => {
  const analysis = new LiveAnalysis({ fs: 48000, bandRequests: [{ fraction: 3, seconds: 0 }] });
  const source = new TestSource({ kind: 'pink' }, 48000);
  let frame, cursor = 0;
  for (let n = 0; n < 48000 * 4; n += 1024, cursor += 1024) {
    const result = analysis.push(Float32Array.from({ length: 1024 }, () => source.sample()), cursor);
    if (result.frame) frame = result.frame;
  }
  const grids = analysis.bandAnalysis.descriptors;
  const live = { ...frame, status: 'real', epoch: 1, psd: frame.row, bandGrids: grids,
    frequencies: analysis.engine.spectrogram.frequencies };
  for (const mode of ['band-curve', 'psd']) {
    const config = { mode, bandWidth: '3', averageSeconds: 0, smoothing: '1/3', targetPreset: 'Flat', targetCurve: '' };
    const series = spectralSeries(live, 'rta', config, {});
    const overlay = targetOverlay(live, config, series, {});
    const difference = Array.from(series.levels, (value, i) => value - overlay[i])
      .filter((value, i) => Number.isFinite(value) && series.frequencies[i] > 100 && series.frequencies[i] < 8000);
    const mean = difference.reduce((a, b) => a + b, 0) / difference.length;
    // Flat means pink: level in bands, falling 3 dB/octave as density.
    assert.ok(Math.abs(mean) < 1.5, mode + ' ' + mean);
    const low = series.frequencies.findIndex(hz => hz > 200), high = series.frequencies.findIndex(hz => hz > 3200);
    const slope = (overlay[high] - overlay[low]) / Math.log2(series.frequencies[high] / series.frequencies[low]);
    assert.ok(Math.abs(slope - (mode === 'psd' ? -3.01 : 0)) < .15, mode + ' slope ' + slope);
  }
  assert.equal(targetOverlay(live, { targetPreset: 'Off', targetCurve: '' }, { frequencies: [] }, {}), null);
});

test('new module options load with safe defaults from old layouts', () => {
  assert.equal(normalizeConfig('meter', { analysis: {} }).analysis.textSize, 'normal');
  const rta = normalizeConfig('rta', { analysis: { targetPreset: 'nope', feedbackHold: '99' } }).analysis;
  assert.equal(rta.targetPreset, 'Off');
  assert.equal(rta.feedbackHold, '8');
});
