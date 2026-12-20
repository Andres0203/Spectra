import { clamp, colorAt } from './gradient.js';

const logPosition = hz => Math.log(hz / 20) / Math.log(1000);

function samplingPlan(frequencies, width) {
  const centres = Array.from(frequencies, logPosition);
  const indices = new Uint32Array(width), fractions = new Float32Array(width);
  let bin = 0;
  for (let x = 0; x < width; x++) {
    const position = x / Math.max(1, width - 1);
    while (bin + 1 < centres.length - 1 && centres[bin + 1] < position) bin++;
    indices[x] = bin;
    fractions[x] = clamp((position - centres[bin]) / (centres[bin + 1] - centres[bin] || 1), 0, 1);
  }
  return { indices, fractions };
}

function ramp(appearance) {
  return Array.from({ length: 256 }, (_, i) => {
    const hex = colorAt(appearance.stops, appearance.direction === 'solid' ? 0 : (i / 255) ** 1.28, appearance.interpolation);
    const gain = Math.min(1, i / 38);
    return [1, 3, 5].map((start, channel) => Math.round([4, 8, 14][channel] * (1 - gain) +
      parseInt(hex.slice(start, start + 2), 16) * gain));
  });
}

function writeRows(image, history, dimension, cache, analysis, appearance) {
  const { data, width, height } = image;
  const { indices, fractions } = cache.plan;
  const smooth = analysis.interpolation === 'smooth';
  const { floor, ceiling, threshold } = analysis;
  const opacity = Math.min(1, .68 + appearance.fill);
  for (let y = 0; y < height; y++) {
    const row = history.at(-1 - y);
    for (let x = 0; x < width; x++) {
      let level;
      if (row) {
        const left = indices[x], fraction = fractions[x];
        const next = Math.min(left + 1, dimension - 1);
        const a = row[left], b = row[next];
        level = smooth && Number.isFinite(a) && Number.isFinite(b) ? a + (b - a) * fraction : row[fraction < .5 ? left : next];
      }
      const intensity = Number.isFinite(level) && level >= threshold ? clamp((level - floor) / (ceiling - floor), 0, 1) : 0;
      const color = cache.ramp[Math.round(intensity * 255)];
      const p = (y * width + x) * 4;
      data[p] = color[0] * opacity;
      data[p + 1] = color[1] * opacity;
      data[p + 2] = color[2] * opacity;
      data[p + 3] = 255;
    }
  }
}

export function drawSpectrogram(ctx, box, frame, appearance, analysis, cache, now) {
  const { history, frequencies } = frame;
  if (!history?.length || frequencies?.length < 2 || !frequencies) return;
  const step = frame.historyStepMs ?? 1000 / 6;
  const rows = Math.max(2, Math.min(1024, Math.ceil(Number(analysis.seconds) * 1000 / step)));
  const width = Math.max(2, Math.min(1440, Math.ceil(box.w * ctx.getTransform().a)));
  const key = JSON.stringify([width, rows, appearance.stops, appearance.direction, appearance.interpolation, appearance.fill, analysis]);
  const surface = cache.surface ??= document.createElement('canvas');
  const buffer = surface.getContext('2d', { alpha: false });
  const reset = key !== cache.key || frequencies !== cache.frequencies;
  if (reset) {
    surface.width = width;
    surface.height = rows;
    cache.plan = samplingPlan(frequencies, width);
    cache.ramp = ramp(appearance);
    cache.key = key;
    cache.frequencies = frequencies;
    cache.line = buffer.createImageData(width, 1);
  }
  if (reset || history !== cache.history) {
    const shifted = !reset && history.at(-2) === cache.history?.at(-1);
    if (shifted) {
      buffer.drawImage(surface, 0, 0, width, rows - 1, 0, 1, width, rows - 1);
      writeRows(cache.line, history, frequencies.length, cache, analysis, appearance);
      buffer.putImageData(cache.line, 0, 0);
    } else {
      const raster = buffer.createImageData(width, rows);
      writeRows(raster, history, frequencies.length, cache, analysis, appearance);
      buffer.putImageData(raster, 0, 0);
    }
    cache.history = history;
  }

  const rowHeight = box.h / rows;
  const scroll = Number.isFinite(now - frame.historyEndMs) ? clamp((now - frame.historyEndMs) / step, 0, 1) * rowHeight : 0;
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.imageSmoothingEnabled = analysis.interpolation === 'smooth';
  if (scroll > 0) ctx.drawImage(surface, 0, 0, width, 1, box.x, box.y, box.w, scroll);
  ctx.drawImage(surface, box.x, box.y + scroll, box.w, box.h);
  ctx.restore();

  const left = box.x + box.w + 5;
  const legend = ctx.createLinearGradient(left, box.y + box.h, left, box.y);
  cache.ramp.forEach((rgb, index) => {
    if (index % 17 === 0) legend.addColorStop(index / 255, 'rgb(' + rgb.join(' ') + ')');
  });
  ctx.fillStyle = legend;
  ctx.fillRect(left, box.y, 5, box.h);
}
