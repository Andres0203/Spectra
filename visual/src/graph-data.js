import { densityProjection, spectralReferenceRow } from './spectral-display.js';
import { correctionAt, parseCurve } from './dsp/spectra-calibration.mjs';
import { displaySpectrum, smoothLevels } from './spectrum.js';
import { meterReading } from './providers.js';
import { targetCurveFor } from './target-presets.js';

export function graphReference(module, frame) {
  if (frame.status !== 'real') return '';
  if (module.type === 'target' && !targetCurveFor(module.config.analysis.targetPreset, module.config.analysis.targetCurve)) {
    return 'Requiere una curva objetivo (Hz y dB) · Analysis';
  }
  if (module.type === 'spectrogram' && module.config.analysis.mode === 'difference' && !spectralReferenceRow(frame, module.config.analysis)) {
    return 'Requiere un espectro de referencia del canal 1 · Analysis';
  }
  return '';
}

export function targetTraces(frame, curve, cache,
    { averageSeconds = 1, signalFloor = -78, smoothing = 'Off', smoothTarget = false, targetPreset } = {}, series) {
  curve = targetCurveFor(targetPreset, curve);
  const { bands, kind } = series ?? {};
  const frequencies = series?.frequencies ?? frame.frequencies;
  const resolution = bands ? series.bands : frequencies;
  const project = bands
    ? cache.targetGrid === resolution ? cache.projection : densityProjection(frame.frequencies, bands) : null;
  const measured = bands ? series.levels : kind === 'narrowband' ? frame.spectrum : frame.psd;
  if (cache.targetGrid !== resolution || cache.kind !== kind) {
    Object.assign(cache, { targetGrid: resolution, kind, projection: project, measured: {}, levelReference: null });
  }
  if (frame.status === 'demo' && !curve) {
    const response = displaySpectrum(frame, { averageSeconds, smoothing: bands ? 'Off' : smoothing },
      cache.measured ??= {}, frame.response);
    if (project) {
      const reference = project(frame.reference);
      const referencePeak = Math.max(...reference);
      return { reference: reference.map(value => value - referencePeak),
        response: project(response).map(value => value - referencePeak) };
    }
    return { reference: smoothLevels(frame.reference, frame.frequencies, smoothTarget ? smoothing : 'Off', cache.referenceAverage ??= {}),
      response };
  }
  if (cache.curve !== curve || cache.targetFrequencies !== resolution) {
    const points = parseCurve(curve);
    const low = points[0][0], high = points.at(-1)[0];
    const levels = frame.frequencies.map(hz => hz >= low && hz <= high ? correctionAt(points, hz) : NaN);
    const projected = project ? project(levels) : levels;
    const peak = Math.max(...projected.filter(Number.isFinite));
    cache.target = projected.map(level => level - peak);
    cache.targetPeak = peak;
    cache.targetFrequencies = resolution;
    cache.curve = curve;
  }
  const reference = smoothLevels(cache.target, frequencies, smoothTarget && !bands ? smoothing : 'Off', cache.referenceAverage ??= {});
  if (frame.status === 'demo') {
    const response = displaySpectrum(frame, { averageSeconds, smoothing: bands ? 'Off' : smoothing },
      cache.measured ??= {}, frame.response);
    return { reference, response: project ? project(response).map(value => value - cache.targetPeak) : response };
  }
  if (cache.levelFrame !== frame || cache.seconds !== averageSeconds || cache.signalFloor !== signalFloor ||
      cache.levelCurve !== curve || cache.smoothing !== smoothing || cache.reference !== reference || cache.levels !== measured) {
    const levels = bands ? measured ?? [] : displaySpectrum(frame, { averageSeconds, smoothing }, cache.measured ??= {}, measured);
    // Qualify signal using the unsmoothed temporal trace. Interpolated neighbours
    // must not turn a narrow source or a silence floor into a broadband reference.
    const qualified = bands ? levels : cache.measured.temporal;
    const peak = Math.max(...Array.from(qualified).filter((value, index) => Number.isFinite(reference[index]) && Number.isFinite(value)));
    // The stored qualification floor was calibrated to peak/bin. Convert it
    // to PSD for the same noise-floor threshold on the Hann display grid.
    const fromPeak = 10 * Math.log10(2 * (frame.inputSpectrum?.enbwHz ?? 1));
    const floor = kind === 'narrowband' || !frame.psd ? signalFloor : signalFloor - fromPeak;
    const qualifies = (value, i) => value >= Math.max(peak - 35, floor +
      (bands ? 10 * Math.log10(bands[i].high - bands[i].low) : 0));
    const eligible = [];
    let first = -1, last = -1;
    for (let index = 0; index < levels.length; index++) {
      if (!(Number.isFinite(reference[index]) && qualifies(qualified[index], index))) continue;
      if (first < 0) first = index;
      last = index;
      eligible.push(levels[index] - reference[index]);
    }
    const enough = eligible.length >= 8 && frequencies[last] / frequencies[first] >= 2;
    const same = cache.levelCurve === curve && cache.smoothing === smoothing && cache.reference === reference && cache.epoch === frame.epoch && cache.referenceFrequencies === frequencies;
    if (!same) cache.levelReference = null;
    if (enough) {
      eligible.sort((a, b) => a - b);
      const median = eligible[Math.floor(eligible.length / 2)];
      const elapsed = Math.max(0, frame.timeMs - (cache.levelTime ?? frame.timeMs));
      cache.levelReference = cache.levelReference == null ? median :
        cache.levelReference + (median - cache.levelReference) * -Math.expm1(-elapsed / 3000);
    }
    cache.insufficient = !enough;
    cache.response = Float32Array.from(levels, (value, index) => enough && qualifies(qualified[index], index) &&
      Number.isFinite(reference[index]) ? value - cache.levelReference : NaN);
    Object.assign(cache, { levelFrame: frame, seconds: averageSeconds, signalFloor, levelCurve: curve,
      levels: measured, smoothing, reference, epoch: frame.epoch, levelTime: frame.timeMs, referenceFrequencies: frequencies });
  }
  return { reference, response: cache.response };
}

