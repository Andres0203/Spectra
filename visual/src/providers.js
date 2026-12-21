import { metrics } from './registry.js';
export const frequencies = Array.from({ length: 512 }, (_, i) => 20 * 1000 ** (i / 511));
export const frameLabels = { none: 'Sin señal', demo: 'Demo · datos sintéticos', real: 'Captura real', invalid: 'Señal inválida' };
const empty = Object.freeze({ status: 'none', id: 0 });
export const noSignal = { sample: () => empty };

export function sourceFrame(frame) {
  if (!frame || !Object.hasOwn(frameLabels, frame.status)) return empty;
  return frame;
}

export function absoluteLevel(frame, metric, integration) {
  if (frame.status !== 'real' || frame.calibration?.status !== 'valid') return null;
  const level = frame.levels?.[metric];
  if (!level || level.unit !== 'dBSPL' || !Number.isFinite(level.value)) return null;
  if (metric.endsWith('eq') && level.integration !== integration) return null;
  return level.value;
}

const bell = (x, center, width) => Math.exp(-((x - center) ** 2) / width);

function spectrum(time) {
  return frequencies.map((hz, index) => {
    const x = index / (frequencies.length - 1);
    const envelope = -51 + 22 * bell(x, .22, .038) + 14 * bell(x, .53, .06) - 18 * x ** 4;
    const harmonic = [1, 2, 3, 4, 5, 7, 8, 11].reduce((sum, n) =>
      sum + (18 - n * .7) * bell(Math.log2(hz / (n * (105 + 4 * Math.sin(time * .22)))), 0, .0015), 0);
    const detail = 2.2 * Math.sin(x * 210 + time * 2) + 1.5 * Math.sin(x * 91 - time * 3);
    return Math.max(-90, Math.min(-3, envelope + harmonic + detail + 3 * Math.sin(x * 34 - time)));
  });
}

const demoPeaks = [
  { hz: 248, level: -19, severity: 'warn' }, { hz: 1960, level: -11, severity: 'critical' },
  { hz: 6320, level: -25, severity: 'high' },
];

// This is an illustrative event score, independent of the demo spectrum.
export function demoFeedbackStrength(hz, seconds) {
  return demoPeaks.reduce((value, peak, index) => Math.max(value,
    bell(Math.log2(hz / peak.hz), 0, .006 + index * .002) *
    (.24 + .76 * Math.max(0, Math.sin(seconds * (.45 + index * .11) + index)) ** 2)), 0);
}

export const demoMeterLevel = (seconds, metric = '') =>
  -22 + 3.1 * Math.sin(seconds * 1.2 + metric.length * .22) + 1.3 * Math.sin(seconds * 3.1);

export function createDemoProvider() {
  const demoBaseline = spectrum(0);
  const period = 1000 / 24, historyStepMs = 1000 / 12;
  let last = -1, history = [], frame;
  return {
    sample(now) {
      const tick = Math.floor(now / period);
      if (tick === last) return frame;
      const row = Math.floor(tick / 2);
      const previousRow = Math.floor(last / 2);
      if (last < 0 || row - previousRow > 12) {
        history = Array.from({ length: 360 }, (_, index) => spectrum((row - (359 - index)) / 12));
      } else if (row > previousRow) {
        const additions = Array.from({ length: row - previousRow }, (_, i) => spectrum((previousRow + i + 1) / 12));
        history = [...history, ...additions].slice(-720);
      }
      last = tick;
      const bins = tick % 2 === 0 ? history.at(-1) : spectrum(tick / 24);
      const reference = frequencies.map(hz => 5 / (1 + (hz / 120) ** 2) - 4 * Math.max(0, Math.log10(hz / 1200)));
      const response = frequencies.map((_, index) => reference[index] + 1.7 * Math.sin(index * .022 + tick / 100) +
        .7 * Math.sin(index * .07 - tick / 66) + .4 * Math.sin(index * .24));
      frame = { status: 'demo', id: tick, frequencies, spectrum: bins, reference, response,
        history, historyStepMs, historyEndMs: row * historyStepMs, timeMs: tick * period, calibration: { status: 'unavailable' },
        demoBaseline,
        feedback: demoPeaks.map(peak => ({ ...peak, level: peak.level + 3 * Math.sin(tick / 100) })),
      };
      return frame;
    },
  };
}

// The engine reports relative energy even without a matching input profile.
export function meterReading(frame, metric, integration) {
  if (frame.status !== 'real') return null;
  const definition = metrics[metric];
  const result = definition && frame.meters?.[definition.weighting];
  if (!result) return null;
  const rolling = definition.integration && integration !== 'session'
    ? result.rolling.find(item => Math.abs(item.seconds - Number(integration)) < .005) : null;
  const value = definition.integration ? (integration === 'session' ? result.leq : rolling?.level) : result[definition.reading];
  if (!Number.isFinite(value)) return null;
  const warming = Boolean(rolling && !rolling.ready);
  const { status, offset, lower, upper, metric: verifiedMetric } = frame.calibration ?? {};
  const relative = result.unit === 'dBFS';
  const hasOffset = Number.isFinite(offset) && (status === 'estimated' || status === 'valid');
  const calibrated = relative && hasOffset ? value + offset : value;
  const unit = relative && !hasOffset ? 'dBFS' :
    status === 'valid' && metric === verifiedMetric && calibrated >= lower && calibrated <= upper && !warming
      ? 'dB SPL validado' : 'dB SPL estimado';
  return { value: calibrated, unit, warming };

}
