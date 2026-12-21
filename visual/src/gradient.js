export const palettes = {
  Spectral: ['#9B45EE', '#3659F5', '#00BFEF', '#21D6B0', '#BCE83F', '#FFD43B', '#FF7849'],
  Smaart: ['#171333', '#253882', '#3185BC', '#2CAA72', '#E2DC43', '#EF7A20', '#D63133'],
  Ice: ['#253567', '#00BFEF', '#D8F7FF'],
  Heat: ['#34155E', '#D32769', '#FF7849', '#FFD43B'],
};

export const paletteStops = name => {
  const colors = palettes[name] ?? palettes.Spectral;
  return colors.map((color, i) => ({ color, position: i / (colors.length - 1) }));
};

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const number = (value, fallback, min, max) =>
  typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;

export function normalizeStops(stops) {
  const valid = Array.isArray(stops) ? stops.filter(stop => stop && /^#[\da-f]{6}$/i.test(stop.color) &&
    typeof stop.position === 'number' && Number.isFinite(stop.position)).slice(0, 16) : [];
  return valid.length >= 2
    ? valid.map(({ color, position }) => ({ color, position: clamp(position, 0, 1) })).sort((a, b) => a.position - b.position)
    : paletteStops('Spectral');
}

export function colorAt(stops, position, interpolation) {
  const end = stops.findIndex(stop => stop.position > position);
  if (end === -1) return stops.at(-1).color;
  if (end === 0 || interpolation === 'stepped') return stops[Math.max(0, end - 1)].color;
  const a = stops[end - 1], b = stops[end];
  const mix = (position - a.position) / (b.position - a.position);
  const rgb = [1, 3, 5].map(i => {
    const x = parseInt(a.color.slice(i, i + 2), 16), y = parseInt(b.color.slice(i, i + 2), 16);
    return Math.round(x + (y - x) * mix).toString(16).padStart(2, '0');
  });
  return '#' + rgb.join('');
}

export function canvasGradient(ctx, appearance, x, y, w, h) {
  const { stops, direction, interpolation } = appearance;
  if (direction === 'solid') return stops[0].color;
  const gradient = ctx.createLinearGradient(x, y, x + (direction === 'vertical' ? 0 : w),
    y + (direction === 'horizontal' ? 0 : h));
  stops.forEach((stop, i) => {
    if (interpolation === 'stepped' && i > 0) gradient.addColorStop(stop.position, stops[i - 1].color);
    gradient.addColorStop(stop.position, stop.color);
  });
  return gradient;
}

export function cssGradient({ stops, direction, interpolation }) {
  if (direction === 'solid') return stops[0].color;
  const angle = { horizontal: '90deg', vertical: '180deg', diagonal: '135deg' }[direction];
  const colors = stops.flatMap((stop, i) => [
    ...(interpolation === 'stepped' && i ? [stops[i - 1].color + ' ' + stop.position * 100 + '%'] : []),
    stop.color + ' ' + stop.position * 100 + '%',
  ]);
  return 'linear-gradient(' + angle + ', ' + colors.join(', ') + ')';
}
