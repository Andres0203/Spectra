// Reusable display targets in dB, relative to the nominal midband.
const frequencies = [20, 40, 80, 160, 315, 630, 1250, 2500, 5000, 10000, 20000];
const levels = {
  Flat:        [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'FOH Neutral': [2, 3, 3, 2, 1, 0, 0, -1, -2, -4, -6],
  'FOH Warm':    [3, 5, 5, 4, 2, 1, 0, -1, -3, -5, -8],
  'Live Punch':  [0, 3, 6, 3, 0, 0, 0, 1, 0, -2, -5],
  Speech:        [-12, -9, -6, -3, 0, 0, 1, 2, 0, -4, -8],
};

export const targetPresets = [...Object.keys(levels), 'Custom'];
export function targetCurveFor(preset, custom) {
  return Object.hasOwn(levels, preset) ? frequencies.map((hz, i) => hz + ' ' + levels[preset][i]).join('\n') : custom;
}
