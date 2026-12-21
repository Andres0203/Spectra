import { clamp, colorAt } from './gradient.js';
import { bandAt } from './spectral-display.js';
import { averagedHistory, smoothLevels } from './spectrum.js';
import { demoMeterLevel } from './providers.js';

export function drawBands(ctx, box, { bands, levels, peaks }, analysis, plotY, logPosition, appearance) {
  if (!levels || !bands) return () => NaN;
  const x = hz => box.x + logPosition(hz) * box.w;
  const bottom = box.y + box.h;
  let previous = null;
  for (const [i, band] of bands.entries()) {
    const value = levels[i];
    if (!Number.isFinite(value)) { previous = null; continue; }
    const left = x(band.low), right = x(band.high), top = plotY(value);
    const centre = (left + right) / 2;
    ctx.fillStyle = ctx.strokeStyle;
    if (analysis.mode === 'bands') {
      const width = Math.max(1, right - left - 1);
      ctx.globalAlpha = appearance.fill;
      ctx.fillRect(left, top, width, bottom - top);
      ctx.globalAlpha = 1;
      ctx.fillRect(left, top, width, Math.min(appearance.line, bottom - top));
    } else if (previous) {
      ctx.setLineDash(band.resolved === false || !previous.resolved ? [2, 3] : []);
      ctx.beginPath();
      ctx.moveTo(previous.x, previous.y);
      ctx.lineTo(centre, top);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    previous = { x: centre, y: top, resolved: band.resolved !== false };
    if (band.resolved === false) {
      ctx.globalAlpha = .32;
      for (let mark = left + 1; mark < right; mark += 4) ctx.fillRect(mark, bottom - 3, 1, 3);
      ctx.globalAlpha = 1;
    }
    const peak = peaks?.[i];
    if (analysis.peakHold && Number.isFinite(peak)) ctx.fillRect(left, plotY(peak), Math.max(1, right - left - 1), 1);
  }
  return hz => levels[bandAt(bands, hz)];
}

export function drawDensity(ctx, box, frame, series, appearance, analysis, cache, lower = -90, upper = 0) {
  const columns = 96, rows = 58;
  const samples = Math.min(series.history?.length ?? 0, Math.ceil(Number(analysis.seconds) * 1000 / frame.historyStepMs));
  if (!samples) return;
  const signature = JSON.stringify([analysis.seconds, lower, upper, appearance.stops, appearance.direction, appearance.interpolation, appearance.fill]);
  if (cache.densitySignature !== signature || cache.densityHistory !== series.history) {
    const counts = new Uint16Array(columns * rows);
    const stride = Math.max(1, Math.ceil(samples / 90));
    const indices = Int32Array.from({ length: columns }, (_, column) => {
      const hz = 20 * 1000 ** ((column + .5) / columns);
      if (series.bands) return bandAt(series.bands, hz);
      const end = series.frequencies.at(-1);
      return hz > end ? -1 : Math.round(Math.log(hz / 20) / Math.log(end / 20) * (series.frequencies.length - 1));
    });
    for (let offset = 1; offset <= samples; offset += stride) {
      const trace = series.history.at(-offset);
      if (!trace) continue;
      for (let column = 0; column < columns; column++) {
        const db = trace[indices[column]];
        if (!Number.isFinite(db) || db < lower) continue;
        const row = Math.round(clamp((upper - db) / (upper - lower), 0, 1) * (rows - 1));
        counts[row * columns + column]++;
      }
    }
    const surface = cache.density ??= document.createElement('canvas');
    surface.width = columns;
    surface.height = rows;
    const context = surface.getContext('2d');
    const image = context.createImageData(columns, rows);
    const max = Math.max(1, ...counts);
    const colors = Array.from({ length: 64 }, (_, i) =>
      colorAt(appearance.stops, appearance.direction === 'solid' ? 0 : i / 63, appearance.interpolation));
    counts.forEach((count, i) => {
      if (!count) return;
      const value = Math.sqrt(count / max);
      const hex = colors[Math.round(value * 63)];
      image.data.set([1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16)), i * 4);
      image.data[i * 4 + 3] = Math.round(255 * value * Math.min(1, appearance.fill + .45));
    });
    context.putImageData(image, 0, 0);
    cache.densitySignature = signature;
    cache.densityHistory = series.history;
  }
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(cache.density, box.x, box.y, box.w, box.h);
}

