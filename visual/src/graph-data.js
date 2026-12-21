import { correctionAt, parseCurve } from './dsp/spectra-calibration.mjs';
import { meterReading } from './providers.js';

export function graphReference(module, frame) {
  if (frame.status !== 'real') return '';
  if (module.type === 'target' && !module.config.analysis.targetCurve) {
    return 'Requiere una curva objetivo (Hz y dB) · Analysis';
  }
  if (module.type === 'spectrogram' && module.config.analysis.mode === 'difference' && !frame.spectralReference) {
    return 'Requiere un espectro de referencia del canal 1 · Analysis';
  }
  return '';
}

export function targetTraces(frame, curve, cache) {
  if (frame.status === 'demo') return { reference: frame.reference, response: frame.response };
  if (cache.curve !== curve || cache.targetFrequencies !== frame.frequencies) {
    const points = parseCurve(curve);
    const low = points[0][0], high = points.at(-1)[0];
    const levels = frame.frequencies.map(hz => hz >= low && hz <= high ? correctionAt(points, hz) : NaN);
    const peak = Math.max(...levels.filter(Number.isFinite));
    cache.target = levels.map(level => level - peak);
    cache.targetFrequencies = frame.frequencies;
    cache.curve = curve;
  }
  const peak = Math.max(...frame.spectrum.filter((value, index) => Number.isFinite(cache.target[index]) && Number.isFinite(value)));
  return { reference: cache.target,
    response: frame.spectrum.map((value, index) => Number.isFinite(cache.target[index]) && peak > -120 ? value - peak : NaN),
  };
}

export function levelHistory(frame, { metric, integration, seconds }) {
  const horizon = Number(seconds) * 1000;
  const start = frame.timeMs - horizon;
  return (frame.meterHistory ?? []).filter(point => point.timeMs >= start).map(point => ({
    position: (point.timeMs - start) / horizon,
    value: meterReading({ status: 'real', meters: point.meters, calibration: frame.calibration }, metric, integration)?.value ?? NaN,
  }));
}
