export const frequencies = Array.from({ length: 200 }, (_, i) => 20 * 1000 ** (i / 199));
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
    const detail = 3 * Math.sin(index * 1.34 + time * 2) + 2 * Math.sin(index * .53 - time * 3);
    return Math.max(-90, Math.min(-3, envelope + harmonic + detail + 3 * Math.sin(x * 34 - time)));
  });
}

export function createDemoProvider() {
  let last = -1, history = [], frame;
  return {
    sample(now) {
      const tick = Math.floor(now / 83);
      if (tick === last) return frame;
      if (last < 0 || tick - last > 6) {
        history = Array.from({ length: 360 }, (_, index) => spectrum((tick - (359 - index) * 2) / 12));
      } else if (Math.floor(tick / 2) !== Math.floor(last / 2)) {
        history = [...history.slice(-359), spectrum(tick / 12)];
      }
      last = tick;
      const bins = spectrum(tick / 12);
      const reference = frequencies.map(hz => 5 / (1 + (hz / 120) ** 2) - 4 * Math.max(0, Math.log10(hz / 1200)));
      const response = frequencies.map((_, index) => reference[index] + 1.7 * Math.sin(index * .055 + tick / 50) +
        .7 * Math.sin(index * .18 - tick / 33) + .4 * Math.sin(index * .61));
      frame = { status: 'demo', id: tick, frequencies, spectrum: bins, reference, response,
        history, calibration: { status: 'unavailable' },
        feedback: [{ hz: 248, level: -19, severity: 'warn' }, { hz: 1960, level: -11, severity: 'critical' },
          { hz: 6320, level: -25, severity: 'high' }],
      };
      return frame;
    },
  };
}
