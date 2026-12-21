import { bandMean, frequencyBands } from './catalog.js';
import { clamp, colorAt } from './gradient.js';
import { averageLevels } from './spectrum.js';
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
  if (analysis.mode === 'drift') {
    const previous = frame.history.at(-Math.min(frame.history.length, Math.ceil(Number(analysis.seconds) * 1000 / frame.historyStepMs)));
    return frame.spectrum.map((value, index) => value - previous[index]);
  }
  if (cache.history === frame.history && cache.seconds === analysis.seconds) return cache.trace;
  const count = Math.min(frame.history.length, Math.ceil(Number(analysis.seconds) * 1000 / frame.historyStepMs));
  const step = Math.max(1, Math.ceil(count / 48));
  const samples = [];
  for (let offset = 1; offset <= count; offset += step) samples.push(frame.history.at(-offset));
  cache.history = frame.history;
  cache.seconds = analysis.seconds;
  cache.trace = frame.frequencies.map((_, index) => {
    let sum = 0, squares = 0, count = 0;
    for (const row of samples) {
      const value = row[index];
      if (!Number.isFinite(value)) continue;
      sum += value;
      squares += value ** 2;
      count++;
    }
    return count ? Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2)) : NaN;
  });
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
