export const modes = {
  rta: [['band-curve', 'RTA continuo · potencia por bandas'], ['bands', 'RTA por bandas'],
    ['continuous', 'RTA continuo · pico/bin'], ['psd', 'RTA · densidad de potencia']],
  target: [['curve', 'Target Curve'], ['deviation', 'Target Deviation']],
  spectrogram: [
    ['vertical', 'Espectrograma vertical'], ['horizontal', 'Espectrograma horizontal'],
    ['bands', 'Espectrograma por bandas'], ['difference', 'Espectrograma diferencial'],
    ['radial', 'Espectrograma radial'], ['feedback', 'Feedback Heatmap'],
  ],
  persistence: [['traces', 'Persistencia espectral'], ['density', 'Densidad espectral']],
  diagnostics: [['stability', 'Spectral Stability'], ['balance', 'Spectral Balance'], ['drift', 'Spectral Drift']],
};
export const headers = [['auto', 'Automático'], ['compact', 'Compacto'], ['hidden', 'Oculto']];
export const bandWidths = [['3', '1/3 de octava'], ['6', '1/6 de octava'], ['12', '1/12 de octava'], ['24', '1/24 de octava'], ['48', '1/48 de octava']];
export const modeName = (type, key) => modes[type]?.find(([id]) => id === key)?.[1];

export function frequencyBands(frequencies, divisions) {
  const ratio = 2 ** (1 / divisions);
  const bands = [];
  let cursor = 0;
  for (let low = 20; low < 20000 && cursor < frequencies.length; low *= ratio) {
    const high = Math.min(20000, low * ratio);
    const start = cursor;
    while (cursor < frequencies.length && (frequencies[cursor] < high || high >= 20000)) cursor++;
    if (cursor > start) bands.push({ low, high, start, end: cursor });
  }
  return bands;
}

// Logarithmic bars show the mean power of the bins in each illustrative band.
export function bandMean(values, start, end) {
  let power = 0, count = 0;
  for (let i = start; i < end; i++) {
    if (!Number.isFinite(values[i])) continue;
    power += 10 ** (values[i] / 10);
    count++;
  }
  return count ? 10 * Math.log10(power / count) : NaN;
}
