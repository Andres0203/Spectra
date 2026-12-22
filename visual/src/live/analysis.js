import { summarizePcmAudit } from './pcm-audit.js';
import { integratedPower } from '../dsp/spectra-fft.mjs';
import { BandAnalysis } from './bands.js';
import { RTA } from '../dsp/spectra-rta.mjs';
import { SpectraEngine } from '../dsp/spectra-engine.mjs';
import { estimateOffset, measureReference } from '../dsp/spectra-calibration.mjs';

export const integrationWindows = [1, 10, 30, 60, 300, 900];
export const fftSizes = [2048, 4096, 8192, 16384];
const floorMagnitude = 1e-6;
const summarySeconds = 30;

export class LiveAnalysis {
  constructor({ fs, source, profile, sessionId, fftSize = 8192, bandRequests }) {
    Object.assign(this, { fs, source, profile, sessionId, bandRequests });
    this.auditBuffer = new Float32Array(65536);
    this.auditCount = 0;
    this.reportedNotices = new WeakSet();
    this.configure(fftSize);
  }

  configure(fftSize, profile = this.profile) {
    if (!fftSizes.includes(fftSize)) throw new RangeError('Resolución FFT inválida.');
    if (this.engine?.n === fftSize && this.profile === profile) return false;
    this.profile = profile;
    const { fs, source, sessionId } = this;
    const meters = this.engine?.meters;
    const fftHop = fftSize === 2048 ? 1024 : Math.max(2048, fftSize / 4);
    this.engine = new SpectraEngine({
      fs, n: fftSize, hop: fftHop, windows: integrationWindows, source, profile, sessionId,
      historySeconds: .3, rows: 512, removeDC: true,
    });
    if (meters) this.engine.meters = meters; // The time-domain integration never depends on FFT size.
    this.cancelReference();
    this.segment = (this.segment ?? -1) + 1;
    // Observe the input of the original RTA stage without running a second FFT.
    const rta = this.engine.rta;
    const bandAnalysis = this.bandAnalysis = new BandAnalysis(fftSize, fs);
    bandAnalysis.subscribe(this.bandRequests ?? []);
    const otherBands = this.bandRequests ? [] : [6, 12].map(fraction => new RTA({
      n: fftSize, fs, fraction, maxHz: Math.min(20000, fs / 2),
    }));
    this.engine.rta = {
      reset: () => {
        this.spectrum = this.bands = null;
        this.thirds = [];
        rta.reset();
        bandAnalysis.reset();
        for (const band of otherBands) band.reset();
      },
      update: (spectrum, seconds) => {
        this.spectrum = spectrum;
        const third = rta.update(spectrum, seconds);
        bandAnalysis.push(spectrum, seconds, third);
        this.thirds.push({ seconds, power: third.map(band => band.power) });
        if (this.thirds.length > Math.ceil(summarySeconds / seconds)) this.thirds.shift();
        this.bands = { 3: third };
        for (const [index, band] of otherBands.entries()) {
          this.bands[[6, 12][index]] = band.update(spectrum, seconds);
        }
        return third;
      },
    };
    this.thirds = [];
    this.expected ??= null;
    return true;
  }

  invalidate() {
    this.engine.reset();
    this.auditCount = 0;
    this.segment++;
    this.expected = null;
    this.cancelReference();
  }

  setBands(requests) {
    this.bandRequests = requests;
    this.bandAnalysis.subscribe(requests);
  }

  // Energy average of the third-octave bands over the most recent frames.
  summary() {
    if (!this.thirds.length) throw new Error('Todavía no hay espectro válido.');
    const { engine, thirds } = this;
    const total = thirds.reduce((sum, item) => sum + item.seconds, 0);
    return { seconds: total, curveApplied: Boolean(engine.gains), bands: engine.latest.rta.map(({ hz }, i) => {
      const power = thirds.reduce((sum, item) => sum + item.power[i] * item.seconds, 0) / total;
      return { hz, dbfs: power > 0 ? 10 * Math.log10(power) : -Infinity };
    }) };
  }

  cancelReference() { this.reference = null; }

  measure(referenceDb, options) {
    if (!Number.isFinite(referenceDb) || referenceDb < 50 || referenceDb > 140) throw new RangeError('Referencia fuera de rango');
    if (this.source?.digital) throw new Error('Se requiere una referencia acústica del micrófono.');
    this.reference = { referenceDb, options, samples: new Float32Array(this.fs), count: 0 };
  }

