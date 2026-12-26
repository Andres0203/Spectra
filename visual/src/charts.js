import { bandAt, displayShift, representation, spectralSeries, spectrumUnit } from './spectral-display.js';
import { balanceLevels, diagnosticRange, diagnosticTrace, drawBalance, drawBands, drawDensity, demoHistory } from './variants.js';
import { clamp, canvasGradient } from './gradient.js';
import { feedbackKey, graphReference, holdFeedback, levelHistory, targetOverlay, targetTraces } from './graph-data.js';
import { frameLabels } from './providers.js';
import { displaySpectrum, traceSpectrum } from './spectrum.js';
import { drawSpectrogram } from './spectrogram.js';

const ticks = [20, 40, 80, 125, 250, 500, 1000, 2000, 4000, 8000, 16000, 20000];
// Ticks follow the shifted range, so labels always state the real level.
export function levelTicks(lower, upper, step = 15) {
  const ticks = [];
  for (let value = Math.ceil(lower / step) * step; value <= upper + 1e-9; value += step) ticks.push(value);
  return ticks;
}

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
  if (!alpha) return placed;
  ctx.globalAlpha = alpha;
  ctx.font = '12px "DM Mono", monospace';
  for (const { hz, level, severity, event, held } of items) {
    const x = box.x + logPosition(hz) * box.w;
    if (!Number.isFinite(x) || x < box.x || x > box.x + box.w) continue;
    const label = frequencyLabel(hz) + ' Hz' + (held ? '   ✕' : '');
    const width = ctx.measureText(label).width + 12;
    if (width > box.w) continue;
    const left = clamp(x < box.x + box.w / 2 ? x + 7 : x - width - 7, box.x, box.x + box.w - width);
    let top = box.y + 6;
    while (placed.some(rect => top < rect.top + 19 && top + 19 > rect.top && left < rect.right + 4 && left + width > rect.left - 4)) top += 20;
    if (top + 18 > box.y + box.h) continue;
    placed.push({ top, left, right: left + width, event, held, key: feedbackKey({ event, hz }) });
    const color = severityColors[severity] ?? severityColors.warn;
    // A held warning is dashed and dimmed: the tone is no longer detected.
    ctx.globalAlpha = held ? alpha * .65 : alpha;
    ctx.setLineDash(held ? [3, 3] : []);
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
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  return placed;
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

export function chartBox(width, height) {
  return { x: 42, y: 13, w: Math.max(1, width - 89), h: Math.max(1, height - 37) };
}

export function drawChart(canvas, module, frame, theme, cache, now) {
  cache.feedbackTargets = [];
  cache.feedbackShown = [];
  cache.feedbackExpired = [];
  const prepared = prepare(canvas);
  if (!prepared) return;
  const { ctx, width, height } = prepared;
  const { appearance, analysis } = module.config;
  const box = chartBox(width, height);
  const { x, y, w, h } = box;
  const target = module.type === 'target';
  const waterfall = module.type === 'waterfall';
  const persistence = module.type === 'persistence';
  const spectrogram = module.type === 'spectrogram';
  const spl = module.type === 'history';
  const diagnostic = module.type === 'diagnostics';
  const demo = frame.status === 'demo';
  const horizontal = spectrogram && analysis.mode === 'horizontal';
  const radial = spectrogram && analysis.mode === 'radial';
  const balance = diagnostic && analysis.mode === 'balance';
  const stability = diagnostic && analysis.mode === 'stability';
  const relative = spl && frame.status === 'real' && !Number.isFinite(frame.calibration?.offset);
  const drawable = (demo || frame.status === 'real') && !graphReference(module, frame);
  const kind = representation(module.type, analysis);
  const series = drawable && kind && !spectrogram ? spectralSeries(frame, module.type, analysis, cache.series ??= {}) : null;
  const frequencies = series?.frequencies ?? frame.frequencies;
  const { bands } = series ?? {};
  const qualificationFloor = index => -115 + (bands ? 10 * Math.log10(bands[index].high - bands[index].low) :
    kind === 'narrowband' ? 10 * Math.log10(2 * frame.inputSpectrum.enbwHz) : 0);
  const diagnosticTraceValues = diagnostic && series ? diagnosticTrace({ ...frame, history: series.history, frequencies,
    qualificationFloor }, { ...analysis, averageSeconds: 0, smoothing: 'Off' }, cache.diagnostic ??= {}) : [];
  const diagnosticValues = balance && frequencies ? balanceLevels(frequencies, diagnosticTraceValues, bands) : diagnosticTraceValues;
  const shift = displayShift(module.type, analysis, frame);
  const autoRange = diagnostic && analysis.rangeMode === 'auto'
    ? diagnosticRange(analysis.mode, diagnosticValues).range : null;
  const manualRange = diagnostic && analysis.rangeMode === 'manual' ? [analysis.minimum, analysis.maximum] : null;
  const limits = diagnostic ? diagnosticRange(analysis.mode, diagnosticValues,
    (manualRange ?? autoRange)?.map(value => value + shift)) : null;
  cache.diagnosticInsufficient = diagnostic && frame.status === 'real' && !diagnosticValues.some(Number.isFinite);
  cache.rangeNote = limits?.note ?? '';
  const baseLower = spl ? (demo ? -35 : relative ? -90 : analysis.lower) : stability ? 0 : target || diagnostic ? -12 : -90;
  const baseUpper = spl ? (demo ? -10 : relative ? 0 : analysis.upper) : stability ? 8 : target || diagnostic ? 12 : 0;
  const lower = limits?.range[0] ?? (analysis.minimum ?? baseLower) + shift;
  const upper = limits?.range[1] ?? (analysis.maximum ?? baseUpper) + shift;
  const plotY = value => y + (upper - clamp(value, lower, upper)) / (upper - lower) * h;
  const spectrumY = value => y + (upper - Math.min(value, upper)) / (upper - lower) * h;
  const plotX = i => x + logPosition(frequencies[i]) * w;
  const requiresReference = graphReference(module, frame);
  const spectrumHistory = series?.history;
  ctx.fillStyle = theme.plot;
  ctx.fillRect(x, y, w, h);

  let probed = null;
  if (drawable && spectrogram) drawSpectrogram(ctx, box, frame, appearance, analysis, cache, now, theme);
  if (drawable && persistence && analysis.mode === 'density' && spectrumHistory?.length) {
    drawDensity(ctx, box, frame, series, appearance, analysis, cache, lower, upper);
  }

  if (!radial) {
    const values = horizontal ? [20, 63, 250, 1000, 4000, 16000] :
      spectrogram ? [0, .25, .5, .75, 1] :
          diagnostic || spl || analysis.minimum !== undefined ? Array.from({ length: 6 }, (_, i) => Math.round(lower + (upper - lower) * i / 5)) :
            levelTicks(lower, upper);
    const axis = horizontal ? value => y + (1 - logPosition(value)) * h :
      spectrogram ? value => y + value * h : plotY;
    axes(ctx, box, theme, appearance, values.map(value => ({ value, text: horizontal ? frequencyLabel(value) :
      spectrogram ? (value === 0 ? 'Ahora' : '-' + Number(analysis.seconds) * value + 's') : String(value) })),
    axis, !spl && !horizontal && !balance);
  }
  if (horizontal || spl) {
    ctx.font = '10px "DM Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = theme.muted;
    for (const ratio of [0, .25, .5, .75, 1]) {
      ctx.fillText(ratio === 1 ? 'Ahora' : '-' + Number(analysis.seconds) * (1 - ratio) + 's', x + ratio * w, y + h + 16);
    }
  }

  if (!drawable || !frame.frequencies) {
    if (!requiresReference && width > 118 && height > 65) {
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
  if (spl && demo) {
    polyline(ctx, demoHistory(frame, analysis), index => x + index / 120 * w, plotY);
    ctx.stroke();
  } else if (spl) {
    const points = levelHistory(frame, analysis);
    polyline(ctx, points.map(point => point.value), index => x + points[index].position * w, plotY);
    ctx.stroke();
  } else if (diagnostic && diagnosticValues.some(Number.isFinite)) {
    if (balance) drawBalance(ctx, box, diagnosticValues, appearance, theme, lower, upper, demo ? 'dB' : bands ? 'dBFS' : spectrumUnit(kind));
    else {
      polyline(ctx, diagnosticValues, plotX, plotY);
      ctx.stroke();
    }
  } else if (target) {
    const traces = targetTraces(frame, analysis.targetCurve, cache, analysis, series);
    const deviation = analysis.mode === 'deviation';
    const reference = deviation ? traces.reference.map(value => Number.isFinite(value) ? 0 : NaN) : traces.reference;
    const response = deviation ? traces.response.map((value, i) => value - traces.reference[i]) : traces.response;
    polyline(ctx, reference, plotX, value => plotY(value + analysis.tolerance));
    for (let i = reference.length - 1; i >= 0; i--) {
      if (Number.isFinite(reference[i])) ctx.lineTo(plotX(i), plotY(reference[i] - analysis.tolerance));
    }
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.globalAlpha = appearance.fill * .5;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.setLineDash([4, 4]);
    polyline(ctx, reference, plotX, plotY);
    ctx.stroke();
    ctx.setLineDash([]);
    polyline(ctx, response, plotX, plotY);
    ctx.stroke();
    probed = { rows: [['medido', response, 'dB'], ['objetivo', reference, 'dB']] };
  } else if ((waterfall || (persistence && analysis.mode !== 'density')) && spectrumHistory?.length) {
    const count = waterfall ? 24 : 32;
    const stride = Math.max(1, Math.floor((persistence ? Math.min(spectrumHistory.length, Math.ceil(Number(analysis.seconds) * 1000 / frame.historyStepMs)) : spectrumHistory.length) / count));
    for (let i = count - 1; i >= 0; i--) {
      const trace = spectrumHistory.at(-1 - i * stride);
      if (!trace) continue;
      ctx.globalAlpha = persistence ? .07 + appearance.fill * .2 : .2 + .45 * (1 - i / count);
      const lane = i / count;
      const traceX = j => waterfall ? x + lane * w * .28 + (plotX(j) - x) * .72 : plotX(j);
      const traceY = value => waterfall ? y + h * .33 + (spectrumY(value) - y) * .58 - lane * h * .41 : spectrumY(value);
      if (waterfall) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, Math.max(0, traceY(lower) - y));
        ctx.clip();
      }
      polyline(ctx, trace, traceX, traceY);
      if (waterfall && analysis.style !== 'Malla' && trace.every(Number.isFinite)) {
        const alpha = ctx.globalAlpha;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineTo(traceX(trace.length - 1), traceY(lower));
        ctx.lineTo(traceX(0), traceY(lower));
        ctx.closePath();
        if (analysis.style === 'Capas') ctx.globalAlpha *= .42;
        ctx.fill();
        ctx.globalAlpha = alpha;
        polyline(ctx, trace, traceX, traceY);
      }
      ctx.stroke();
      if (waterfall) ctx.restore();
    }
  } else if (module.type === 'rta' && frame.spectrum?.length) {
    const data = series.levels;
    const traces = cache.rta ??= {};
    const trace = bands ? null : displaySpectrum(frame, analysis, traces[kind] ??= {}, data);
    let bandLevel;
    if (bands) bandLevel = drawBands(ctx, box, series, analysis, plotY, logPosition, appearance);
    else {
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      traceSpectrum(ctx, trace, plotX, spectrumY, analysis.interpolation === 'curve');
      ctx.stroke();
      if (trace.every(Number.isFinite)) {
        ctx.lineTo(plotX(trace.length - 1), y + h);
        ctx.lineTo(plotX(0), y + h);
        ctx.closePath();
        ctx.globalAlpha = appearance.fill * .62;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
    if (analysis.peakHold && !bands && data) {
      if (cache.peakMode !== analysis.mode || cache.peakEpoch !== frame.epoch || cache.peakTime > frame.timeMs || cache.peakFrequencies !== frame.frequencies) {
        cache.peakMode = analysis.mode;
        cache.peakEpoch = frame.epoch;
        cache.peakFrequencies = frame.frequencies;
        cache.peak = null;
      }
      cache.peakTime = frame.timeMs;
      cache.peak = Array.from(data, (value, index) => Number.isFinite(cache.peak?.[index]) ?
        Math.max(value, cache.peak[index]) : value);
      ctx.globalAlpha = .5;
      polyline(ctx, cache.peak, plotX, spectrumY);
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else cache.peak = null;
    const overlay = analysis.targetPreset && analysis.targetPreset !== 'Off'
      ? targetOverlay(frame, analysis, series, cache.overlay ??= {}) : null;
    if (overlay) {
      ctx.save();
      const range = Number(analysis.targetRange);
      if (range > 0) {
        ctx.fillStyle = '#a7b0b8';
        ctx.globalAlpha = .16;
        ctx.beginPath();
        const inside = overlay.map((value, i) => [value, i]).filter(([value]) => Number.isFinite(value));
        inside.forEach(([value, i]) => ctx.lineTo(plotX(i), spectrumY(value + range)));
        inside.reverse().forEach(([value, i]) => ctx.lineTo(plotX(i), spectrumY(value - range)));
        ctx.closePath();
        ctx.fill();
      }
      ctx.strokeStyle = '#a7b0b8';
      ctx.globalAlpha = .55;
      ctx.lineWidth = Math.max(4, appearance.line * 3);
      polyline(ctx, overlay, plotX, spectrumY);
      ctx.stroke();
      ctx.restore();
    }
    probed = { rows: [['', bands ? series.levels : trace, demo ? 'dB relativos' : spectrumUnit(kind)],
      ['objetivo', overlay, 'dB']] };
    if (analysis.feedback) {
      cache.feedbackShown = holdFeedback(cache.hold ??= {}, frame, Number(analysis.feedbackHold));
      cache.feedbackExpired = cache.hold.expired;
      const candidates = cache.feedbackShown.map(item => {
        const bin = Math.round(logPosition(item.hz) * (frame.frequencies.length - 1));
        const level = bandLevel?.(item.hz) ?? trace?.[bin];
        return { ...item, level: Number.isFinite(level) ? level : lower };
      });
      cache.feedbackTargets = markers(ctx, candidates, box, plotY, appearance.markers);
    }
  }
  if (bands && module.type !== 'rta' && !balance) {
    ctx.strokeStyle = theme.muted;
    ctx.globalAlpha = .5;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const band of bands) {
      if (band.resolved) continue;
      const left = x + logPosition(band.low) * w;
      const right = x + logPosition(band.high) * w;
      for (let mark = left; mark < right; mark += 4) {
        ctx.moveTo(mark, y + h - 1);
        ctx.lineTo(Math.min(mark + 3, right), y + h - 4);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
  if (cache.probe && !balance && !spl) {
    probed ??= diagnostic ? { rows: [['', diagnosticValues, 'dB']] } : { rows: [] };
    if (waterfall || persistence) probed = { rows: [['', spectrumHistory?.at(-1) ?? series.levels, demo ? 'dB relativos' : spectrumUnit(kind)]] };
    drawProbe(ctx, box, cache.probe, { frame, analysis, frequencies, bands, probed, cache, theme,
      horizontal, radial, spectrogram, waterfall });
  }
}

export const probeFrequency = hz => hz < 1000 ? Math.round(hz) + ' Hz' : (hz / 1000).toFixed(2) + ' kHz';

function nearest(frequencies, hz) {
  let best = 0;
  for (let i = 1; i < frequencies.length; i++) {
    if (Math.abs(Math.log(frequencies[i] / hz)) < Math.abs(Math.log(frequencies[best] / hz))) best = i;
  }
  return best;
}

// Reads the graph under the finger: the frequency there and the level drawn at it.
function drawProbe(ctx, box, probe, view) {
  const { x, y, w, h } = box;
  const { frame, analysis, bands, probed, horizontal, radial, spectrogram, waterfall } = view;
  let { frequencies, rows } = { frequencies: view.frequencies, rows: probed.rows };
  const px = clamp(probe.x, x, x + w), py = clamp(probe.y, y, y + h);
  let position = horizontal ? (y + h - py) / h : (px - x) / (waterfall ? w * .72 : w);
  if (radial) position = (Math.atan2(px - (x + w / 2), (y + h / 2) - py) / (2 * Math.PI) + 1) % 1;
  const hz = 20 * 1000 ** clamp(position, 0, 1);
  let when = '';
  if (spectrogram && !radial && analysis.mode !== 'feedback' && analysis.mode !== 'difference') {
    const series = spectralSeries(frame, 'spectrogram', analysis, view.cache.series ??= {});
    const ago = Number(analysis.seconds) * (horizontal ? (x + w - px) / w : (py - y) / h);
    const row = series.history?.at(-1 - Math.round(ago * 1000 / (frame.historyStepMs ?? 1000 / 6)));
    frequencies = series.frequencies;
    rows = [['', row, frame.status === 'demo' ? 'dB relativos' : spectrumUnit(series.kind)]];
    when = ' · -' + ago.toFixed(1) + ' s';
  }
  const seriesBands = spectrogram ? (view.cache.series?.key?.startsWith('bands') ? view.cache.bands : null) : bands;
  const band = seriesBands ? bandAt(seriesBands, hz) : -1;
  const index = band >= 0 ? band : frequencies ? nearest(frequencies, hz) : -1;
  const lines = [probeFrequency(band >= 0 ? Math.sqrt(seriesBands[band].low * seriesBands[band].high) : hz) + when];
  for (const [name, values, unit] of rows) {
    const value = values?.[index];
    if (Number.isFinite(value)) lines.push((name && name + ' ') + value.toFixed(1) + ' ' + unit);
  }
  ctx.save();
  ctx.strokeStyle = view.theme.muted;
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (radial) { ctx.moveTo(x + w / 2, y + h / 2); ctx.lineTo(px, py); }
  else if (horizontal) { ctx.moveTo(x, py); ctx.lineTo(x + w, py); }
  else { ctx.moveTo(px, y); ctx.lineTo(px, y + h); }
  ctx.stroke();
  ctx.font = '600 15px "DM Mono", monospace';
  ctx.textAlign = 'left';
  const width = Math.max(...lines.map(line => ctx.measureText(line).width)) + 18;
  const height = lines.length * 20 + 10;
  const left = clamp(px - width / 2, x, Math.max(x, x + w - width));
  // Keep the reading away from the finger that is pointing.
  const top = py - y > height + 40 ? y + 4 : Math.max(y, y + h - height - 4);
  ctx.fillStyle = '#101820';
  ctx.fillRect(left, top, width, height);
  ctx.strokeRect(left, top, width, height);
  ctx.fillStyle = '#f2f5f7';
  lines.forEach((line, i) => ctx.fillText(line, left + 9, top + 20 + i * 20));
  ctx.restore();
}
