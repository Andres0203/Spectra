import assert from 'node:assert/strict';
import test from 'node:test';
import { TestSource } from '../src/capture/test-source.js';
import { integratedPower, Spectrum } from '../src/dsp/spectra-fft.mjs';
import { measureReference } from '../src/dsp/spectra-calibration.mjs';
import { LiveAnalysis } from '../src/live/analysis.js';
import { BandAnalysis } from '../src/live/bands.js';
import { inputProfile, readInputs } from '../src/live/profiles.js';
import { diagnosticRange } from '../src/variants.js';

const fs = 48000;
const referencePower = .1 ** 2 / 2;
const db = power => 10 * Math.log10(power);
const tone = (hz, size = fs, bias = 0) =>
  Float32Array.from({ length: size }, (_, i) => bias + .1 * Math.sin(2 * Math.PI * hz * i / fs));

test('short FFT uses centered longer DC history and contiguous 50% hop without delaying the meters', () => {
  const analysis = new LiveAnalysis({ fs, fftSize: 2048 });
  const pcm = tone(30, 8192, .18);
  assert.equal(analysis.push(pcm.subarray(0, 8191), 9216).frame, undefined);
  const { frame } = analysis.push(pcm.subarray(8191), 9216 + 8191);
  const start = (8192 - 2048) / 2;
  assert.deepEqual(analysis.engine.frame, pcm.subarray(start, start + 2048));
  assert.equal(analysis.engine.latest.endSample, 9216 + start + 2048);
  assert.equal(frame.meters.Z.seconds, 8192 / fs);
  assert.ok(Math.abs(frame.inputSpectrum.dc - .18) < .003);
  const next = analysis.push(tone(30, 1024), 9216 + 8192).frame;
  assert.equal(next.inputSpectrum.hop, 1024);
  assert.ok(next.inputSpectrum.warnings.includes('insufficient-resolution-below-20-hz'));
});

test('window balance checks FFT normalization while the independent low-frequency estimate distinguishes leakage', () => {
  for (const frequency of [8, 12, 15, 20, 30, 40, 46.875, 50, 60, 80, 100]) {
    const analysis = new LiveAnalysis({ fs, fftSize: 8192, bandRequests: [] });
    const pcm = tone(frequency, 65536, .01);
    analysis.push(pcm, 0);
    const result = analysis.audit();
    assert.ok(Math.abs(db(result.fftPower / result.windowedPower)) < 1e-8);
    assert.ok(Math.abs(db(result.bandPower / result.fftBandPower)) < 1e-7);
    assert.ok(Math.abs(result.independent.mean - .01) < .003);
    if (frequency < 20) {
      assert.ok(result.independent.infrasonicPower > referencePower * .98);
      assert.ok(db(result.independent.bassPower / result.fftBandPower) < -30);
    }
    if (frequency > 20 && frequency < 80) {
      assert.ok(Math.abs(db(result.independent.bassPower / referencePower)) < .3);
      assert.ok(Math.abs(analysis.engine.lastRawSpectrum.dominantHz - frequency) < .5);
    }
    if (frequency === 12) {
      // Simulate a normalization fault confined to the FFT output.
      analysis.engine.lastRawSpectrum.psd = analysis.engine.lastRawSpectrum.psd.map(value => value * 2);
      const damaged = analysis.audit();
      assert.ok(Math.abs(db(damaged.fftPower / damaged.windowedPower) - 3.0103) < .001);
    }
  }
});

test('band power conserves the integrated PSD, flags unresolved widths and averages every DSP hop', () => {
  const n = 8192, dt = 2048 / fs;
  const fft = new Spectrum(n, fs);
  const low = fft.analyze(tone(1000, n).map(value => value * .1));
  const high = fft.analyze(tone(1000, n));
  const bands = new BandAnalysis(n, fs);
  bands.subscribe([3, 6, 12, 24, 48].flatMap(fraction => [0, .25].map(seconds => ({ fraction, seconds }))));
  for (const input of [low, high, high, low]) bands.push(input, dt);
  const read = bands.read();
  for (const fraction of [3, 6, 12, 24, 48]) {
    const current = read[fraction + ':0'].levels;
    const averaged = read[fraction + ':0.25'].levels;
    const summed = current.reduce((sum, dB) => sum + 10 ** (dB / 10), 0);
    assert.ok(Math.abs(db(summed / integratedPower(low, 20, 20000))) < 1e-5);
    const strong = current.indexOf(Math.max(...current));
    const a = Math.exp(-dt / .25);
    const impulseRatio = (1 - a ** 2) * a;
    assert.ok(Math.abs(averaged[strong] - current[strong] - db(1 + 99 * impulseRatio)) < 1e-5);
    assert.equal(bands.descriptors[fraction][0].resolved, false);
    assert.ok(bands.descriptors[fraction].some(band => band.resolved));
  }
});

