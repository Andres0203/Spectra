// Only spectral examples are retained, and labels come from the operator.
const labels = ['feedback', 'non-feedback', 'uncertain'];
const snapshotLimit = 32;

export class FeedbackDataset {
  constructor({ frames = 48, bins = 33, maxExamples = 256, maxGap = .25 } = {}) {
    if (!Number.isInteger(frames) || frames < 2 || frames > 128 ||
        !Number.isInteger(bins) || bins < 3 || bins > 129 || bins % 2 !== 1 ||
        !Number.isInteger(maxExamples) || maxExamples < 1 || maxExamples > 1024 ||
        !Number.isFinite(maxGap) || maxGap <= 0) throw new RangeError('configuration');
    Object.assign(this, { frames, bins, maxExamples, maxGap });
    this.examples = [];
    this.seq = 0;
    this.reset();
  }

  reset() {
    this.history = [];
    this.snapshots = new Map();
  }

  push({ amplitude, binHz, clipped = 0 }, time, quality) {
    if (!amplitude || amplitude.length < 2 || amplitude.length > 16385 ||
        !Number.isFinite(binHz) || binHz <= 0 || !Number.isFinite(time) || time < 0 ||
        !Number.isFinite(clipped) || clipped < 0) throw new RangeError('frame');
    const last = this.history.at(-1);
    if (last && time <= last.time) throw new RangeError('time');
    if (clipped) {
      if (Array.prototype.some.call(amplitude, value => !Number.isFinite(value) || value < 0)) throw new RangeError('frame');
      this.reset();
      return;
    }
    const db = new Float32Array(amplitude.length);
    for (let i = 0; i < amplitude.length; i++) {
      const value = amplitude[i];
      if (!Number.isFinite(value) || value < 0) throw new RangeError('frame');
      db[i] = 20 * Math.log10(Math.max(value, 1e-6));
    }
    if (last && (time - last.time > this.maxGap || last.binHz !== binHz || last.db.length !== db.length)) this.reset();
    this.history.push({ time, binHz, quality, db });
    if (this.history.length > this.frames) this.history.shift();
  }

  crop(hz) {
    const last = this.history.at(-1);
    if (!last || this.history.length < 2 || this.bins > last.db.length) return null;
    const centerBin = Math.round(hz / last.binHz);
    if (centerBin < 1 || centerBin >= last.db.length - 1) return null;
    const firstBin = Math.max(0, Math.min(centerBin - (this.bins - 1) / 2, last.db.length - this.bins));
    const example = {
      frequencyHz: hz, binHz: last.binHz, centerBin, firstBin,
      frames: this.history.length, bins: this.bins,
      times: this.history.map(frame => frame.time - last.time),
      db: this.history.flatMap(frame => Array.from(frame.db.subarray(firstBin, firstBin + this.bins))),
    };
    if (last.quality) example.quality = this.history.map(frame => frame.quality);
    return example;
  }

  remember(candidate, time) {
    const { id, hz, status, score, slopeDbPerSecond, prominence, age } = candidate;
    const existing = this.snapshots.get(id);
    if (existing) return existing.candidate;
    const example = this.crop(hz);
    if (!example) return null;
    const event = { id, hz, time, status, score, slopeDbPerSecond, prominence, age, detectorVersion: 2 };
    this.snapshots.set(id, { ...example, candidate: event });
    if (this.snapshots.size > snapshotLimit) this.snapshots.delete(this.snapshots.keys().next().value);
    return event;
  }

  candidateExample({ id, time }, sessionId, label) {
    if (!labels.includes(label)) throw new RangeError('label');
    const snapshot = this.snapshots.get(id);
    return snapshot && snapshot.candidate.time === time ? { ...snapshot, sessionId, label } : null;
  }

  capture(candidate, sessionId) {
    if (typeof sessionId !== 'string' || !sessionId.trim() || sessionId.length > 128 ||
        !Number.isFinite(candidate?.hz) || candidate.hz <= 0) throw new RangeError('candidate/session');
    if (this.history.length !== this.frames || this.examples.length >= this.maxExamples) return null;
    const example = this.crop(candidate.hz);
    if (!example) return null;
    const id = ++this.seq;
    this.examples.push({ id, sessionId, label: 'unlabeled', ...example });
    return id;
  }

  label(id, label) {
    if (!labels.includes(label)) throw new RangeError('label');
    const example = this.examples.find(example => example.id === id);
    if (!example) throw new RangeError('id');
    example.label = label;
  }

  remove(id) { this.examples = this.examples.filter(example => example.id !== id); }

  export() {
    return JSON.stringify({ schema: 'spectra-feedback-dataset-v1', units: 'dBFS peak bin amplitude', examples: this.examples });
  }
}
