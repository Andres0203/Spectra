import { clamp, canvasGradient, colorAt } from './gradient.js';
import { absoluteLevel, frameLabels } from './providers.js';

const ticks = [20, 40, 80, 125, 250, 500, 1000, 2000, 4000, 8000, 16000, 20000];
export const logPosition = hz => Math.log(hz / 20) / Math.log(1000);
export const frequencyLabel = hz => hz < 1000 ? String(Math.round(hz)) : (hz / 1000).toPrecision(hz % 1000 ? 3 : 2).replace(/\.0$/, '') + 'k';

function polyline(ctx, values, x, y) {
  ctx.beginPath();
  let started = false;
  values.forEach((value, i) => {
    if (!Number.isFinite(value)) { started = false; return; }
    if (started) ctx.lineTo(x(i), y(value));
    else ctx.moveTo(x(i), y(value));
    started = true;
  });
}

function prepare(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  if (width < 2 || height < 2) return null;
  const ratio = Math.min(devicePixelRatio || 1, 2.5);
  const pw = Math.round(width * ratio), ph = Math.round(height * ratio);
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(pw / width, 0, 0, ph / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

const severityColors = { warn: '#FFD43B', high: '#FF7849', critical: '#FF4D4F' };
function markers(ctx, items, box, y, alpha) {
  const placed = [];
  ctx.globalAlpha = alpha;
  ctx.font = '10px "DM Mono", monospace';
  for (const { hz, level, severity } of items) {
    const x = box.x + logPosition(hz) * box.w;
    if (!Number.isFinite(x) || x < box.x || x > box.x + box.w) continue;
    const label = frequencyLabel(hz) + ' Hz';
    const width = ctx.measureText(label).width + 12;
    if (width > box.w) continue;
    const left = clamp(x < box.x + box.w / 2 ? x + 7 : x - width - 7, box.x, box.x + box.w - width);
    let top = box.y + 6;
    while (placed.some(rect => top < rect.top + 19 && top + 19 > rect.top && left < rect.right + 4 && left + width > rect.left - 4)) top += 20;
    if (top + 18 > box.y + box.h) continue;
    placed.push({ top, left, right: left + width });
    const color = severityColors[severity] ?? severityColors.warn;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y(level));
    ctx.lineTo(x, top + 9);
    ctx.lineTo(x < left ? left : left + width, top + 9);
    ctx.stroke();
    ctx.fillStyle = '#101820';
    ctx.fillRect(left, top, width, 17);
    ctx.strokeRect(left, top, width, 17);
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.fillText(label, left + 6, top + 12);
  }
  ctx.globalAlpha = 1;
}

function axes(ctx, box, theme, appearance, labels, y, frequency) {
  ctx.font = '10px "DM Mono", monospace';
  ctx.lineWidth = 1;
  ctx.strokeStyle = theme.grid;
  ctx.fillStyle = theme.muted;
  ctx.textAlign = 'right';
  for (const { value, text } of labels) {
    const at = y(value);
    if (appearance.grid) {
      ctx.beginPath(); ctx.moveTo(box.x, at); ctx.lineTo(box.x + box.w, at); ctx.stroke();
    }
    ctx.fillText(text, box.x - 7, at + 3);
  }
  if (!frequency) return;
  ctx.textAlign = 'center';
  const labelsToDraw = box.w < 420 ? ticks.filter((_, i) => i % 2 === 0) : ticks;
  let labelEdge = -Infinity;
  for (const hz of labelsToDraw) {
    const x = box.x + logPosition(hz) * box.w;
    if (appearance.grid) {
      ctx.beginPath(); ctx.moveTo(x, box.y); ctx.lineTo(x, box.y + box.h); ctx.stroke();
    }
    const label = frequencyLabel(hz);
    const half = ctx.measureText(label).width / 2;
    if (x - half > labelEdge + 4) {
      ctx.fillText(label, x, box.y + box.h + 16);
      labelEdge = x + half;
    }
  }
}

function heatmap(ctx, box, frame, appearance, seconds, cache) {
  const history = frame.history;
  if (!history?.length) return;
  const rows = Math.min(Math.round(Number(seconds) * 6), history.length, 360);
  const columns = history.at(-1).length;
  const step = Math.max(1, (Math.min(history.length, Number(seconds) * 6) - 1) / Math.max(1, rows - 1));
  const surface = cache.heat ??= document.createElement('canvas');
  if (surface.width !== columns || surface.height !== rows) { surface.width = columns; surface.height = rows; }
  const buffer = surface.getContext('2d');
  const heatKey = JSON.stringify([appearance.stops, appearance.interpolation, appearance.direction, appearance.fill, rows]);
  if (cache.heatHistory === history && cache.heatKey === heatKey) {
    ctx.drawImage(surface, box.x, box.y, box.w, box.h);
    return;
  }
  if (!cache.image || cache.image.height !== rows || cache.image.width !== columns) cache.image = buffer.createImageData(columns, rows);
  const image = cache.image;
  const signature = JSON.stringify(appearance.stops) + appearance.interpolation + appearance.direction;
  if (signature !== cache.colorsKey) {
    cache.colorsKey = signature;
    cache.colors = Array.from({ length: 128 }, (_, i) => {
      const hex = colorAt(appearance.stops, appearance.direction === 'solid' ? 0 : i / 127, appearance.interpolation);
      return [1, 3, 5].map(n => parseInt(hex.slice(n, n + 2), 16));
    });
  }
  const data = image.data;
  const orientation = appearance.direction;
  for (let y = 0; y < rows; y++) {
    const row = history[Math.max(0, history.length - 1 - Math.round(y * step))];
    for (let x = 0; x < columns; x++) {
      const intensity = clamp((row[x] + 72) / 68, 0, 1);
      const location = orientation === 'vertical' ? y / rows : orientation === 'diagonal' ? (x / columns + y / rows) / 2 : x / columns;
      const index = Math.round(clamp(intensity * .86 + location * .14, 0, 1) * 127);
      const color = cache.colors[index];
      const gain = intensity ** 1.65 * Math.min(1, .7 + appearance.fill);
      const offset = (y * columns + x) * 4;
      data[offset] = 4 + color[0] * gain;
      data[offset + 1] = 7 + color[1] * gain;
      data[offset + 2] = 13 + color[2] * gain;
      data[offset + 3] = 255;
    }
  }
  buffer.putImageData(image, 0, 0);
  cache.heatHistory = history;
  cache.heatKey = heatKey;
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(surface, box.x, box.y, box.w, box.h);
}

export function drawChart(canvas, module, frame, theme, cache) {
  const prepared = prepare(canvas);
  if (!prepared) return;
  const { ctx, width, height } = prepared;
  const { appearance, analysis } = module.config;
  const box = { x: 42, y: 13, w: Math.max(1, width - 61), h: Math.max(1, height - 37) };
  const { x, y, w, h } = box;
  const target = module.type === 'target';
  const waterfall = module.type === 'waterfall';
  const persistence = module.type === 'persistence';
  const spectrogram = module.type === 'spectrogram';
  const spl = module.type === 'history';
  const lower = spl ? analysis.lower : target ? -12 : -90;
  const upper = spl ? analysis.upper : target ? 12 : 0;
  const plotY = value => y + (upper - clamp(value, lower, upper)) / (upper - lower) * h;
  const plotX = i => x + logPosition(frame.frequencies[i]) * w;
  const drawable = frame.status === 'demo' || frame.status === 'real';
  ctx.fillStyle = theme.plot;
  ctx.fillRect(x, y, w, h);

  if (drawable && spectrogram) heatmap(ctx, box, frame, appearance, analysis.seconds, cache);
  const values = spectrogram ? [0, .25, .5, .75, 1] : target ? [-12, -6, 0, 6, 12] :
    spl ? Array.from({ length: 6 }, (_, i) => Math.round(lower + (upper - lower) * i / 5)) :
      [-90, -75, -60, -45, -30, -15, 0];
  axes(ctx, box, theme, appearance, values.map(value => ({ value, text: spectrogram ?
    (value === 0 ? 'Ahora' : '-' + Number(analysis.seconds) * value + 's') : String(value) })),
  spectrogram ? value => y + value * h : plotY, !spl);

  if (!drawable || !frame.frequencies || (spl && absoluteLevel(frame, analysis.metric, analysis.integration) === null)) {
    if (width > 118 && height > 65) {
      ctx.font = '13px Jost, sans-serif';
      ctx.fillStyle = theme.muted;
      ctx.textAlign = 'center';
      ctx.fillText(spl ? 'Sin datos SPL' : drawable ? 'Sin datos para este módulo' : frameLabels[frame.status], x + w / 2, y + h / 2);
    }
    return;
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.lineWidth = appearance.line;
  ctx.strokeStyle = canvasGradient(ctx, appearance, x, y, w, h);
  if (target && frame.reference?.length && frame.response?.length) {
    polyline(ctx, frame.reference, plotX, value => plotY(value + analysis.tolerance));
    for (let i = frame.reference.length - 1; i >= 0; i--) ctx.lineTo(plotX(i), plotY(frame.reference[i] - analysis.tolerance));
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.globalAlpha = appearance.fill * .5;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.setLineDash([4, 4]);
    polyline(ctx, frame.reference, plotX, plotY);
    ctx.stroke();
    ctx.setLineDash([]);
    polyline(ctx, frame.response, plotX, plotY);
    ctx.stroke();
  } else if ((waterfall || persistence) && frame.history?.length) {
    const count = waterfall ? 24 : 32;
    const stride = Math.max(1, Math.floor((persistence ? Math.min(frame.history.length, Number(analysis.seconds) * 6) : frame.history.length) / count));
    for (let i = count - 1; i >= 0; i--) {
      const trace = frame.history.at(-1 - i * stride);
      if (!trace) continue;
      ctx.globalAlpha = persistence ? .07 + appearance.fill * .2 : .2 + .45 * (1 - i / count);
      const lane = i / count;
      polyline(ctx, trace, j => waterfall ? x + lane * w * .28 + (plotX(j) - x) * .72 : plotX(j),
        value => waterfall ? y + h * .33 + (plotY(value) - y) * .58 - lane * h * .41 : plotY(value));
      if (waterfall && analysis.style !== 'Malla') {
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineTo(x + lane * w * .28 + w * .72, y + h * .96 - lane * h * .41);
        ctx.lineTo(x + lane * w * .28, y + h * .96 - lane * h * .41);
        ctx.closePath();
        if (analysis.style === 'Capas') ctx.globalAlpha *= .42;
        ctx.fill();
      }
      ctx.stroke();
    }
  } else if (module.type === 'rta' && frame.spectrum?.length) {
    polyline(ctx, frame.spectrum, plotX, plotY);
    ctx.stroke();
    ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath();
    ctx.globalAlpha = appearance.fill * .62;
    ctx.fillStyle = ctx.strokeStyle;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (analysis.feedback && frame.status === 'demo') markers(ctx, frame.feedback ?? [], box, plotY, appearance.markers);
  }
  ctx.restore();
}
