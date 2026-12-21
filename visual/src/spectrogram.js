import { bandKey } from './live/bands.js';
import { bandMean, frequencyBands } from './catalog.js';
import { averagedHistory } from './spectrum.js';
import { demoFeedbackStrength } from './providers.js';
import { clamp, colorAt } from './gradient.js';

const logPosition = hz => Math.log(hz / 20) / Math.log(1000);

function samplingPlan(frequencies, width) {
  const centres = Array.from(frequencies, logPosition);
  const indices = new Int32Array(width).fill(-1), fractions = new Float32Array(width);
  let bin = 0;
  for (let x = 0; x < width; x++) {
    const position = x / Math.max(1, width - 1);
    if (position < centres[0] - 1e-8 || position > centres.at(-1) + 1e-8) continue;
    while (bin + 1 < centres.length - 1 && centres[bin + 1] < position) bin++;
    indices[x] = bin;
    fractions[x] = clamp((position - centres[bin]) / (centres[bin + 1] - centres[bin] || 1), 0, 1);
  }
  return { indices, fractions };
}

function ramp(appearance) {
  return Array.from({ length: 256 }, (_, i) => {
    const hex = colorAt(appearance.stops, appearance.direction === 'solid' ? 0 : (i / 255) ** .82, appearance.interpolation);
    const gain = Math.min(1, i / 38);
    return [1, 3, 5].map((start, channel) => Math.round([4, 8, 14][channel] * (1 - gain) +
      parseInt(hex.slice(start, start + 2), 16) * gain));
  });
}

function modeRow(row, frame, offset, cache, analysis) {
  if (cache.derived.has(row)) return cache.derived.get(row);
  let values = row;
  const { mode } = analysis;
  if (mode === 'bands') {
    values = new Float32Array(row.length);
    for (const band of cache.bands) values.fill(bandMean(row, band.start, band.end), band.start, band.end);
  } else if (mode === 'difference') {
    const reference = frame.status === 'real' ? frame.spectralReference : frame.demoBaseline;
    values = row.map((value, index) => value - reference[index]);
  } else if (mode === 'feedback') {
    if (frame.status === 'real') {
      const candidates = frame.feedbackHistory.at(-1 - offset) ?? [];
      values = frame.frequencies.map(hz => candidates.reduce((strength, candidate) => {
        const distance = Math.log2(hz / candidate.hz) * 48;
        return Math.max(strength, candidate.strength * Math.exp(-.5 * distance ** 2));
      }, 0));
    } else {
      const time = (frame.historyEndMs - offset * frame.historyStepMs) / 1000;
      values = frame.frequencies.map(hz => demoFeedbackStrength(hz, time));
    }
  }
  cache.derived.set(row, values);
  return values;
}

function writeRows(image, frame, cache, analysis, appearance, startRow = 0) {
  const { data, width, height } = image;
  const { indices, fractions } = cache.plan;
  const smooth = analysis.interpolation === 'smooth' && analysis.mode !== 'bands';
  const dimension = frame.frequencies.length;
  const { floor, ceiling, threshold } = analysis;
  const opacity = Math.min(1, .68 + appearance.fill);
  for (let y = 0; y < height; y++) {
    const offset = startRow + y;
    const raw = frame.history.at(-1 - offset);
    const row = raw ? cache.liveBands ? raw : modeRow(raw, frame, offset, cache, analysis) : null;
    for (let x = 0; x < width; x++) {
      let level;
      if (cache.liveBands) level = row?.[cache.bandPixels[x]];
      else if (row && indices[x] >= 0) {
        const left = indices[x], fraction = fractions[x];
        const next = Math.min(left + 1, dimension - 1);
        const a = row[left], b = row[next];
        level = smooth && Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * fraction : row[fraction < .5 ? left : next];
      }
      let intensity = Number.isFinite(level) && level >= threshold ? clamp((level - floor) / (ceiling - floor), 0, 1) : 0;
      if (Number.isFinite(level) && analysis.mode === 'difference') intensity = clamp((level + 12) / 24, 0, 1);
      if (Number.isFinite(level) && analysis.mode === 'feedback') intensity = level;
      if (cache.liveBands && cache.liveBands[cache.bandPixels[x]]?.resolved === false && x % 5 === 0) intensity *= .65;
      const color = cache.ramp[Math.round(clamp(intensity, 0, 1) * 255)];
      const p = (y * width + x) * 4;
      data[p] = color[0] * opacity;
      data[p + 1] = color[1] * opacity;
      data[p + 2] = color[2] * opacity;
      data[p + 3] = 255;
    }
  }
}

