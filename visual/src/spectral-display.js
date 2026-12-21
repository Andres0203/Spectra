import { octaveBands } from './dsp/spectra-rta.mjs';
import { bandKey, bandMode } from './live/bands.js';
import { averagedHistory, displaySpectrum, smoothLevels } from './spectrum.js';

export const representations = [
  ['narrowband', 'Narrowband · pico/bin'],
  ['psd', 'Densidad espectral de potencia'],
  ['bands', 'Potencia integrada por bandas'],
];

const units = { narrowband: 'dBFS pico/bin', psd: 'dBFS/Hz', bands: 'dBFS/banda' };
const historyModules = ['spectrogram', 'persistence', 'waterfall', 'diagnostics'];

export function representation(type, analysis) {
  if (type === 'rta') return bandMode(analysis.mode) ? 'bands' : analysis.mode === 'psd' ? 'psd' : 'narrowband';
  if (type === 'spectrogram' && analysis.mode === 'feedback') return null;
  if (type === 'spectrogram' && analysis.mode === 'bands') return 'bands';
  if (historyModules.includes(type) || type === 'target') return analysis.representation ?? 'psd';
  return null;
}

export function spectrumUnit(kind) { return units[kind] ?? ''; }

export function scaleKey(type, analysis) {
  const kind = representation(type, analysis);
  return kind === 'bands' ? `bands:${analysis.bandWidth}` : kind;
}

const defaultEnbw = 1.5 * 48000 / 8192;

function scaleLevel(key, enbw) {
  if (key === 'narrowband') return 10 * Math.log10(2 * enbw);
  if (key?.startsWith('bands:')) {
    const half = 10 ** (.15 / Number(key.slice(6)));
    return 10 * Math.log10(1000 * (half - 1 / half));
  }
  return 0;
}

export function displayShift(type, analysis, frame) {
  const sensitivity = analysis.visualSensitivity ?? 0;
  if (type === 'target' || type === 'diagnostics' ||
      type === 'spectrogram' && ['feedback', 'difference'].includes(analysis.mode)) return -sensitivity;
  const key = scaleKey(type, analysis);
  const enbw = frame?.inputSpectrum?.enbwHz ?? defaultEnbw;
  // Keep the configured interval at equivalent level near 1 kHz. The range
  // tracks the unit definition, never the incoming signal from frame to frame.
  return Math.round(scaleLevel(key, enbw) - scaleLevel(analysis.scaleReference ?? key, enbw)) - sensitivity;
}

const demoGrids = new Map();

function displayBands(frame, fraction) {
  if (frame.status !== 'demo') return frame.bandGrids?.[fraction] ?? null;
  if (!demoGrids.has(fraction)) demoGrids.set(fraction, octaveBands(8192, 48000, Number(fraction)));
  return demoGrids.get(fraction);
}

export function bandAt(bands, hz) {
  let left = 0, right = bands.length;
  while (left < right) {
    const mid = (left + right) >> 1;
    if (bands[mid].high <= hz && mid < bands.length - 1) left = mid + 1;
    else right = mid;
  }
  return bands[left] && hz >= bands[left].low && hz <= bands[left].high ? left : -1;
}

// Integrate display-grid density (demo and target shapes). Live band powers
// come directly from the full FFT in the worker, before display resampling.
export function densityProjection(frequencies, bands) {
  const edges = Array.from({ length: frequencies.length + 1 }, (_, i) =>
    i === 0 ? frequencies[0] : i === frequencies.length ? frequencies.at(-1) :
      Math.sqrt(frequencies[i - 1] * frequencies[i]));
  let start = 0;
  const weights = bands.map(({ low, high }) => {
    while (edges[start + 1] <= low) start++;
    const widths = [];
    for (let i = start; i < frequencies.length && edges[i] < high; i++) {
      widths.push(Math.max(0, Math.min(edges[i + 1], high) - Math.max(edges[i], low)));
    }
    return { start, widths };
  });
  return levels => Float32Array.from(weights, ({ start, widths }) => {
    let power = 0, coverage = 0;
    for (const [i, width] of widths.entries()) {
      const level = levels[start + i];
      if (Number.isNaN(level) || level === undefined) continue;
      coverage += width;
      power += width * 10 ** (level / 10);
    }
    return coverage ? 10 * Math.log10(power) : NaN;
  });
}

export function referenceKey(analysis) {
  return `${scaleKey('spectrogram', analysis)}:${analysis.averageSeconds}:${analysis.smoothing}`;
}

export function spectralReferenceRow(frame, analysis) {
  const key = referenceKey(analysis);
  return frame.spectralReferences?.get(key) ?? (key.startsWith('psd:') ? frame.spectralReference : undefined);
}

export function spectralSeries(frame, type, analysis, cache) {
  const kind = representation(type, analysis);
  const fraction = analysis.bandWidth;
  const key = kind === 'bands' ? bandKey(fraction, analysis.averageSeconds) : kind;
  const bands = kind === 'bands' ? displayBands(frame, fraction) : null;
  const demo = frame.status === 'demo';
  const smoothing = bands ? 'Off' : analysis.smoothing ?? 'Off';
  if (cache.key !== key || cache.grid !== frame.frequencies || cache.smoothing !== smoothing || cache.epoch !== frame.epoch) {
    Object.assign(cache, { key, grid: frame.frequencies, smoothing, epoch: frame.epoch,
      rows: new WeakMap(), average: {}, smoothingCache: {},
      frequencies: bands ? bands.map(band => Math.sqrt(band.low * band.high)) : frame.frequencies,
      project: bands && demo && frame.frequencies ? densityProjection(frame.frequencies, bands) : null,
      current: {}, historySource: null, history: null, blank: bands ? new Float32Array(bands.length).fill(NaN) : null,
    });
  }
  const liveBands = bands && !demo;
  const bandFrame = liveBands ? frame.bandTraces?.[key] : null;
  const source = !historyModules.includes(type) ? null : liveBands ? frame.bandHistory?.[key] :
    kind === 'narrowband' && !demo ? frame.narrowHistory : frame.history;
  const convert = row => {
    if (!row) return cache.blank;
    if (!cache.rows.has(row)) {
      const levels = cache.project ? cache.project(row) : demo && kind === 'narrowband'
        ? Float32Array.from(row, level => level + scaleLevel('narrowband', defaultEnbw)) : row;
      cache.rows.set(row, smoothLevels(levels, cache.frequencies, smoothing, cache.smoothingCache));
    }
    return cache.rows.get(row);
  };
  if (cache.historySource !== source || cache.historySeconds !== analysis.averageSeconds) {
    const history = liveBands ? source : averagedHistory(source, frame, analysis.averageSeconds, cache.average);
    cache.history = history?.map(convert);
    cache.historySource = source;
    cache.historySeconds = analysis.averageSeconds;
  }
  const raw = kind === 'psd' && !demo ? frame.psd ?? frame.spectrum : frame.spectrum;
  let levels = liveBands ? bandFrame?.levels : raw;
  if (demo && raw) {
    if (bands && type === 'rta') levels = convert(displaySpectrum(frame, { averageSeconds: analysis.averageSeconds }, cache.current));
    else if (kind === 'narrowband') {
      cache.narrowLevels ??= new WeakMap();
      if (!cache.narrowLevels.has(raw)) cache.narrowLevels.set(raw,
        Float32Array.from(raw, level => level + scaleLevel('narrowband', defaultEnbw)));
      levels = cache.narrowLevels.get(raw);
    }
  }
  return { kind, bands, frequencies: cache.frequencies, history: cache.history, levels,
    peaks: bandFrame?.peaks };
}
