// The score ranks spectral candidates. It is not a calibrated probability.
const marginHz = (hz, binHz) => Math.max(binHz, hz * .003);
const db = value => 20 * Math.log10(Math.max(value, 1e-15));
const growthWindow = .24;
const growthSampleStep = .01;
const missingTolerance = .12;

function growthEvidence(samples) {
  const first = samples[0];
  const last = samples.at(-1);
  const span = last.time - first.time;
  const growth = last.level - first.level;
  let rising = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].level - samples[i - 1].level >= .35) rising++;
  }
  return {
    growth,
    slopeDbPerSecond: span > 0 ? growth / span : 0,
    sustainedRise: span >= .16 && rising >= 2 && rising >= .75 * (samples.length - 1),
  };
}

export class FeedbackDetector {
  constructor({ minHz = 80, maxHz = 12000, minDb = -65, prominenceDb = 15, persistence = .65 } = {}) {
    if (![minHz, maxHz, minDb, prominenceDb, persistence].every(Number.isFinite) ||
        minHz <= 0 || maxHz <= minHz || prominenceDb <= 0 || persistence <= 0) throw new RangeError('configuration');
    Object.assign(this, { minHz, maxHz, minDb, prominenceDb, persistence });
    this.sequence = 0;
    this.reset();
  }

  reset() {
    this.tracks = [];
    this.last = null;
    this.binHz = null;
  }

  peaks(amplitude, binHz) {
    const peaks = [];
    const neighbors = [];
    for (let k = Math.max(4, Math.ceil(this.minHz / binHz)); k <= Math.min(amplitude.length - 5, Math.floor(this.maxHz / binHz)); k++) {
      if (!(amplitude[k] > amplitude[k - 1] && amplitude[k] >= amplitude[k + 1])) continue;
      const level = db(amplitude[k]);
      if (level < this.minDb) continue;
      neighbors.length = 0;
      for (let j = 3; j <= 8; j++) {
        if (k - j >= 0) neighbors.push(amplitude[k - j]);
        if (k + j < amplitude.length) neighbors.push(amplitude[k + j]);
      }
      neighbors.sort((left, right) => left - right);
      const prominence = level - db(neighbors[Math.floor(neighbors.length / 2)]);
      if (prominence < this.prominenceDb) continue;
      const left = db(amplitude[k - 1]);
      const right = db(amplitude[k + 1]);
      const curvature = left - 2 * level + right;
      const delta = curvature < 0 ? Math.max(-.5, Math.min(.5, .5 * (left - right) / curvature)) : 0;
      peaks.push({ hz: (k + delta) * binHz, level, prominence });
    }
    return peaks.sort((left, right) => right.level - left.level).slice(0, 32);
  }

  update({ amplitude, binHz, clipped = 0 }, time) {
    if (!amplitude || amplitude.length < 8 || !Number.isFinite(binHz) || binHz <= 0 ||
        !Number.isFinite(time) || time < 0 || (this.last !== null && time <= this.last)) throw new RangeError('frame/time');
    if (this.last !== null && (time - this.last > .25 || this.binHz !== binHz)) this.reset();
    const hop = this.last === null ? 0 : time - this.last;
    this.last = time;
    this.binHz = binHz;
    if (clipped) {
      this.tracks = [];
      return [];
    }

    const peaks = this.peaks(amplitude, binHz);
    // Use the previous frame interval so one missed hop is tolerated even at the largest FFT.
    const available = new Set(this.tracks.filter(track => time - track.seen <= missingTolerance + hop));
    const next = [];
    const candidates = [];
    for (const peak of peaks) {
      const tolerance = marginHz(peak.hz, binHz);
      let distance = tolerance;
      let previous;
      for (const track of available) {
        const difference = Math.abs(track.hz - peak.hz);
        if (difference <= distance) {
          distance = difference;
          previous = track;
        }
      }
      available.delete(previous);
      const contiguous = previous && time - previous.seen <= hop + 1e-9;
      const samples = contiguous ? previous.samples.filter(sample => time - sample.time <= growthWindow) : [];
      if (!samples.length || time - samples.at(-1).time >= growthSampleStep) {
        samples.push({ time, level: peak.level });
      }
      const id = previous?.id ?? ++this.sequence;
      const start = previous?.start ?? time;
      const age = time - start;
      const observed = (previous?.observed ?? 0) + (contiguous ? hop : 0);
      const harmonic = peaks.some(other => other.hz < peak.hz * .55 && other.level > peak.level - 18 &&
        Math.abs(peak.hz / other.hz - Math.round(peak.hz / other.hz)) * other.hz <= tolerance);
      const { growth, slopeDbPerSecond, sustainedRise } = growthEvidence(samples);
      const rising = !harmonic && sustainedRise && growth >= 5 && slopeDbPerSecond >= 25;
      const score = Math.max(0, Math.min(100, 35 * Math.min(1, observed / this.persistence) +
        25 * Math.min(1, peak.prominence / 30) + 25 * Math.max(0, Math.min(1, growth / 12)) + 15 - (harmonic ? 30 : 0)));
      const status = observed >= this.persistence && score >= 65
        ? (rising && score >= 85 ? 'high' : 'suspected')
        : rising ? 'rising' : null;

      next.push({ id, hz: peak.hz, start, seen: time, observed, samples });
      if (status) candidates.push({
        ...peak, id, start, age, growth, slopeDbPerSecond, score, harmonic, status,
        recommendation: status === 'high' ? {
          frequencyHz: peak.hz, gainDb: -2, q: null, manualOnly: true,
        } : null,
      });
    }
    this.tracks = next.concat([...available].slice(0, 32 - next.length));
    const priority = { high: 2, rising: 1, suspected: 0 };
    return candidates.sort((left, right) => priority[right.status] - priority[left.status] || right.score - left.score).slice(0, 5);
  }
}
