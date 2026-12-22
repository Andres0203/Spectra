import assert from 'node:assert/strict';
import test from 'node:test';
import { Weighting, analogWeighting } from '../src/dsp/spectra-spl.mjs';
import { LiveAnalysis } from '../src/live/analysis.js';
import { calibrationFor, inputProfile, offsetConvention, sourceIdentity } from '../src/live/profiles.js';
import { meterReading } from '../src/providers.js';
import { metrics } from '../src/registry.js';
import { displayShift } from '../src/spectral-display.js';
import { levelTicks } from '../src/charts.js';

const dB = value => 20 * Math.log10(value);
// IEC 61672-1 nominal A and C responses (Table 3), 1/3-octave centres.
const nominal = [[20, -50.5, -6.2], [31.5, -39.4, -3], [63, -26.2, -.8], [125, -16.1, -.2], [250, -8.6, 0],
  [500, -3.2, 0], [1000, 0, 0], [2000, 1.2, -.2], [4000, 1, -.8], [8000, -1.1, -3], [10000, -2.5, -4.4],
  [12500, -4.3, -6.2], [16000, -6.6, -8.5]];

function run(signal, seconds, fs = 48000, analysis = new LiveAnalysis({ fs })) {
  const block = 1024;
  analysis.cursor ??= 0;
  for (let n = 0; n < seconds * fs; n += block) {
    const pcm = Float32Array.from({ length: block }, (_, i) => signal(analysis.cursor + i, fs));
    analysis.push(pcm, analysis.cursor);
    analysis.cursor += block;
  }
  return analysis;
}

test('A and C weightings follow IEC 61672-1 nominal values up to 16 kHz', () => {
  for (const fs of [44100, 48000, 96000]) {
    for (const [hz, a, c] of nominal) {
      for (const [type, expected] of [['A', a], ['C', c]]) {
        const measured = dB(new Weighting(fs, type).magnitude(hz));
        // Table values are rounded to 0.1 dB.
        assert.ok(Math.abs(measured - expected) < .2, `${type} ${hz} Hz at ${fs}: ${measured.toFixed(2)} vs ${expected}`);
      }
    }
  }
});

test('digital weighting matches its analog prototype and the sample filter', () => {
  for (const fs of [44100, 48000]) {
    for (const type of ['A', 'C']) {
      const filter = new Weighting(fs, type);
      const norm = analogWeighting(type, 1000);
      for (let hz = 10; hz <= 16000; hz *= 1.05) {
        assert.ok(Math.abs(dB(filter.magnitude(hz)) - dB(analogWeighting(type, hz) / norm)) < .3, `${type} ${hz}`);
      }
      // Time-domain response equals the closed-form magnitude.
      for (const hz of [31.5, 1000, 12500]) {
        const w = new Weighting(fs, type);
        let energy = 0, count = 0;
        for (let i = 0; i < fs * 2; i++) {
          const y = w.sample(Math.sin(2 * Math.PI * hz * i / fs));
          if (i >= fs) { energy += y * y; count++; }
        }
        assert.ok(Math.abs(10 * Math.log10(2 * energy / count) - dB(w.magnitude(hz))) < .02);
      }
    }
  }
  assert.equal(new Weighting(48000, 'Z').magnitude(5), 1);
});

test('1 kHz calibration tone reads the same in every weighting and time response', () => {
  const analysis = run((i, fs) => .1 * Math.SQRT2 * Math.sin(2 * Math.PI * 1000 * i / fs), 10);
  const { meters } = analysis.engine.read();
  for (const weighting of ['A', 'C', 'Z']) {
    for (const key of ['fast', 'slow', 'leq']) assert.ok(Math.abs(meters[weighting][key] + 20) < .05, weighting + key);
    // A and C peaks include the onset transient of their high-pass sections.
    assert.ok(Math.abs(meters[weighting].peak - dB(.1 * Math.SQRT2)) < (weighting === 'Z' ? .01 : .4));
  }
});

test('Fast and Slow are exponential time weightings of 125 ms and 1 s', () => {
  const fs = 48000;
  const analysis = run((i, rate) => .1 * Math.SQRT2 * Math.sin(2 * Math.PI * 1000 * i / rate), 6, fs);
  const before = analysis.engine.read().meters.A;
  run(() => 0, 1024 * 24 / fs, fs, analysis); // exactly 0.512 s of silence
  const after = analysis.engine.read().meters.A;
  const seconds = 1024 * 24 / fs;
  const rate = 10 * Math.log10(Math.E);
  assert.ok(Math.abs((before.fast - after.fast) / seconds - rate / .125) < .05, 'Fast decay 34.7 dB/s');
  assert.ok(Math.abs((before.slow - after.slow) / seconds - rate) < .05, 'Slow decay 4.34 dB/s');
  // Onset: after one time constant the exponential reaches 1 − e⁻¹ of the steady power.
  const onset = run((i, rate) => .1 * Math.SQRT2 * Math.sin(2 * Math.PI * 1000 * i / rate), 6000 / fs);
  const fast = onset.engine.read().meters.Z.fast;
  assert.ok(Math.abs(fast - (-20 + 10 * Math.log10(1 - Math.exp(-6000 / fs / .125)))) < .1);
});

