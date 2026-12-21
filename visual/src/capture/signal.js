export function accumulator() {
  return { samples: 0, energy: 0, peak: 0 };
}

export function addSample(target, value) {
  target.samples++;
  target.energy += value * value;
  target.peak = Math.max(target.peak, Math.abs(value));
}

export function levels({ samples, energy, peak }, valid = true) {
  if (!valid || !Number.isFinite(energy) || !Number.isFinite(peak)) {
    return { state: 'invalid', rmsLinear: null, peakLinear: null, rmsDbfs: null, peakDbfs: null };
  }
  if (!samples) {
    return { state: 'unknown', rmsLinear: null, peakLinear: null, rmsDbfs: null, peakDbfs: null };
  }
  const rms = Math.sqrt(energy / samples);
  return {
    state: peak === 0 ? 'silence' : 'known',
    rmsLinear: rms, peakLinear: peak,
    rmsDbfs: rms > 0 ? 20 * Math.log10(rms) : null,
    peakDbfs: peak > 0 ? 20 * Math.log10(peak) : null,
  };
}

// Rising crossings only. Callers admit controlled synthetic sinusoids exclusively.
export class CrossingEstimator {
  previous = null;
  first = null;
  last = null;
  crossings = 0;
  index = 0;
  invalid = false;

  add(value) {
    if (!Number.isFinite(value)) this.invalid = true;
    if (this.previous < 0 && value >= 0) {
      const crossing = this.index - 1 - this.previous / (value - this.previous);
      this.first ??= crossing;
      this.last = crossing;
      this.crossings++;
    }
    this.previous = value;
    this.index++;
  }

  frequency(rateHz) {
    if (this.invalid || this.crossings < 5 || !Number.isFinite(rateHz) || rateHz <= 0) return null;
    return rateHz * (this.crossings - 1) / (this.last - this.first);
  }
}