export function drawSpectrogram(ctx, box, frame, appearance, analysis, cache, now, theme) {
  const { frequencies } = frame;
  const isLiveBand = frame.status === 'real' && analysis.mode === 'bands';
  const liveBands = isLiveBand ? frame.bandGrids[analysis.bandWidth] : null;
  const history = isLiveBand ? frame.bandHistory[bandKey(analysis.bandWidth, analysis.averageSeconds)] :
    analysis.mode === 'feedback' ? frame.history :
      averagedHistory(frame.history, frame, analysis.averageSeconds, cache.average ??= {});
  if (history !== frame.history) frame = { ...frame, history };
  if (!history?.length || frequencies?.length < 2 || !frequencies) return;
  const step = frame.historyStepMs ?? 1000 / 6;
  const rows = Math.max(2, Math.min(1024, Math.ceil(Number(analysis.seconds) * 1000 / step)));
  const horizontal = analysis.mode === 'horizontal';
  const radial = analysis.mode === 'radial';
  const width = Math.max(2, Math.min(radial ? 360 : 1440, Math.ceil((horizontal ? box.h : box.w) * ctx.getTransform().a)));
  const key = JSON.stringify([width, rows, appearance.stops, appearance.direction, appearance.interpolation, appearance.fill, analysis]);
  const surface = cache.surface ??= document.createElement('canvas');
  const buffer = surface.getContext('2d', { alpha: false });
  const reset = key !== cache.key || frequencies !== cache.frequencies || liveBands !== cache.liveBands ||
    analysis.mode === 'difference' && cache.reference !== frame.spectralReference;
  if (reset) {
    surface.width = width;
    surface.height = rows;
    cache.plan = samplingPlan(frequencies, width);
    cache.liveBands = liveBands;
    if (liveBands) {
      let index = 0;
      cache.bandPixels = Int32Array.from({ length: width }, (_, x) => {
        const hz = 20 * 1000 ** (x / (width - 1));
        while (index + 1 < liveBands.length && liveBands[index].high < hz) index++;
        return liveBands[index].high >= hz ? index : -1;
      });
    } else if (analysis.mode === 'bands') cache.bands = frequencyBands(frequencies, Number(analysis.bandWidth));
    cache.derived = new WeakMap();
    cache.ramp = ramp(appearance);
    cache.key = key;
    cache.frequencies = frequencies;
    cache.reference = frame.spectralReference;
    cache.line = buffer.createImageData(width, 1);
  }
  if (reset || history !== cache.history) {
    const index = frame.historyIndex ?? Math.round(frame.historyEndMs / step);
    const advance = index - cache.index;
    const append = !reset && cache.epoch === frame.epoch && advance > 0 && advance < rows &&
      history.at(-1 - advance) === cache.history?.at(-1);
    if (append) {
      // Keep the raster circular. Missing capture slots and skipped paint ticks
      // need only their new rows, without copying the canvas into itself.
      for (let offset = advance - 1; offset >= 0; offset--) {
        cache.head = (cache.head + rows - 1) % rows;
        writeRows(cache.line, frame, cache, analysis, appearance, offset);
        buffer.putImageData(cache.line, 0, cache.head);
      }
    } else {
      const raster = buffer.createImageData(width, rows);
      writeRows(raster, frame, cache, analysis, appearance);
      buffer.putImageData(raster, 0, 0);
      cache.head = 0;
    }
    cache.history = history;
    cache.index = index;
    cache.epoch = frame.epoch;
  }

  if (radial) {
    drawRadial(ctx, box, surface, cache, reset, appearance, theme);
    drawLegend(ctx, box, cache.ramp);
    return;
  }
  ctx.save();
  const view = horizontal ? { x: 0, y: 0, w: box.h, h: box.w } : box;
  if (horizontal) {
    ctx.translate(box.x + box.w, box.y + box.h);
    ctx.transform(0, -1, -1, 0, 0, 0);
  }
  const rowHeight = view.h / rows;
  const scroll = Number.isFinite(now - frame.historyEndMs) ? clamp((now - frame.historyEndMs) / step, 0, 1) * rowHeight : 0;
  ctx.beginPath();
  ctx.rect(view.x, view.y, view.w, view.h);
  ctx.clip();
  ctx.imageSmoothingEnabled = analysis.interpolation === 'smooth' && analysis.mode !== 'bands';
  if (scroll > 0) ctx.drawImage(surface, 0, cache.head, width, 1, view.x, view.y, view.w, scroll);
  const firstRows = rows - cache.head;
  const firstHeight = firstRows * rowHeight;
  ctx.drawImage(surface, 0, cache.head, width, firstRows, view.x, view.y + scroll, view.w, firstHeight);
  if (cache.head > 0) {
    ctx.drawImage(surface, 0, 0, width, cache.head, view.x, view.y + scroll + firstHeight, view.w, view.h - firstHeight);
  }
  ctx.restore();

  drawLegend(ctx, box, cache.ramp);
}

