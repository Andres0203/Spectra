export const modes = {
  rta: [['band-curve', 'RTA continuo · potencia por bandas'], ['bands', 'RTA por bandas'],
    ['continuous', 'RTA continuo · Narrowband (pico/bin)'], ['psd', 'RTA · densidad de potencia']],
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
