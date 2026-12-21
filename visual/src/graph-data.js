import { correctionAt, parseCurve } from './dsp/spectra-calibration.mjs';
import { displaySpectrum, smoothLevels } from './spectrum.js';
import { meterReading } from './providers.js';
import { targetCurveFor } from './target-presets.js';

export function graphReference(module, frame) {
  if (frame.status !== 'real') return '';
  if (module.type === 'target' && !targetCurveFor(module.config.analysis.targetPreset, module.config.analysis.targetCurve)) {
    return 'Requiere una curva objetivo (Hz y dB) · Analysis';
  }
  if (module.type === 'spectrogram' && module.config.analysis.mode === 'difference' && !frame.spectralReference) {
    return 'Requiere un espectro de referencia del canal 1 · Analysis';
  }
  return '';
}

export function targetTraces(frame, curve, cache,
    { averageSeconds = 1, signalFloor = -78, smoothing = 'Off', smoothTarget = false, targetPreset } = {}) {
  curve = targetCurveFor(targetPreset, curve);
  if (frame.status === 'demo' && !curve) {
    return {
      reference: smoothLevels(frame.reference, frame.frequencies, smoothTarget ? smoothing : 'Off', cache.referenceAverage ??= {}),
      response: displaySpectrum({ ...frame, spectrum: frame.response }, { averageSeconds, smoothing }, cache.measured ??= {}),
    };
  }
  if (cache.curve !== curve || cache.targetFrequencies !== frame.frequencies) {
    const points = parseCurve(curve);
    const low = points[0][0], high = points.at(-1)[0];
    const levels = frame.frequencies.map(hz => hz >= low && hz <= high ? correctionAt(points, hz) : NaN);
    const peak = Math.max(...levels.filter(Number.isFinite));
    cache.target = levels.map(level => level - peak);
    cache.targetFrequencies = frame.frequencies;
    cache.curve = curve;
  }
  const reference = smoothLevels(cache.target, frame.frequencies, smoothTarget ? smoothing : 'Off', cache.referenceAverage ??= {});
  if (frame.status === 'demo') {
    return { reference,
      response: displaySpectrum({ ...frame, spectrum: frame.response }, { averageSeconds, smoothing }, cache.measured ??= {}) };
  }
  if (cache.levelFrame !== frame || cache.seconds !== averageSeconds || cache.signalFloor !== signalFloor ||
      cache.levelCurve !== curve || cache.smoothing !== smoothing || cache.reference !== reference) {
    const levels = displaySpectrum(frame.psd ? { ...frame, spectrum: frame.psd } : frame, { averageSeconds, smoothing }, cache.measured ??= {});
    // Qualify signal using the unsmoothed temporal trace. Interpolated neighbours
    // must not turn a narrow source or a silence floor into a broadband reference.
    const qualified = cache.measured.temporal;
    const peak = Math.max(...Array.from(qualified).filter((value, index) => Number.isFinite(reference[index]) && Number.isFinite(value)));
    // The stored qualification floor was calibrated to peak/bin. Convert it
    // to PSD for the same noise-floor threshold on the Hann display grid.
    const floor = frame.psd ? signalFloor - 10 * Math.log10(2 * frame.inputSpectrum.enbwHz) : signalFloor;
    const cutoff = Math.max(floor, peak - 35);
    const eligible = [];
    let first = -1, last = -1;
    for (let index = 0; index < levels.length; index++) {
      if (!(Number.isFinite(reference[index]) && qualified[index] >= cutoff)) continue;
      if (first < 0) first = index;
      last = index;
      eligible.push(levels[index] - reference[index]);
    }
    const enough = eligible.length >= 8 && frame.frequencies[last] / frame.frequencies[first] >= 2;
    const same = cache.levelCurve === curve && cache.smoothing === smoothing && cache.reference === reference && cache.epoch === frame.epoch && cache.referenceFrequencies === frame.frequencies;
    if (!same) cache.levelReference = null;
    if (enough) {
      eligible.sort((a, b) => a - b);
      const median = eligible[Math.floor(eligible.length / 2)];
      const elapsed = Math.max(0, frame.timeMs - (cache.levelTime ?? frame.timeMs));
      cache.levelReference = cache.levelReference == null ? median :
        cache.levelReference + (median - cache.levelReference) * -Math.expm1(-elapsed / 3000);
    }
    cache.insufficient = !enough;
    cache.response = Float32Array.from(levels, (value, index) => enough && qualified[index] >= cutoff &&
      Number.isFinite(reference[index]) ? value - cache.levelReference : NaN);
    Object.assign(cache, { levelFrame: frame, seconds: averageSeconds, signalFloor, levelCurve: curve,
      smoothing, reference, epoch: frame.epoch, levelTime: frame.timeMs, referenceFrequencies: frame.frequencies });
  }
  return { reference, response: cache.response };
}

export function levelHistory(frame, { metric, integration, seconds }) {
  const horizon = Number(seconds) * 1000;
  const start = frame.timeMs - horizon;
  return (frame.meterHistory ?? []).filter(point => point.timeMs >= start).map(point => ({
    position: (point.timeMs - start) / horizon,
    value: meterReading({ status: 'real', meters: point.meters, calibration: frame.calibration }, metric, integration)?.value ?? NaN,
  }));
}