  push(samples, start) {
    const gap = this.expected !== null && start !== this.expected;
    if (gap) this.invalidate();
    const { produced } = this.engine.push(samples, start);
    this.expected = start + samples.length;
    const size = this.auditBuffer.length;
    const buffered = samples.subarray(Math.max(0, samples.length - size));
    const write = (this.auditCount + samples.length - buffered.length) % size;
    const first = Math.min(buffered.length, size - write);
    this.auditBuffer.set(buffered.subarray(0, first), write);
    this.auditBuffer.set(buffered.subarray(first), 0);
    this.auditCount += samples.length;
    let offset = null, referenceError = null, referenceQuality;
    const reference = this.reference;
    if (reference) {
      const length = Math.min(reference.samples.length - reference.count, samples.length);
      reference.samples.set(samples.subarray(0, length), reference.count);
      reference.count += length;
      if (reference.count === reference.samples.length) {
        this.reference = null;
        try {
          if (reference.options) {
            referenceQuality = measureReference(reference.referenceDb, reference.samples, { ...reference.options, sampleRate: this.fs });
            offset = referenceQuality.offset;
          } else offset = estimateOffset(reference.referenceDb, reference.samples);
        } catch (error) { referenceError = error.message; }
      }
    }
    if (!produced) return { gap, offset, referenceError, referenceQuality };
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
    return { gap, offset, referenceError, referenceQuality, frame: { spectrum, row, timeMs: latest.time * 1000, meters,
      bands: this.bandRequests ? undefined : this.bands, bandTraces: this.bandAnalysis.read(),
      inputSpectrum: { ...latest.quality, dcDelay: this.engine.dcDelay ?? 0, dc: latest.inputDc, subBassDbfs: 10 * Math.log10(latest.inputSubBassPower) },
      feedback: latest.candidates.map(({ id, hz, level, status, score, event, recommendation }) => ({
        id, hz, level, status, strength: score / 100, severity: status === 'high' ? 'high' : 'warn',
        event: event && this.noticeIdentity(event),
        recommendation,
      })),
    } };
  }

  auditSnapshot() {
    const { latest, frame } = this.engine;
    if (!latest) throw new Error('Todavía no hay una ventana PCM continua.');
    const size = this.auditBuffer.length;
    const length = Math.min(size, this.auditCount);
    const start = (this.auditCount - length) % size;
    return {
      pcm: frame.slice(), recent: Float32Array.from({ length }, (_, i) => this.auditBuffer[(i + start) % size]),
      fs: this.fs, fftPower: integratedPower(this.engine.lastRawSpectrum, 0, this.fs / 2),
      endSample: latest.endSample, quality: latest.quality,
      fftBandPower: latest.inputSubBassPower, removedDc: latest.inputDc,
    };
  }

  audit() { return summarizePcmAudit(this.auditSnapshot()); }

  noticeIdentity({ id, hz, time }) {
    return { id, hz, time, segment: this.segment, sessionId: this.engine.sessionId };
  }

  newNotices() {
    if (this.source?.digital) return [];
    const notices = [];
    for (const snapshot of this.engine.dataset.snapshots.values()) {
      const { candidate } = snapshot;
      if (this.reportedNotices.has(candidate)) continue;
      this.reportedNotices.add(candidate);
      notices.push({ event: this.noticeIdentity(candidate),
        spectrum: { ...snapshot, sessionId: this.engine.sessionId, analysis: this.describeAnalysis() } });
    }
    return notices;
  }

  describeAnalysis() {
    return { input: 'capture', channel: 1, sampleRate: this.fs, fftSize: this.engine.n,
      hop: this.engine.hop, window: 'periodic-hann', dcRemoved: true, spectrum: 'uncompensated',
      segment: this.segment, source: this.source?.identified ? 'identified-input' : 'unidentified-system-input' };
  }

  example(hz, label, event) {
    if (this.source?.digital) return null;
    const { dataset } = this.engine;
    let example;
    if (event) {
      if (event.sessionId === this.engine.sessionId && event.segment === this.segment) {
        example = dataset.candidateExample(event, this.engine.sessionId, label);
      }
      if (!example) throw new Error('El espectro de ese aviso ya no está disponible.');
    } else {
      const id = this.engine.capture({ hz });
      if (id === null) return null;
      try {
        dataset.label(id, label);
        example = dataset.examples.find(item => item.id === id);
      } finally {
        dataset.remove(id);
      }
    }
    return { ...example, analysis: this.describeAnalysis() };
  }
}