export function diagnosticTrace(frame, analysis, cache) {
  if (!frame.history?.length) return [];
  const history = averagedHistory(frame.history, frame, analysis.averageSeconds, cache.average ??= {});
  const window = Math.min(history.length, Math.ceil(Number(analysis.seconds) * 1000 / frame.historyStepMs));
  if (cache.history === history && cache.mode === analysis.mode && cache.seconds === analysis.seconds &&
      cache.smoothing === analysis.smoothing && cache.frequencies === frame.frequencies) return cache.trace;
  if (cache.smoothing !== analysis.smoothing || cache.frequencies !== frame.frequencies) {
    cache.rows = new WeakMap();
    cache.frequencyAverage = {};
  }
  const smooth = row => {
    if (!cache.rows.has(row)) {
      const source = frame.psd ? Float32Array.from(row, (value, i) =>
        value > (frame.qualificationFloor?.(i) ?? -115) ? value : NaN) : row;
      const smoothed = smoothLevels(source, frame.frequencies, analysis.smoothing, cache.frequencyAverage);
      cache.rows.set(row, frame.psd && smoothed !== source
        ? Float32Array.from(smoothed, (value, i) => Number.isFinite(source[i]) ? value : NaN) : smoothed);
    }
    return cache.rows.get(row);
  };
  const latest = smooth(history.at(-1));
  if (analysis.mode === 'balance') {
    // The bars average the resulting spectrum's power within each displayed group.
    cache.trace = latest;
  } else if (analysis.mode === 'drift') {
    // Compare two spectra with identical settings rather than smoothing a dB delta.
    let baseline;
    for (let offset = window; offset > 1; offset--) {
      const row = history.at(-offset);
      if (Array.prototype.some.call(row, Number.isFinite)) {
        baseline = smooth(row);
        break;
      }
    }
    cache.trace = latest.map((value, index) => value - (baseline?.[index] ?? NaN));
  } else {
    const step = Math.max(1, Math.ceil(window / 48));
    const samples = [];
    for (let offset = 1; offset <= window; offset += step) samples.push(smooth(history.at(-offset)));
    // Stability is the standard deviation in dB of the conditioned spectra.
    cache.trace = frame.frequencies.map((_, index) => {
      let mean = 0, squares = 0, count = 0;
      for (const row of samples) {
        const value = row[index];
        if (!Number.isFinite(value)) continue;
        const delta = value - mean;
        mean += delta / ++count;
        squares += delta * (value - mean);
      }
      return count > 1 ? Math.sqrt(Math.max(0, squares / count)) : NaN;
    });
  }
  Object.assign(cache, { history, mode: analysis.mode, seconds: analysis.seconds,
    smoothing: analysis.smoothing, frequencies: frame.frequencies });
  return cache.trace;
}

const balanceGroups = [[20, 250, 'Graves'], [250, 2500, 'Medios'], [2500, 20000, 'Agudos']];

export function balanceLevels(frequencies, spectrum, bands) {
  return balanceGroups.map(([low, high]) => {
    let power = 0, bandwidth = 0;
    for (const [i, hz] of frequencies.entries()) {
      if (!Number.isFinite(spectrum[i])) continue;
      const left = bands?.[i].low ?? (i ? Math.sqrt(frequencies[i - 1] * hz) : hz);
      const right = bands?.[i].high ?? (i + 1 < frequencies.length ? Math.sqrt(hz * frequencies[i + 1]) : hz);
      const width = Math.max(0, Math.min(right, high) - Math.max(left, low));
      power += (bands ? width / (right - left) : width) * 10 ** (spectrum[i] / 10);
      bandwidth += width;
    }
    return bandwidth > 0 ? 10 * Math.log10(bands ? power : power / bandwidth) : NaN;
  });
}

export function diagnosticRange(mode, values, manual) {
  const finite = values.filter(Number.isFinite);
  const min = Math.min(...finite), max = Math.max(...finite);
  const defaults = { stability: [0, 8], balance: [-120, 0], drift: [-12, 12] }[mode];
  const step = mode === 'balance' ? 10 : 2;
  const range = manual ?? (!finite.length ? defaults : mode === 'drift'
    ? [-1, 1].map(sign => sign * Math.max(2, Math.ceil(Math.max(-min, max) / step) * step))
    : mode === 'stability' ? [0, Math.max(2, Math.ceil(max / step) * step)]
    : [Math.floor(min / step) * step, Math.max(Math.floor(min / step) * step + step, Math.ceil(max / step) * step)]);
  const outside = [min < range[0] ? min.toFixed(1) + ' dB ↓' : '', max > range[1] ? max.toFixed(1) + ' dB ↑' : ''].filter(Boolean);
  return { range, note: outside.length ? 'Fuera de escala · ' + outside.join(' · ') : '' };
}

export function drawBalance(ctx, box, levels, appearance, theme, lower, upper, unit) {
  ctx.font = '11px "DM Mono", monospace';
  ctx.textAlign = 'center';
  for (const [index, db] of levels.entries()) {
    if (!Number.isFinite(db)) continue;
    const height = clamp((db - lower) / (upper - lower), 0, 1) * Math.max(1, box.h - 32);
    const width = box.w / balanceGroups.length;
    const left = box.x + width * index + width * .23;
    const color = colorAt(appearance.stops, appearance.direction === 'solid' ? 0 : (index + .5) / 3, appearance.interpolation);
    ctx.fillStyle = color;
    ctx.globalAlpha = appearance.fill;
    ctx.fillRect(left, box.y + box.h - height - 16, width * .54, height);
    ctx.globalAlpha = 1;
    ctx.fillRect(left, box.y + box.h - height - 16, width * .54, Math.min(appearance.line, height));
    ctx.fillStyle = theme.muted;
    ctx.fillText(balanceGroups[index][2], left + width * .27, box.y + box.h - 3, width - 4);
    ctx.fillText(db.toFixed(1) + ' ' + unit, left + width * .27, box.y + box.h - height - 20, width - 4);
  }
}

export function demoHistory(frame, analysis) {
  const seconds = Number(analysis.seconds);
  return Array.from({ length: 121 }, (_, i) => demoMeterLevel(
    Math.floor(frame.timeMs / 125) / 8 - seconds * (120 - i) / 120, analysis.metric));
}
