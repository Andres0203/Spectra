// Files contain additive corrections or a measured response, selected explicitly by the user.
const decimal = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i;
const MAX_BYTES = 32768;
const cell = value => value.trim().replace(/^"|"$/g, '');

export function parseCalibrationFile(name, text, convention = 'correction') {
  if (!/\.(cal|txt|csv)$/i.test(name) || new TextEncoder().encode(text).length > MAX_BYTES ||
      !['correction', 'response'].includes(convention)) {
    throw new RangeError('Usa un archivo CAL, TXT o CSV de hasta 32 KB.');
  }
  const points = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || /^[#*]/.test(line) ||
        (!points.length && /^(?:["']?(?:frequency|freq\b|frecuencia|hz\b|sens(?:itivity)?\s+factor|serial\b|mic\b)|"[^"]+"$)/i.test(line))) continue;
    const compact = line.replace(/\s*,\s*/g, ',');
    const fields = (line.includes(';') ? line.split(';') : /\s/.test(compact) ? line.split(/\s+/) : compact.split(',')).map(cell);
    const [hz, level] = fields.map(value => decimal.test(value) ? Number(value.replace(',', '.')) : NaN);
    if (fields.length !== 2 || !Number.isFinite(hz) || hz <= 0 || hz > 200000 ||
        !Number.isFinite(level) || Math.abs(level) > 60) {
      throw new Error('Fila ' + (index + 1) + ': se esperan Hz y dB (±60).');
    }
    points.push([hz, convention === 'response' ? -level : level]);
  }
  points.sort((a, b) => a[0] - b[0]);
  if (points.length < 2 || points.length > 2048 || points.some((point, index) => index && point[0] === points[index - 1][0])) {
    throw new RangeError('Se requieren de 2 a 2048 frecuencias distintas.');
  }
  return { name: name.slice(-100), text, convention, points };
}
