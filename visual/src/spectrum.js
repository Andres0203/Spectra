// Display-only transforms. Providers supply ordered frequency centres in Hz and
// immutable magnitude levels in dBFS. The original frame stays available to detectors.
export const octaveSmoothing = ['Off', '1/48', '1/24', '1/12', '1/6', '1/3'];

function smoothingKernel(frequencies, width) {
  const log = Array.from(frequencies, hz => Math.log2(hz));
  const sigma = width / 2.355;
  let left = 0, right = 0;
  return log.map((center, index) => {
    while (left < index && center - log[left] > sigma * 3) left++;
    while (right + 1 < log.length && log[right + 1] - center <= sigma * 3) right++;
    const weights = [];
    for (let i = left; i <= right; i++) {
      // Weight by the width in log frequency so non-uniform bin grids work too.
      const previous = log[Math.max(i - 1, 0)], next = log[Math.min(i + 1, log.length - 1)];
      const bin = (next - previous) / 2 || 1;
      weights.push(bin * Math.exp(-.5 * ((log[i] - center) / sigma) ** 2));
    }
    return { left, weights };
  });
}

export function displaySpectrum(frame, analysis, cache) {
  const raw = frame.spectrum;
  const { smoothing, averaging } = analysis;
  if (cache.frequencies !== frame.frequencies || cache.smoothing !== smoothing || cache.averaging !== averaging) {
    cache.frequencies = frame.frequencies;
    cache.smoothing = smoothing;
    cache.averaging = averaging;
    cache.kernel = smoothing === 'Off' ? null : smoothingKernel(frame.frequencies, 1 / Number(smoothing.slice(2)));
    cache.frame = null;
  }
  if (cache.frame === frame) return cache.levels;
  const previous = cache.frame;
  const previousPower = cache.power;
  const rawPower = raw.map(value => Number.isFinite(value) ? 10 ** (value / 10) : NaN);
  const powers = cache.kernel ? cache.kernel.map(({ left, weights }, index) => {
    if (!Number.isFinite(raw[index])) return NaN;
    let weighted = 0, total = 0;
    weights.forEach((weight, i) => {
      const power = rawPower[left + i];
      if (!Number.isFinite(power)) return;
      weighted += weight * power;
      total += weight;
    });
    return total ? weighted / total : NaN;
  }) : rawPower;
  const delta = frame.timeMs - previous?.timeMs;
  // A 12 Hz reference keeps saved averaging values meaningful across providers.
  const alpha = previous && averaging > 1 && delta > 0 ? -Math.expm1(-delta / (averaging * 1000 / 12)) : 1;
  cache.power = powers.map((power, i) => Number.isFinite(previousPower?.[i]) && alpha < 1
    ? previousPower[i] + alpha * (power - previousPower[i]) : power);
  cache.frame = frame;
  cache.levels = smoothing === 'Off' && averaging === 1 ? raw
    : cache.power.map(power => Number.isFinite(power) ? 10 * Math.log10(Math.max(power, Number.MIN_VALUE)) : NaN);
  return cache.levels;
}

// Hermite segments with limited tangents. Control points stay within the
// vertical interval of each segment and their slopes preserve monotonicity.
export function traceSpectrum(ctx, values, x, y, curve) {
  ctx.beginPath();
  let prior = -1;
  const slope = (a, b) => (y(values[b]) - y(values[a])) / (x(b) - x(a));
  const tangent = (a, b) => a * b > 0 ? 2 * a * b / (a + b) : 0;
  values.forEach((value, i) => {
    if (!Number.isFinite(value)) { prior = -1; return; }
    const px = x(i), py = y(value);
    if (prior < 0) ctx.moveTo(px, py);
    else if (!curve) ctx.lineTo(px, py);
    else {
      const ox = x(prior), oy = y(values[prior]), dx = (px - ox) / 3;
      const current = slope(prior, i);
      const before = Number.isFinite(values[prior - 1]) ? tangent(slope(prior - 1, prior), current) : current;
      const after = Number.isFinite(values[i + 1]) ? tangent(current, slope(i, i + 1)) : current;
      ctx.bezierCurveTo(ox + dx, oy + before * dx, px - dx, py - after * dx, px, py);
    }
    prior = i;
  });
}
