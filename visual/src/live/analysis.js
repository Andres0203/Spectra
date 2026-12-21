import { RTA } from '../dsp/spectra-rta.mjs';
import { SpectraEngine } from '../dsp/spectra-engine.mjs';
import { estimateOffset } from '../dsp/spectra-calibration.mjs';

export const integrationWindows = [1, 10, 30, 60, 300, 900];
const fftSize = 8192;
const floorMagnitude = 1e-6;

export class LiveAnalysis {
  constructor({ fs, source, profile, sessionId }) {
    Object.assign(this, { fs, source, profile, sessionId });
    this.engine = new SpectraEngine({
      fs, n: fftSize, windows: integrationWindows, source, profile, sessionId, historySeconds: .3, rows: 512, removeDC: true,
    });
    // Observe the input of the original RTA stage without running a second FFT.
    const rta = this.engine.rta;
    const otherBands = [6, 12].map(fraction => new RTA({
      n: fftSize, fs, fraction, maxHz: Math.min(20000, fs / 2),
    }));
    this.engine.rta = {
      reset: () => {
        this.spectrum = this.bands = null;
        rta.reset();
        for (const band of otherBands) band.reset();
      },
      update: (spectrum, seconds) => {
        this.spectrum = spectrum;
        const third = rta.update(spectrum, seconds);
        this.bands = { 3: third };
        for (const [index, band] of otherBands.entries()) {
          this.bands[[6, 12][index]] = band.update(spectrum, seconds);
        }
        return third;
      },
    };
    this.expected = null;
  }

  invalidate() {
    this.engine.reset();
    this.expected = null;
    this.cancelReference();
  }

  cancelReference() { this.reference = null; }

  measure(referenceDb) {
    if (!Number.isFinite(referenceDb) || referenceDb < 50 || referenceDb > 140) throw new RangeError('Referencia fuera de rango');
    this.reference = { referenceDb, samples: new Float32Array(this.fs), count: 0 };
  }

  push(samples, start) {
    const gap = this.expected !== null && start !== this.expected;
    if (gap) this.invalidate();
    const { produced } = this.engine.push(samples, start);
    this.expected = start + samples.length;
    let offset = null, referenceError = null;
    const reference = this.reference;
    if (reference) {
      const length = Math.min(reference.samples.length - reference.count, samples.length);
      reference.samples.set(samples.subarray(0, length), reference.count);
      reference.count += length;
      if (reference.count === reference.samples.length) {
        this.reference = null;
        try { offset = estimateOffset(reference.referenceDb, reference.samples); }
        catch { referenceError = 'La referencia acústica no contiene energía válida.'; }
      }
    }
    if (!produced) return { gap, offset, referenceError };
    const { latest, meters } = this.engine.read();
    const spectrogram = this.engine.spectrogram;
    const rowIndex = (spectrogram.write - 1 + spectrogram.capacity) % spectrogram.capacity;
    const row = spectrogram.history.slice(rowIndex * spectrogram.rows, (rowIndex + 1) * spectrogram.rows);
    const spectrum = Float32Array.from(spectrogram.frequencies, hz => {
      const bin = hz / this.spectrum.binHz;
      const left = Math.floor(bin);
      const { amplitude } = this.spectrum;
      const right = Math.min(left + 1, amplitude.length - 1);
      const power = amplitude[left] ** 2 * (1 - (bin - left)) + amplitude[right] ** 2 * (bin - left);
      return 10 * Math.log10(Math.max(power, floorMagnitude ** 2));
    });
    return { gap, offset, referenceError, frame: { spectrum, row, timeMs: latest.time * 1000, meters,
      bands: this.bands,
      inputSpectrum: { dc: latest.inputDc, subBassDbfs: 10 * Math.log10(latest.inputSubBassPower) },
      feedback: latest.candidates.map(({ hz, level, status, score }) => ({ hz, level, strength: score / 100, severity: status === 'high' ? 'high' : 'warn' })),
    } };
  }

  example(hz, label) {
    const id = this.engine.capture({ hz });
    if (id === null) return null;
    const { dataset } = this.engine;
    dataset.label(id, label);
    const example = dataset.examples.find(item => item.id === id);
    dataset.remove(id);
    return example;
  }
}
