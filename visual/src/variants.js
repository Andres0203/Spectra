import { bandMean, frequencyBands } from './catalog.js';
import { clamp, colorAt } from './gradient.js';
import { averageLevels, averagedHistory, smoothLevels } from './spectrum.js';
import { demoMeterLevel } from './providers.js';

export function drawBands(ctx, box, frame, trace, analysis, plotY, logPosition, appearance, cache) {
  const key = analysis.bandWidth;
  const measured = frame.bands?.[key];
  if (!measured && (frame.frequencies !== cache.bandFrequencies || key !== cache.bandWidth)) {
    cache.bandFrequencies = frame.frequencies;
    cache.bandWidth = key;
    cache.bands = frequencyBands(frame.frequencies, Number(key));
  }
  if (cache.measuredWidth !== key || cache.measuredGrid !== frame.frequencies || cache.measuredEpoch !== frame.epoch) {
    cache.measuredWidth = key;
    cache.measuredGrid = frame.frequencies;
    cache.measuredEpoch = frame.epoch;
    cache.bandAverage = {};
    cache.bandFrame = null;
    cache.bandPeaks = null;
  }
  if (measured && (cache.bandFrame !== frame || cache.bandSeconds !== analysis.averageSeconds || cache.bandHold !== analysis.peakHold)) {
    const levels = measured.map(band => band.dbfs);
    cache.bandLevels = averageLevels(levels, analysis.averageSeconds, frame.timeMs, frame.epoch, cache.bandAverage);
    cache.bandPeaks = analysis.peakHold ? levels.map((level, i) => Math.max(level, cache.bandPeaks?.[i] ?? -Infinity)) : null;
    cache.bandFrame = frame;
    cache.bandSeconds = analysis.averageSeconds;
    cache.bandHold = analysis.peakHold;
  }
  for (const [index, band] of (measured ?? cache.bands).entries()) {
    const level = measured ? cache.bandLevels[index] : bandMean(trace, band.start, band.end);
    if (!Number.isFinite(level)) continue;
    const left = box.x + logPosition(band.low) * box.w;
    const width = Math.max(1, (logPosition(band.high) - logPosition(band.low)) * box.w - 2);
    const top = plotY(level), bottom = box.y + box.h;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.globalAlpha = appearance.fill;
    ctx.fillRect(left, top, width, bottom - top);
    ctx.globalAlpha = 1;
    ctx.fillRect(left, top, width, Math.min(appearance.line, bottom - top));
    if (measured && Number.isFinite(cache.bandPeaks?.[index])) {
      ctx.fillRect(left, plotY(cache.bandPeaks[index]), width, 1);
    }
  }
}

export function drawDensity(ctx, box, frame, appearance, analysis, cache, lower = -90, upper = 0) {
  const columns = 96, rows = 58;
  const samples = Math.min(frame.history?.length ?? 0, Math.ceil(Number(analysis.seconds) * 1000 / frame.historyStepMs));
  if (!samples) return;
  const signature = JSON.stringify([analysis.seconds, lower, upper, appearance.stops, appearance.direction, appearance.interpolation, appearance.fill]);
  if (cache.densitySignature !== signature || cache.densityHistory !== frame.history) {
    const counts = new Uint16Array(columns * rows);
    const stride = Math.max(1, Math.ceil(samples / 90));
    for (let offset = 1; offset <= samples; offset += stride) {
      const trace = frame.history.at(-offset);
      for (let column = 0; column < columns; column++) {
        const db = trace[Math.round(column / (columns - 1) * (trace.length - 1))];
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
    cache.densityHistory = frame.history;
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
      cache.rows.set(row, smoothLevels(row, frame.frequencies, analysis.smoothing, cache.frequencyAverage));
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

export function drawBalance(ctx, box, frame, appearance, theme) {
  const groups = [[20, 250, 'Graves'], [250, 2500, 'Medios'], [2500, 20001, 'Agudos']];
  ctx.font = '11px "DM Mono", monospace';
  ctx.textAlign = 'center';
  for (const [index, [low, high, label]] of groups.entries()) {
    const from = frame.frequencies.findIndex(hz => hz >= low);
    if (from < 0) continue;
    const end = frame.frequencies.findIndex(hz => hz >= high);
    const db = bandMean(frame.spectrum, from, end < 0 ? frame.frequencies.length : end);
    if (!Number.isFinite(db)) continue;
    const height = clamp((db + 90) / 90, 0, 1) * Math.max(1, box.h - 26);
    const width = box.w / groups.length;
    const left = box.x + width * index + width * .23;
    const color = colorAt(appearance.stops, appearance.direction === 'solid' ? 0 : (index + .5) / 3, appearance.interpolation);
    ctx.fillStyle = color;
    ctx.globalAlpha = appearance.fill;
    ctx.fillRect(left, box.y + box.h - height - 20, width * .54, height);
    ctx.globalAlpha = 1;
    ctx.fillRect(left, box.y + box.h - height - 20, width * .54, Math.min(appearance.line, height));
    ctx.fillStyle = theme.muted;
    ctx.fillText(label, left + width * .27, box.y + box.h - 5, width - 4);
    ctx.fillText(db.toFixed(1) + ' dBFS', left + width * .27, box.y + box.h - height - 24, width - 4);
  }
}

export function demoHistory(frame, analysis) {
  const seconds = Number(analysis.seconds);
  return Array.from({ length: 121 }, (_, i) => demoMeterLevel(
    Math.floor(frame.timeMs / 125) / 8 - seconds * (120 - i) / 120, analysis.metric));
}
