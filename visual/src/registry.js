import { representations, scaleKey } from './spectral-display.js';
import { targetPresets } from './target-presets.js';
import { bandWidths, headers, modes } from './catalog.js';
import { octaveSmoothing } from './spectrum.js';
import { parseCurve } from './dsp/spectra-calibration.mjs';
import { number, normalizeStops, paletteStops, palettes } from './gradient.js';

export const feedbackHolds = ['3', '8', '15', '30'];
// Earlier layouts stored named sizes.
const namedSizes = { normal: 0, large: 60, max: 100 };
export const metrics = {
  LAeq: { weighting: 'A', integration: true },
  LCeq: { weighting: 'C', integration: true },
  LZeq: { weighting: 'Z', integration: true },
  LAF: { weighting: 'A', time: 'Fast · 125 ms', reading: 'fast' },
  LAS: { weighting: 'A', time: 'Slow · 1 s', reading: 'slow' },
  LCF: { weighting: 'C', time: 'Fast · 125 ms', reading: 'fast' },
  LCS: { weighting: 'C', time: 'Slow · 1 s', reading: 'slow' },
  LZF: { weighting: 'Z', time: 'Fast · 125 ms', reading: 'fast' },
  LZS: { weighting: 'Z', time: 'Slow · 1 s', reading: 'slow' },
  LAFmax: { weighting: 'A', time: 'Máximo Fast · sesión', reading: 'maxFast' },
  LCFmax: { weighting: 'C', time: 'Máximo Fast · sesión', reading: 'maxFast' },
  LCpeak: { weighting: 'C', time: 'Pico', reading: 'peak' },
  LZpeak: { weighting: 'Z', time: 'Pico', reading: 'peak' },
};

export const registry = {
  rta: { title: 'RTA', icon: 'spectrum', span: 6, rows: 4, analysis: { feedback: false, smoothing: '1/24', interpolation: 'curve', averaging: 4, resolution: '8192', averageSeconds: .33, peakHold: false, feedbackHold: '8', targetPreset: 'Off', targetCurve: '', targetOffset: 0, targetRange: 3, targetFollow: true } },
  target: { title: 'Target Curve', icon: 'curve', span: 6, rows: 4, analysis: { tolerance: 3, targetCurve: '', targetPreset: 'Custom', smoothing: 'Off', smoothTarget: false, averageSeconds: 1, signalFloor: -78 } },
  spectrogram: { title: 'Spectrogram 2D', icon: 'water', span: 12, rows: 4, analysis: { smoothing: 'Off', seconds: '30', floor: -112, ceiling: -42, threshold: -112, averageSeconds: 0, interpolation: 'smooth' } },
  persistence: { title: 'Spectral Persistence', icon: 'spectrum', span: 6, rows: 4, analysis: { seconds: '12', smoothing: 'Off', averageSeconds: 0 } },
  diagnostics: { title: 'Diagnóstico espectral', icon: 'curve', span: 6, rows: 4, analysis: { seconds: '12', smoothing: 'Off', averageSeconds: 0 } },
  waterfall: { title: 'Waterfall 3D', icon: 'layers', span: 12, rows: 4, analysis: { style: 'Capas', smoothing: 'Off', averageSeconds: 0 } },
  meter: { title: 'SPL Meter', icon: 'meter', span: 3, rows: 2, analysis: { metric: 'LAeq', integration: '60', lower: 60, upper: 110, textSize: 0 } },
  history: { title: 'SPL History', icon: 'curve', span: 12, rows: 5, analysis: { metric: 'LAeq', integration: '60', seconds: '30', lower: 60, upper: 110 } },
};

export const knownType = type => Object.hasOwn(registry, type);
export const defaultAppearance = floating => ({
  palette: 'Spectral', direction: 'horizontal', interpolation: 'smooth', stops: paletteStops('Spectral'),
  background: floating ? .82 : .65, fill: .32, line: 1.6, markers: .85, grid: true,
});

export const pick = (value, options, fallback) => options.includes(value) ? value : fallback;
export const cleanName = (value, fallback) => typeof value === 'string' && value.trim() ? value.trim().slice(0, 60) : fallback;

