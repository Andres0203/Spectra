import assert from 'node:assert/strict';
import test from 'node:test';
import { LiveAnalysis, fftSizes } from '../src/live/analysis.js';
import { parseCalibrationFile } from '../src/live/calibration-file.js';
import { inputProfile, matchingProfile, readInputs, saveInputs, spectralProfile } from '../src/live/profiles.js';
import { averagedHistory, averageLevels } from '../src/spectrum.js';
import { targetTraces } from '../src/graph-data.js';
import { normalizeConfig } from '../src/registry.js';

test('FFT resolution changes a shared spectrum and keeps time-domain meters and PCM continuity', () => {
  const fs = 48000;
  const analysis = new LiveAnalysis({ fs });
  let start = 0;
  const feed = (size, hz = 20) => {
    const buffer = Float32Array.from({ length: size }, (_, i) => .13 + .25 * Math.sin(2 * Math.PI * hz * (start + i) / fs));
    const result = analysis.push(buffer, start);
    start += size;
    return result;
  };
  for (const size of fftSizes) {
    analysis.configure(size);
    const result = feed(3 * size + 8192);
    assert.equal(result.gap, false);
    assert.equal(analysis.engine.fft.n, size);
    assert.equal(analysis.engine.fft.fs / analysis.engine.n, fs / size);
    assert.equal(analysis.engine.spectrogram.n, size);
    assert.equal(result.frame.spectrum.length, result.frame.row.length);
    assert.ok(Math.max(...result.frame.spectrum) > -17);
    assert.ok(Math.abs(result.frame.meters.Z.seconds - start / fs) < 1e-6);
    const warmup = analysis.engine.dcHistory?.length ?? size;
    assert.equal(analysis.engine.hop, size === 2048 ? 1024 : Math.max(2048, size / 4));
    assert.equal(analysis.engine.fftCount, 1 + Math.floor((3 * size + 8192 - warmup) / analysis.engine.hop));
  }
});

test('pink noise stays finite and produces no sustained feedback in the local fixture; a gap clears export history', () => {
  const fs = 48000;
  let seed = 38639;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 31 - 1;
  };
  const generators = Array(12).fill(0);
  const analysis = new LiveAnalysis({ fs });
  let sample = 0, candidates = 0;
  for (let start = 0; start < fs * 3; start += 1024) {
    const audio = Float32Array.from({ length: 1024 }, () => {
      for (let octave = 0; octave < generators.length; octave++) {
        if (sample % (2 ** octave) === 0) generators[octave] = random();
      }
      sample++;
      return generators.reduce((sum, value) => sum + value, 0) / 42;
    });
    const { frame } = analysis.push(audio, start);
    if (frame) {
      assert.ok(frame.spectrum.every(Number.isFinite));
      candidates += frame.feedback.length;
    }
  }
  assert.equal(candidates, 0);
  const example = analysis.example(1000, 'non-feedback');
  assert.equal(example.analysis.fftSize, 8192);
  assert.equal(example.analysis.channel, 1);
  analysis.push(new Float32Array(1024), sample + 128);
  assert.equal(analysis.example(1000, 'non-feedback'), null);
});

test('Average Off, history gaps and display-only scales keep their own settings', () => {
  const cache = {};
  assert.deepEqual(averageLevels([-10], 0, 0, 1, cache), [-10]);
  averageLevels([-10], 1, 0, 1, cache);
  const [value] = averageLevels([-30], 1, 1000, 1, cache);
  assert.ok(value > -30 && value < -10);
  assert.deepEqual(averageLevels([-30], 0, 2000, 1, cache), [-30]);
  const rows = [[-10], [NaN], [-30]];
  const history = averagedHistory(rows, { historyIndex: 3, historyStepMs: 100, epoch: 1 }, 1, {});
  assert.equal(history[2][0], -30);
  const saved = normalizeConfig('rta', { analysis: { averaging: 4, visualSensitivity: 25, minimum: -110, maximum: 0 } });
  assert.ok(Math.abs(saved.analysis.averageSeconds - 1 / 3) < .01);
  assert.equal(saved.analysis.visualSensitivity, 25);
  assert.equal(normalizeConfig('spectrogram', { analysis: { floor: -75, ceiling: -15, threshold: -72 } }).analysis.threshold, -112);
});