function drawLegend(ctx, box, colors) {
  const left = box.x + box.w + 5;
  const legend = ctx.createLinearGradient(left, box.y + box.h, left, box.y);
  colors.forEach((rgb, index) => {
    if (index % 17 === 0) legend.addColorStop(index / 255, 'rgb(' + rgb.join(' ') + ')');
  });
  ctx.fillStyle = legend;
  ctx.fillRect(left, box.y, 5, box.h);
}


function drawRadial(ctx, box, source, cache, reset, appearance, theme) {
  const size = Math.min(box.w, box.h), pixels = Math.max(2, Math.min(252, Math.round(size)));
  const ring = cache.ring ??= document.createElement('canvas');
  const radialContext = ring.getContext('2d');
  if (pixels !== ring.width || pixels !== ring.height || reset) {
    ring.width = ring.height = pixels;
    cache.projection = new Int32Array(pixels * pixels).fill(-1);
    cache.projection.forEach((_, index, projection) => {
      const x = (index % pixels + .5) / pixels - .5;
      const y = (Math.floor(index / pixels) + .5) / pixels - .5;
      const radius = Math.hypot(x, y);
      if (radius < .12 || radius >= .49) return;
      const angle = (Math.atan2(x, -y) / (2 * Math.PI) + 1) % 1;
      const row = Math.min(source.height - 1, Math.floor((.49 - radius) / .37 * source.height));
      projection[index] = (row * source.width + Math.floor(angle * source.width)) * 4;
    });
    cache.ringImage = radialContext.createImageData(pixels, pixels);
    cache.ringHistory = null;
  }
  if (cache.ringHistory !== cache.history) {
    const data = source.getContext('2d').getImageData(0, 0, source.width, source.height).data;
    const output = cache.ringImage.data;
    cache.projection.forEach((offset, index) => {
      if (offset < 0) return;
      const pixel = index * 4;
      const actual = (offset + cache.head * source.width * 4) % data.length;
      output[pixel] = data[actual];
      output[pixel + 1] = data[actual + 1];
      output[pixel + 2] = data[actual + 2];
      output[pixel + 3] = 255;
    });
    radialContext.putImageData(cache.ringImage, 0, 0);
    cache.ringHistory = cache.history;
  }
  ctx.imageSmoothingEnabled = true;
  const x = box.x + box.w / 2, y = box.y + box.h / 2;
  ctx.drawImage(ring, x - size / 2, y - size / 2, size, size);
  if (!appearance.grid || size < 80) return;
  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 1;
  for (const fraction of [.12, .24, .36, .49]) {
    ctx.beginPath();
    ctx.arc(x, y, size * fraction, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.fillStyle = theme.muted;
  ctx.font = '10px "DM Mono", monospace';
  ctx.textAlign = 'center';
  for (const [frequency, label] of [[20, '20'], [100, '100'], [1000, '1k'], [10000, '10k']]) {
    const angle = logPosition(frequency) * 2 * Math.PI;
    const px = clamp(x + Math.sin(angle) * size * .43, box.x + 12, box.x + box.w - 12);
    ctx.fillText(label, px, y - Math.cos(angle) * size * .43 + 3);
  }
}
