import assert from 'node:assert/strict';
import test from 'node:test';
import { LiveAnalysis } from '../src/live/analysis.js';
import { normalizeConfig } from '../src/registry.js';
import { displayShift, referenceKey, representation, spectralReferenceRow, spectralSeries } from '../src/spectral-display.js';

const settings = (type, analysis) => normalizeConfig(type, { analysis }).analysis;

test('saved workspaces migrate their original units and keep manual scale changes local to the instance', () => {
  const saved = settings('spectrogram', { mode: 'bands', bandWidth: '6', floor: -82, ceiling: -22, visualSensitivity: 7 });
  assert.equal(representation('spectrogram', saved), 'bands');
  assert.equal(saved.scaleReference, 'bands:6');
  const psd = settings('spectrogram', { ...saved, mode: 'horizontal', representation: 'psd' });
  assert.equal(displayShift('spectrogram', saved), -7);
  assert.equal(displayShift('spectrogram', psd), -28);
  assert.equal(psd.ceiling - psd.floor, saved.ceiling - saved.floor);
  assert.equal(displayShift('spectrogram', settings('spectrogram', { mode: 'horizontal' })), 0);
  assert.equal(representation('spectrogram', settings('spectrogram', { mode: 'feedback', representation: 'bands' })), null);
});

test('representations select their own histories and respect fractional resolution, averaging, and references', () => {
  const narrow = [Float32Array.of(-20, -21), Float32Array.of(-24, -25)];
  const psd = [Float32Array.of(-32, -33), Float32Array.of(-36, -37)];
  const thirds = [{ low: 20, high: 25, resolved: false }, { low: 25, high: 31, resolved: true }];
  const sixths = [{ low: 20, high: 22, resolved: false }, { low: 22, high: 25, resolved: false }];
  const thirdRows = [Float32Array.of(-12, -17)];
  const sixthRows = [null, Float32Array.of(-28, -35)];
  const frame = { status: 'real', epoch: 2, frequencies: [20, 30], spectrum: narrow.at(-1), history: psd,
    psd: psd.at(-1), narrowHistory: narrow, bandGrids: { 3: thirds, 6: sixths }, historyStepMs: 100,
    bandHistory: { '3:0': thirdRows, '6:0.5': sixthRows } };
  const cache = {};
  const opts = settings('spectrogram', { mode: 'difference' });
  const a = { ...opts, representation: 'psd' };
  const b = { ...opts, representation: 'narrowband' };
  const c = { ...opts, representation: 'bands', bandWidth: '3' };
  const d = { ...c, bandWidth: '6', averageSeconds: .5 };
  assert.deepEqual(spectralSeries(frame, 'spectrogram', a, cache).history, psd);
  assert.deepEqual(spectralSeries(frame, 'spectrogram', b, cache).history, narrow);
  assert.deepEqual(spectralSeries(frame, 'spectrogram', c, cache).history, thirdRows);
  const series = spectralSeries(frame, 'spectrogram', d, cache);
  assert.equal(series.bands, sixths);
  assert.ok(series.history[0].every(Number.isNaN));
  assert.equal(series.history[1], sixthRows[1]);
  assert.deepEqual(spectralSeries(frame, 'spectrogram', a, cache).history, psd);

  frame.spectralReferences = new Map([[referenceKey(c), thirdRows[0]]]);
  assert.equal(spectralReferenceRow(frame, c), thirdRows[0]);
  for (const incompatible of [d, a, b, { ...c, averageSeconds: .5 }]) {
    assert.equal(spectralReferenceRow(frame, incompatible), undefined);
  }
});

test('visual band subscriptions leave FFT feedback, capture diagnostics, and meter levels unchanged', () => {
  const fs = 48000;
  const raw = new LiveAnalysis({ fs, bandRequests: [] });
  const bands = new LiveAnalysis({ fs, bandRequests: [{ fraction: '48', seconds: .5 }] });
  for (let start = 0; start < fs * 2; start += 4096) {
    const pcm = Float32Array.from({ length: 4096 }, (_, i) => .15 * Math.sin(2 * Math.PI * 1200 * (start + i) / fs));
    const expected = raw.push(pcm, start).frame;
    const result = bands.push(pcm, start).frame;
    if (!expected) continue;
    assert.deepEqual(result.feedback, expected.feedback);
    assert.deepEqual(result.inputSpectrum, expected.inputSpectrum);
    assert.deepEqual(result.meters, expected.meters);
    assert.equal(result.bandTraces['48:0.5'].levels.length, bands.bandAnalysis.descriptors[48].length);
  }
  assert.ok(raw.engine.latest.candidates.length > 0);
});
