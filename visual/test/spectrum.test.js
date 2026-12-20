import test from 'node:test';
import assert from 'node:assert/strict';
import { displaySpectrum, octaveSmoothing, traceSpectrum } from '../src/spectrum.js';
import { normalizeConfig } from '../src/registry.js';

const frequencies = Array.from({ length: 129 }, (_, i) => 100 * 2 ** (i / 128));
const frame = (levels, timeMs = 0) => ({ frequencies, spectrum: levels, timeMs });

test('RTA defaults to 1/24 octave and recovers every supported setting per instance', () => {
  assert.equal(normalizeConfig('rta').analysis.smoothing, '1/24');
  for (const smoothing of octaveSmoothing) {
    const config = normalizeConfig('rta', { analysis: { smoothing, averaging: 1, interpolation: 'linear' } });
    assert.equal(config.analysis.smoothing, smoothing);
    assert.equal(config.analysis.interpolation, 'linear');
  }
});

test('frequency smoothing preserves flat power and never adds gain above the raw peak', () => {
  const flat = new Float64Array(129).fill(-32);
  const raw = [...flat];
  raw[64] = -10;
  const settings = { smoothing: '1/24', averaging: 1 };
  assert.ok(displaySpectrum(frame(flat), settings, {}).every(value => Math.abs(value + 32) < 1e-10));
  const display = displaySpectrum(frame(raw), settings, {});
  assert.ok(display[64] < -10 && display[64] > -32);
  assert.ok(display.every(value => value <= -10 && value >= -32 - 1e-10));
  assert.equal(raw[64], -10);
  assert.equal(displaySpectrum(frame(raw), { ...settings, smoothing: 'Off' }, {}), raw);
});

test('temporal averaging is in power and is independent of frequency smoothing', () => {
  const cache = {}, settings = { smoothing: 'Off', averaging: 4 };
  const initial = frame(new Float64Array(129).fill(-60));
  displaySpectrum(initial, settings, cache);
  const next = frame(new Float64Array(129).fill(-20), 1000 / 3);
  const result = displaySpectrum(next, settings, cache)[64];
  const expected = 10 * Math.log10(Math.exp(-1) * 1e-6 + (1 - Math.exp(-1)) * .01);
  assert.ok(Math.abs(result - expected) < 1e-9);
  assert.equal(next.spectrum[64], -20);
});

test('curve control points stay between each pair of original levels', () => {
  const path = [];
  const ctx = { beginPath() {}, moveTo() {}, bezierCurveTo: (...points) => path.push(points) };
  const levels = [0, -10, -11, -2, 3, -7];
  traceSpectrum(ctx, levels, i => i, y => y, true);
  assert.equal(path.length, levels.length - 1);
  path.forEach(([, a, , b, , end], i) => {
    const lo = Math.min(levels[i], levels[i + 1]), hi = Math.max(levels[i], levels[i + 1]);
    assert.ok(a >= lo && a <= hi && b >= lo && b <= hi);
    assert.equal(end, levels[i + 1]);
  });
});