// On the RTA a target reads as FOH engineers expect it: relative to pink noise,
// so "Flat" is level in fractional-octave bands and falls 3 dB/octave in
// density and narrowband views. It is then moved to the measured level.
export function targetOverlay(frame, analysis, series, cache) {
  const curve = targetCurveFor(analysis.targetPreset, analysis.targetCurve);
  const { frequencies, levels, kind } = series ?? {};
  if (!curve || !frequencies || !levels) return null;
  if (cache.curve !== curve || cache.grid !== frequencies || cache.kind !== kind || cache.epoch !== frame.epoch) {
    const points = parseCurve(curve);
    const low = points[0][0], high = points.at(-1)[0];
    Object.assign(cache, { curve, grid: frequencies, kind, epoch: frame.epoch, level: null, time: null,
      shape: Array.from(frequencies, hz => hz >= low && hz <= high
        ? correctionAt(points, hz) - (kind === 'bands' ? 0 : 10 * Math.log10(hz / 1000)) : NaN) });
  }
  const { shape } = cache;
  const inside = i => frequencies[i] >= 100 && frequencies[i] <= 10000 && Number.isFinite(levels[i]) && levels[i] > -110;
  let peak = -Infinity;
  for (let i = 0; i < shape.length; i++) if (inside(i)) peak = Math.max(peak, levels[i] - shape[i]);
  const offsets = [];
  for (let i = 0; i < shape.length; i++) {
    const offset = levels[i] - shape[i];
    if (inside(i) && offset >= peak - 35) offsets.push(offset);
  }
  // With follow off the curve stays where it first landed.
  if (offsets.length >= 8 && (analysis.targetFollow !== false || cache.level == null)) {
    offsets.sort((a, b) => a - b);
    const median = offsets[Math.floor(offsets.length / 2)];
    const elapsed = Math.max(0, frame.timeMs - (cache.time ?? frame.timeMs));
    cache.level = cache.level == null ? median : cache.level + (median - cache.level) * -Math.expm1(-elapsed / 3000);
    cache.time = frame.timeMs;
  }
  return cache.level == null ? null : shape.map(value => value + cache.level + (analysis.targetOffset ?? 0));
}

// Warnings the operator closed. Shared so every RTA hides the same one.
const dismissed = new Set();
export const feedbackKey = ({ event, hz }) => event
  ? JSON.stringify([event.sessionId, event.segment, event.id, event.time]) : 'hz:' + hz.toFixed(1);
export function dismissFeedback(key) { dismissed.add(key); }

// A warning stays on screen for a while after its tone stops. The detector and
// its history see the unheld candidates. cache.expired lists the warnings that
// ran out on screen without the operator closing them.
export function holdFeedback(cache, frame, seconds) {
  if (cache.epoch !== frame.epoch || cache.time > frame.timeMs) cache.items = [];
  // Only a warning that was being watched can expire: not after a hidden or frozen panel.
  const watched = cache.epoch === frame.epoch && frame.timeMs - cache.time < 2000;
  cache.epoch = frame.epoch;
  cache.time = frame.timeMs;
  const same = (a, b) => Math.abs(Math.log2(a.hz / b.hz)) < 1 / 24;
  const previous = cache.items ?? [];
  const active = (frame.feedback ?? []).map(item => ({ ...item,
    event: item.event ?? previous.find(old => same(old, item))?.event, seen: frame.timeMs, held: false }));
  for (const item of active) dismissed.delete(feedbackKey(item));
  const gone = previous.filter(old => !dismissed.has(feedbackKey(old)) && !active.some(item => same(item, old)));
  const alive = old => frame.timeMs - old.seen <= seconds * 1000;
  cache.expired = watched ? gone.filter(old => !alive(old)) : [];
  cache.items = [...active, ...gone.filter(alive).map(old => ({ ...old, held: true }))].slice(0, 5);
  return cache.items;
}

export function levelHistory(frame, { metric, integration, seconds }) {
  const horizon = Number(seconds) * 1000;
  const start = frame.timeMs - horizon;
  return (frame.meterHistory ?? []).filter(point => point.timeMs >= start).map(point => ({
    position: (point.timeMs - start) / horizon,
    value: meterReading({ status: 'real', meters: point.meters, calibration: frame.calibration }, metric, integration)?.value ?? NaN,
  }));
}
