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
  const { smoothing = 'Off' } = analysis;
  if (cache.frequencies !== frame.frequencies) {
    cache.frequencies = frame.frequencies;
    cache.frame = null;
    cache.average = {};
  }
  const seconds = analysis.averageSeconds ?? (analysis.averaging > 1 ? analysis.averaging / 12 : 0);
  if (cache.frame !== frame || cache.seconds !== seconds) {
    cache.temporal = averageLevels(raw, seconds, frame.timeMs, frame.epoch, cache.average ??= {});
  }
  cache.frame = frame;
  cache.seconds = seconds;
  return smoothLevels(cache.temporal, frame.frequencies, smoothing, cache.frequencyAverage ??= {});
}

export function smoothLevels(levels, frequencies, smoothing = 'Off', cache = {}) {
  if (smoothing === 'Off') return levels;
  if (cache.frequencies !== frequencies || cache.smoothing !== smoothing) {
    cache.frequencies = frequencies;
    cache.smoothing = smoothing;
    cache.kernel = smoothingKernel(frequencies, 1 / Number(smoothing.slice(2)));
    cache.input = null;
  }
  if (cache.input === levels) return cache.result;
  const power = Float64Array.from(levels, value => value === -Infinity ? 0 : Number.isFinite(value) ? 10 ** (value / 10) : NaN);
  cache.result = cache.kernel.map(({ left, weights }, index) => {
    if (Number.isNaN(power[index])) return NaN;
    let weighted = 0, total = 0;
    weights.forEach((weight, i) => {
      const value = power[left + i];
      if (!Number.isFinite(value)) return;
      weighted += weight * value;
      total += weight;
    });
    return total ? 10 * Math.log10(weighted / total) : NaN;
  });
  cache.input = levels;
  return cache.result;
}


export function averageLevels(levels, seconds, time, epoch, cache) {
  const delta = time - cache.time;
  const previous = cache.seconds === seconds && cache.epoch === epoch && delta > 0 ? cache.power : null;
  const alpha = previous && seconds > 0 ? -Math.expm1(-delta / (seconds * 1000)) : 1;
  cache.time = time;
  cache.seconds = seconds;
  cache.epoch = epoch;
  if (!seconds) { cache.power = null; return levels; }
  cache.power = Float64Array.from(levels, (level, index) => {
    if (level === -Infinity) return Number.isFinite(previous?.[index]) ? previous[index] * (1 - alpha) : 0;
    if (!Number.isFinite(level)) return NaN;
    const power = 10 ** (level / 10);
    return Number.isFinite(previous?.[index]) ? previous[index] + alpha * (power - previous[index]) : power;
  });
  return Float64Array.from(cache.power, power => 10 * Math.log10(power));
}

export function averagedHistory(rows, frame, seconds, cache) {
  if (!seconds || !rows?.length) return rows;
  const index = frame.historyIndex ?? Math.round(frame.historyEndMs / frame.historyStepMs);
  if (cache.rows === rows && cache.seconds === seconds && cache.epoch === frame.epoch) return cache.result;
  const advance = index - cache.index;
  const append = cache.seconds === seconds && cache.epoch === frame.epoch && advance > 0 && advance < rows.length &&
    rows.at(-1 - advance) === cache.rows?.at(-1);
  if (!append) cache.levels = {};
  const start = append ? rows.length - advance : 0;
  const added = rows.slice(start).map((row, offset) => Float32Array.from(averageLevels(row, seconds,
    (index - rows.length + 1 + start + offset) * frame.historyStepMs, frame.epoch, cache.levels)));
  cache.result = append ? [...cache.result, ...added].slice(-rows.length) : added;
  Object.assign(cache, { rows, seconds, index, epoch: frame.epoch });
  return cache.result;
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