test('target reference ignores a lone tone and changes slowly for broadband input', () => {
  const frequencies = Array.from({ length: 60 }, (_, i) => 20 * 1000 ** (i / 59));
  const curve = '20 0\n20000 0';
  const frame = { status: 'real', timeMs: 0, epoch: 1, frequencies, spectrum: frequencies.map(() => -40) };
  const c = {};
  assert.ok(targetTraces(frame, curve, c).response.every(value => value === 0));
  const louder = { ...frame, timeMs: 100, spectrum: frequencies.map(() => -30) };
  const result = targetTraces(louder, curve, c, { averageSeconds: 0 });
  assert.ok(result.response[30] > 9);
  const tone = { ...frame, timeMs: 200, spectrum: frequencies.map((_, i) => i === 30 ? -25 : -100) };
  assert.ok(targetTraces(tone, curve, c, { averageSeconds: 0 }).response.every(Number.isNaN));
});

test('CAL, TXT and CSV import preserve their source and do not apply offsets to unrecognized routes', () => {
  assert.deepEqual(parseCalibrationFile('test.cal', '* SN 467\n20 -2.2\n1000 0').points, [[20, -2.2], [1000, 0]]);
  assert.deepEqual(parseCalibrationFile('test.txt', '20 -2,5\n1000 0').points, [[20, -2.5], [1000, 0]]);
  assert.deepEqual(parseCalibrationFile('test.csv', 'Frequency, dB\n20, -2\n1000, 1', 'response').points, [[20, 2], [1000, -1]]);
  assert.throws(() => parseCalibrationFile('duplicate.txt', '20 -1\n20 1'));
  assert.throws(() => parseCalibrationFile('bad.txt', '20 -1\n1000 bad'));
  const input = { sourceId: 'usb', gainId: 'fixed', sampleRate: 48000, identified: true, installationId: 'local-ipad' };
  const file = { name: 'test.csv', text: '20,-1\n1000,1', convention: 'correction' };
  const profile = { id: 'mic', ...inputProfile(input, { name: 'Mic', offset: 126, orientation: '90°', calibrationFile: file }) };
  const storage = { setItem(_key, value) { this.value = value; }, getItem() { return this.value; } };
  saveInputs(storage, { profiles: [profile], selected: 'mic', fftSize: 4096 });
  const recovered = readInputs(storage);
  assert.equal(recovered.fftSize, 4096);
  assert.deepEqual(recovered.profiles[0], profile);
  assert.equal(matchingProfile(recovered, input).offset, 126);
  assert.equal(matchingProfile(recovered, { ...input, identified: false }), null);
  assert.equal(matchingProfile(recovered, { ...input, sourceId: 'other' }), null);
});


test('bypassing a spectral calibration preserves the source file and SPL offset', () => {
  const source = { sourceId: 'external', gainId: 'unity', sampleRate: 48000, identified: true };
  const calibrationFile = { name: 'mic.cal', text: '20 -2\n1000 1', convention: 'correction' };
  const profile = inputProfile(source, { name: 'Micrófono externo', calibrationFile, offset: 126, curveEnabled: false });
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  saveInputs(storage, { profiles: [{ id: 'external', ...profile }] });
  const [restored] = readInputs(storage).profiles;
  assert.deepEqual(restored.calibrationFile, calibrationFile);
  assert.equal(restored.offset, 126);
  assert.equal(restored.curveEnabled, false);
  assert.deepEqual(spectralProfile(restored).curve, []);
  assert.deepEqual(spectralProfile({ ...restored, curveEnabled: true }).curve, [[20, -2], [1000, 1]]);
  assert.equal(restored.offset, 126);
});
