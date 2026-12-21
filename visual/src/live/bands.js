import { octaveBands } from '../dsp/spectra-rta.mjs';

export const fractions = [3, 6, 12, 24, 48];
export const bandMode = mode => mode === 'bands' || mode === 'band-curve';
export const bandKey = (fraction, seconds) => `${fraction}:${seconds}`;
const decibels = power => power > 0 ? 10 * Math.log10(power) : -Infinity;

export class BandAnalysis {
  constructor(n, fs) {
    this.grids = Object.fromEntries(fractions.map(fraction => [fraction, octaveBands(n, fs, fraction)]));
    this.descriptors = Object.fromEntries(fractions.map(fraction =>
      [fraction, this.grids[fraction].map(({ weights, ...band }) => band)]));
    this.states = new Map();
  }

  subscribe(requests) {
    const next = new Map();
    for (const { fraction, seconds } of requests) {
      if (!this.grids[fraction] || !Number.isFinite(seconds) || seconds < 0 || seconds > 10) continue;
      const key = bandKey(fraction, seconds);
      next.set(key, this.states.get(key) ?? { fraction, seconds });
    }
    this.states = next;
  }

  reset() {
    for (const state of this.states.values()) state.mean = state.peaks = null;
  }

  push(spectrum, dt, third) {
    const power = {};
    if (third && Array.from(this.states.values()).some(state => Number(state.fraction) === 3)) {
      power[3] = Float64Array.from(third, band => band.power);
    }
    for (const state of this.states.values()) {
      const { fraction, seconds } = state;
      const current = power[fraction] ??= Float64Array.from(this.grids[fraction], band =>
        band.weights.reduce((sum, [bin, width]) => sum + spectrum.psd[bin] * width, 0));
      if (!state.mean) {
        state.mean = current.slice();
        state.peaks = current.slice();
        continue;
      }
      const weight = seconds ? -Math.expm1(-dt / seconds) : 1;
      for (let i = 0; i < current.length; i++) {
        state.mean[i] += weight * (current[i] - state.mean[i]);
        state.peaks[i] = Math.max(state.peaks[i], current[i]);
      }
    }
  }

  read() {
    return Object.fromEntries(Array.from(this.states, ([key, state]) => [key, {
      levels: Float32Array.from(state.mean, decibels),
      peaks: Float32Array.from(state.peaks, decibels),
    }]));
  }
}
