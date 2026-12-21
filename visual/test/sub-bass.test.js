import assert from 'node:assert/strict';
import test from 'node:test';
import { LiveAnalysis } from '../src/live/analysis.js';
import { Spectrum, integratedPower } from '../src/dsp/spectra-fft.mjs';

const sampleRates = [44100, 48000, 96000];
const frequencies = [20, 30, 40, 60, 80, 100];
const size = 8192;
const amplitude = .25;
const bias = .125;

test('silence and pure DC stay at the spectral floor at all supported test rates', () => {
  for (const fs of sampleRates) {
    for (const value of [0, bias, -bias]) {
      const pcm = new Float32Array(size).fill(value);
      const analyzer = new LiveAnalysis({ fs });
      const result = analyzer.push(pcm, 0).frame;
      assert.ok(result.spectrum.every(db => db === -120), String(fs));
      assert.ok(result.row.every(db => db === -120), String(fs));
      assert.ok(Object.values(result.bands).flat().every(band => band.power < 1e-20), String(fs));
      assert.ok(result.inputSpectrum.subBassDbfs < -200);
      assert.ok(Math.abs(result.inputSpectrum.dc - value) < 1e-12);
      assert.ok(pcm.every(sample => sample === value), 'PCM passed to metering was modified');
    }
  }
  // The old pipeline interpolated the first Hann sideband into the audible grid at 96 kHz.
  const legacy = new Spectrum(size, 96000).analyze(new Float32Array(size).fill(bias));
  assert.ok(legacy.amplitude[1] > .12);
});

for (const frequency of frequencies) {
  test('keeps ' + frequency + ' Hz with and without a DC offset', () => {
    for (const fs of sampleRates) {
      for (const phase of [.28, 1.8]) {
        const clean = Float32Array.from({ length: size }, (_, i) => amplitude * Math.sin(2 * Math.PI * frequency * i / fs + phase));
        const biased = clean.map(value => value + bias);
        const analyzer = new LiveAnalysis({ fs });
        const signal = analyzer.push(biased, 0).frame;
        const reference = new LiveAnalysis({ fs }).push(clean, 0).frame;
        const centres = analyzer.engine.spectrogram.frequencies;
        const fft = analyzer.engine.fft.analyze(biased);
        const expectedPower = amplitude ** 2 / 2;
        const measuredPower = integratedPower(fft, 0, fs / 2);
        const distantPower = integratedPower(fft, 0, Math.max(0, frequency - 2 * fft.binHz)) +
          integratedPower(fft, frequency + 2 * fft.binHz, fs / 2);
        assert.ok(Math.abs(10 * Math.log10(measuredPower / expectedPower)) < .3, [frequency, fs, measuredPower]);
        assert.ok(distantPower < expectedPower * .015, [frequency, fs, distantPower]);
        assert.ok(Math.abs(fft.dc - bias) < .02);
        for (const key of ['spectrum', 'row']) {
          const peak = signal[key].indexOf(Math.max(...signal[key]));
          assert.ok(Math.abs(centres[peak] - frequency) <= fft.binHz, [frequency, fs, key, centres[peak]]);
          assert.ok(Math.abs(signal[key][peak] - reference[key][peak]) < .01);
        }
        assert.ok(Math.abs(Math.max(...signal.spectrum) - 20 * Math.log10(amplitude)) < 1.8);
        for (const bands of Object.values(signal.bands)) {
          const strongest = bands.reduce((left, right) => right.power > left.power ? right : left);
          assert.ok(Math.abs(strongest.hz - frequency) <= 2 * fft.binHz);
          assert.ok(strongest.power > expectedPower * .04);
          assert.equal(bands[0].low, 20);
          if (frequency === 20) assert.ok(bands[0].power > 0);
          const sum = bands.reduce((total, band) => total + band.power, 0);
          assert.ok(sum <= measuredPower * (1 + 1e-10), [frequency, fs, sum]);
          const visiblePower = integratedPower(fft, 20, centres.at(-1));
          assert.ok(Math.abs(sum - visiblePower) < 1e-10, [frequency, fs, sum, visiblePower]);
        }
      }
    }
  });
}