test('digital silence, white and pink fixtures preserve the distinct PSD and band conventions', () => {
  const n = 8192;
  for (const kind of ['silence', 'white', 'pink']) {
    const source = new TestSource({ kind }, fs);
    const fft = new Spectrum(n, fs, { removeDC: true });
    const bands = new BandAnalysis(n, fs);
    const levels = [];
    bands.subscribe([{ fraction: 3, seconds: 0 }]);
    for (let segment = 0; segment < 40; segment++) {
      const input = Float32Array.from({ length: n }, () => source.sample());
      bands.push(fft.analyze(input), n / fs);
      const { levels: values } = bands.read()['3:0'];
      levels.push(values);
    }
    const i = hz => bands.descriptors[3].findIndex(band => band.low <= hz && hz < band.high);
    const mean = index => levels.reduce((sum, row) => sum + 10 ** (row[index] / 10), 0) / levels.length;
    if (kind === 'silence') assert.equal(Math.max(...levels.at(-1)), -Infinity);
    if (kind === 'white') assert.ok(Math.abs(db(mean(i(8000)) / mean(i(1000))) - 9) < 1.5);
    if (kind === 'pink') assert.ok(Math.abs(db(mean(i(8000)) / mean(i(125)))) < 2);
  }
});

test('new references use compatible weighting, assess the 1 kHz tone and preserve legacy offsets', () => {
  const pcm = tone(60);
  const a = measureReference(94, pcm, { sampleRate: fs, weighting: 'A', mode: 'room' });
  const c = measureReference(94, pcm, { sampleRate: fs, weighting: 'C', mode: 'room' });
  const z = measureReference(94, pcm, { sampleRate: fs, weighting: 'Z', mode: 'room' });
  assert.ok(a.offset - z.offset > 20);
  assert.ok(Math.abs(c.offset - z.offset) < 1);
  assert.ok(Math.abs(z.offset - (94 - db(referencePower))) < .01);
  assert.deepEqual(pcm, tone(60));
  for (const weighting of ['A', 'C', 'Z']) {
    const options = { sampleRate: fs, weighting, mode: 'calibrator' };
    const valid = measureReference(94, tone(1000.37), options);
    assert.ok(Math.abs(valid.toneHz - 1000.37) < .11);
    assert.ok(valid.toneShare > .99);
    assert.ok(Math.abs(valid.offset - (94 - db(referencePower))) < .06);
    assert.throws(() => measureReference(94, tone(60), options), /tono/);
    const harmonic = tone(2000);
    assert.throws(() => measureReference(94, tone(1000).map((value, i) => value + harmonic[i]), options), /tono/);
  }
  const identity = { sourceId: 'input', gainId: 'gain', sampleRate: fs, installationId: 'ipad' };
  const legacy = { ...inputProfile(identity, { name: 'iPad', offset: 126 }), id: 'legacy' };
  const measured = { ...inputProfile(identity, { name: 'Otro', offset: z.offset, measurement: z }), id: 'measured' };
  const storage = { getItem: () => JSON.stringify({ profiles: [legacy, measured] }) };
  const { profiles } = readInputs(storage);
  assert.equal(profiles[0].offset, 126);
  assert.equal(profiles[0].measurement, undefined);
  assert.equal(profiles[1].measurement.weighting, 'Z');
});

test('automatic diagnostic ranges contain the values and manual ranges report both limits', () => {
  assert.deepEqual(diagnosticRange('drift', [-38, 29]).range, [-38, 38]);
  assert.equal(diagnosticRange('stability', [18], [0, 8]).note, 'Fuera de escala · 18.0 dB ↑');
  assert.equal(diagnosticRange('balance', [-134, -2], [-90, -10]).note, 'Fuera de escala · -134.0 dB ↓ · -2.0 dB ↑');
});