test('every meter metric reads raw dBFS and applies a manual offset exactly once', () => {
  const fs = 48000;
  const analysis = run((i, rate) => .05 * Math.sin(2 * Math.PI * 250 * i / rate), 2, fs);
  const source = sourceIdentity({ contextHz: fs, track: { label: 'Micrófono interno', settings: { value: {} } } }, '');
  const profile = inputProfile(source, { name: 'Micrófono interno', offset: 135 });
  const meters = analysis.engine.read().meters;
  assert.equal(meters.A.unit, 'dBFS', 'the worker never receives the offset');
  const raw = { status: 'real', meters, calibration: { status: 'unavailable' } };
  const calibrated = { ...raw, calibration: calibrationFor(profile, source) };
  for (const metric of ['LCF', 'LCS', 'LZF', 'LZS', 'LAFmax', 'LZpeak']) assert.ok(metrics[metric]);
  for (const metric of Object.keys(metrics)) {
    const plain = meterReading(raw, metric, '1');
    const spl = meterReading(calibrated, metric, '1');
    assert.equal(plain.unit, 'dBFS', metric);
    assert.ok(Math.abs(spl.value - plain.value - 135) < 1e-9, metric);
    const reading = meters[metrics[metric].weighting];
    const expected = metrics[metric].integration ? reading.rolling[0].level : reading[metrics[metric].reading];
    assert.equal(plain.value, expected, metric);
  }
  assert.match(offsetConvention(135), /0 dBFS RMS ≙ 135\.0 dB SPL/);
  assert.match(offsetConvention(-135), /signo opuesto/);
});

test('spectral DC removal leaves meters raw; Z keeps DC, A and C reject it', () => {
  const fs = 48000;
  const tone = (i, rate) => .1 * Math.sin(2 * Math.PI * 1000 * i / rate);
  const clean = run(tone, 3, fs).engine.read().meters;
  const biased = run((i, rate) => tone(i, rate) + .01, 3, fs).engine.read().meters;
  const added = 10 * Math.log10(1 + .01 ** 2 / (.1 ** 2 / 2));
  assert.ok(Math.abs(biased.Z.slow - clean.Z.slow - added) < .01, 'Z is DC-coupled');
  for (const weighting of ['A', 'C']) assert.ok(Math.abs(biased[weighting].slow - clean[weighting].slow) < .01, weighting);
});

test('band powers integrate to the unweighted level of band-limited noise', () => {
  let seed = 9;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32 - .5;
  // Two-pole band-pass around 1 kHz keeps the noise inside 20 Hz–20 kHz.
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const w = 2 * Math.PI * 1000 / 48000, r = .95;
  const analysis = run(() => {
    const x = random() * .2, y = x - x2 + 2 * r * Math.cos(w) * y1 - r * r * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y * .05;
  }, 6);
  const frame = analysis.engine.lastRawSpectrum;
  const bands = analysis.engine.latest.rta.reduce((sum, band) => sum + band.power, 0);
  let psd = 0;
  for (let k = 0; k < frame.psd.length; k++) psd += frame.psd[k] * frame.binHz;
  assert.ok(Math.abs(10 * Math.log10(bands / psd)) < .1, 'third-octave sum equals the full PSD');
});

test('visual sensitivity moves only the scale; labels keep real levels', () => {
  const analysis = { visualSensitivity: 20, scaleReference: 'bands:3', bandWidth: '3', mode: 'band-curve' };
  const shift = displayShift('rta', analysis, null);
  assert.equal(shift, -20);
  assert.deepEqual(levelTicks(-90 + shift, 0 + shift), [-105, -90, -75, -60, -45, -30]);
  assert.deepEqual(levelTicks(-90, 0), [-90, -75, -60, -45, -30, -15, 0]);
});

test('summary averages third-octave energy over at most 30 s and resets on invalidation', () => {
  const tone = (i, rate) => .1 * Math.SQRT2 * Math.sin(2 * Math.PI * 1000 * i / rate);
  const analysis = run(tone, 35);
  const { seconds, bands, curveApplied } = analysis.summary();
  assert.ok(seconds > 29.9 && seconds < 30.1, seconds);
  assert.equal(curveApplied, false);
  const strongest = bands.reduce((a, b) => b.dbfs > a.dbfs ? b : a);
  assert.ok(Math.abs(strongest.hz / 1000 - 1) < .03);
  assert.ok(Math.abs(strongest.dbfs + 20) < .1);
  analysis.invalidate();
  assert.throws(() => analysis.summary(), /espectro/);
});