export function normalizeConfig(type, candidate, floating = false) {
  const source = candidate?.appearance ?? {};
  const base = defaultAppearance(floating);
  const appearance = {
    palette: pick(source.palette, [...Object.keys(palettes), 'Custom'], base.palette),
    direction: pick(source.direction, ['horizontal', 'vertical', 'diagonal', 'solid'], base.direction),
    interpolation: pick(source.interpolation, ['smooth', 'stepped'], base.interpolation),
    stops: normalizeStops(source.stops),
    background: number(source.background, base.background, 0, 1),
    fill: number(source.fill, base.fill, 0, 1),
    line: number(source.line, base.line, .5, 5),
    markers: number(source.markers, base.markers, 0, 1),
    grid: typeof source.grid === 'boolean' ? source.grid : true,
  };
  const defaults = registry[type].analysis;
  const input = candidate?.analysis ?? {};
  const analysis = { ...defaults };
  if (modes[type]) analysis.mode = pick(input.mode, modes[type].map(([key]) => key), modes[type][0][0]);
  if (['target', 'spectrogram', 'persistence', 'waterfall', 'diagnostics'].includes(type)) {
    analysis.representation = pick(input.representation, representations.map(([key]) => key), 'psd');
  }
  if (type === 'rta' || analysis.representation) {
    analysis.bandWidth = pick(input.bandWidth, bandWidths.map(([key]) => key), '3');
    analysis.scaleReference = pick(input.scaleReference,
      ['psd', 'narrowband', ...bandWidths.map(([key]) => 'bands:' + key)], scaleKey(type, analysis) ?? 'psd');
    analysis.visualSensitivity = number(input.visualSensitivity, 0, -30, 60);
  }
  if (type === 'rta') {
    analysis.feedback = input.feedback === true;
    analysis.peakHold = input.peakHold === true;
    analysis.feedbackHold = pick(input.feedbackHold, feedbackHolds, defaults.feedbackHold);
    analysis.targetPreset = pick(input.targetPreset, ['Off', ...targetPresets], defaults.targetPreset);
    analysis.targetOffset = number(input.targetOffset, defaults.targetOffset, -40, 40);
    analysis.targetRange = number(input.targetRange, defaults.targetRange, 0, 12);
    analysis.targetFollow = input.targetFollow !== false;
    analysis.interpolation = pick(input.interpolation, ['curve', 'linear'], defaults.interpolation);
    analysis.resolution = pick(input.resolution, ['2048', '4096', '8192', '16384'], defaults.resolution);
    analysis.averaging = Math.round(number(input.averaging, defaults.averaging, 1, 32));
  }
  if ('smoothing' in defaults) analysis.smoothing = pick(input.smoothing ?? input.bands, octaveSmoothing, defaults.smoothing);
  if ('averageSeconds' in defaults) {
    const legacy = type === 'rta' && Number.isFinite(input.averaging)
      ? input.averaging > 1 ? input.averaging / 12 : 0 : defaults.averageSeconds;
    analysis.averageSeconds = number(input.averageSeconds, legacy, 0, 10);
  }
  if (['rta', 'target', 'persistence', 'waterfall'].includes(type)) {
    analysis.minimum = number(input.minimum, type === 'target' ? -12 : -90, -150, 29);
    analysis.maximum = number(input.maximum, Math.max(analysis.minimum + 1, type === 'target' ? 12 : 0), analysis.minimum + 1, 30);
  }
  if (type === 'diagnostics') {
    const [lower, upper] = { stability: [0, 8], balance: [-120, 0], drift: [-12, 12] }[analysis.mode];
    analysis.rangeMode = pick(input.rangeMode, ['auto', 'manual'], 'auto');
    analysis.minimum = number(input.minimum, lower, analysis.mode === 'stability' ? 0 : -160, 119);
    analysis.maximum = number(input.maximum, Math.max(analysis.minimum + 1, upper), analysis.minimum + 1, 120);
  }
  if (type === 'target') {
    analysis.targetPreset = pick(input.targetPreset, targetPresets, defaults.targetPreset);
    analysis.smoothTarget = input.smoothTarget === true;
    analysis.signalFloor = number(input.signalFloor, defaults.signalFloor, -100, -25);
    analysis.tolerance = number(input.tolerance, defaults.tolerance, .5, 12);
  }
  if ('targetCurve' in defaults) {
    if (typeof input.targetCurve === 'string' && input.targetCurve.trim() && input.targetCurve.length <= 16000) {
      try { parseCurve(input.targetCurve); analysis.targetCurve = input.targetCurve.trim(); }
      catch { /* An invalid stored curve leaves the module waiting for a reference. */ }
    }
  }
  if ('seconds' in defaults) analysis.seconds = pick(input.seconds, ['6', '12', '30', '60'], defaults.seconds);
  if (type === 'spectrogram') {
    const previousDefaults = !input.intensityScale && input.floor === -75 && input.ceiling === -15 && input.threshold === -72;
    const levels = previousDefaults ? defaults : input;
    analysis.floor = number(levels.floor, defaults.floor, -120, -1);
    analysis.ceiling = number(levels.ceiling, Math.max(defaults.ceiling, analysis.floor + 1), analysis.floor + 1, 0);
    analysis.threshold = number(levels.threshold, analysis.floor, analysis.floor, analysis.ceiling);
    analysis.intensityScale = 2;
    analysis.interpolation = pick(input.interpolation, ['smooth', 'nearest'], defaults.interpolation);
  }
  if (type === 'waterfall') analysis.style = pick(input.style, ['Malla', 'Capas', 'Superficie'], defaults.style);
  if ('textSize' in defaults) {
    analysis.textSize = Math.round(number(namedSizes[input.textSize] ?? input.textSize, defaults.textSize, 0, 100));
  }
  if ('metric' in defaults) {
    analysis.metric = pick(input.metric, Object.keys(metrics), defaults.metric);
    analysis.integration = pick(input.integration, ['1', '10', '30', '60', '300', '900', 'session'], defaults.integration);
    analysis.lower = number(input.lower, defaults.lower, 20, 139);
    analysis.upper = number(input.upper, defaults.upper, analysis.lower + 1, 140);
    if (analysis.upper <= analysis.lower) analysis.upper = analysis.lower + 1;
  }
  return { appearance, analysis, header: pick(candidate?.header, headers.map(([key]) => key), 'auto') };
}
