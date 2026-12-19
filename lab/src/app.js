import { Capture, devices } from './capture.js';
import { digitalSuite } from './digital.js';
import { Result, criteria, statuses, csvFiles } from './result.js';

const byId = id => document.getElementById(id);
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const software = { version: '0.1.0', commit: null, revisionState: 'unknown' };
const metadata = () => ({
  ...Object.fromEntries([...new FormData(byId('metadata'))].map(([key, value]) => [key, value.trim() || null])),
  viewportOrientation: matchMedia('(orientation: portrait)').matches ? 'vertical' : 'horizontal',
  standaloneReported: standalone, userAgent: navigator.userAgent, secureContext: isSecureContext,
});
if (standalone) byId('metadata').elements.mode.value = 'PWA';
const result = new Result({ sessionId: crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-'),
  software, environment: metadata() });
void fetch('./revision.json', { cache: 'no-store' }).then(async response => {
  if (!response.ok) return;
  const revision = await response.json();
  if (/^[0-9a-f]{40}$/.test(revision.commit) && ['clean', 'dirty'].includes(revision.revisionState)) {
    Object.assign(software, revision);
  }
}).catch(() => {}).finally(() => {
  byId('revision').textContent = software.commit
    ? 'Commit ' + software.commit + (software.revisionState === 'dirty' ? ' · copia con cambios locales' : '')
    : 'Commit desconocido. Sirve una versión identificada para generar evidencia verificable.';
});

const canvas = byId('waveform');
const waveform = canvas.getContext('2d');
let display = null;
let inspectedDevices = null;
let lastDraw = -Infinity;
let testing = false;
const configurations = new Map();
const testCounts = { PASS: 0, FAIL: 0, INCONCLUSO: 0, BLOQUEADO: 0 };

function draw(now) {
  if (!display || now - lastDraw < 1000 / 30) return;
  lastDraw = now;
  waveform.clearRect(0, 0, canvas.width, canvas.height);
  waveform.strokeStyle = '#a8e3cf';
  waveform.beginPath();
  const { bins } = display;
  for (let index = 0; index < bins.length; index++) {
    const [min, max] = bins[index];
    const x = (index + .5) * canvas.width / bins.length;
    const y = value => canvas.height * (1 - Math.max(-1, Math.min(1, value))) / 2;
    waveform.moveTo(x, y(max));
    waveform.lineTo(x, y(min) + 1);
  }
  waveform.stroke();
  display = null;
}

const levelText = (reading, key) => {
  if (reading?.state === 'invalid') return 'Inválido';
  if (reading?.state === 'silence') return '−∞ dBFS · silencio';
  return Number.isFinite(reading?.[key]) ? reading[key].toFixed(2) + ' dBFS' : 'Desconocido';
};

function refresh() {
  const active = capture.active;
  byId('evidence').disabled = result.data.integrity.segments.length > 0;
  byId('start').disabled = !!active || testing || result.data.integrity.segments.length >= 128;
  byId('stop').disabled = !active || active.phase === 'stopping';
  byId('probe').disabled = active?.phase !== 'running';
  byId('rate').disabled = !!active;
  byId('digital').disabled = !!active || testing;
  byId('json').disabled = !!active || testing;
  byId('csv').disabled = !!active || testing;
  byId('events').textContent = result.data.events.slice(-12).map(event =>
    event.monotonicMs.toFixed(0) + ' ms · ' + (event.segmentId ?? 'Sesión') + ' · ' + event.type +
    (event.severity === 'info' ? '' : ' · ' + JSON.stringify(event.details))).join('\n');
  const segments = result.data.integrity.segments;
  const cycles = segments.filter(segment => segment.reason === 'operator' && segment.final &&
    segment.validFrames > 0 && segment.resources.context === 'closed' &&
    segment.resources.tracks.length && segment.resources.tracks.every(state => state === 'ended')).length;
  const longest = Math.max(0, ...segments.filter(segment => segment.final && !segment.gaps && !segment.invalidObservations &&
    !segment.dropped && !segment.transport?.missingMessages && !segment.transport?.duplicates)
    .map(segment => segment.validDurationSeconds ?? 0));
  byId('progress').textContent = 'Ciclos con PCM y recursos cerrados: ' + cycles +
    '/20 · Mayor segmento sin incidencias registradas: ' + longest.toFixed(1) + '/900 s';
  const focus = active?.segmentId ?? segments.at(-1)?.segmentId;
  const diagnostic = result.data.platformDiagnostics.webAudio.segments.find(row => row.segmentId === focus);
  if (byId('diagnostics').parentElement.open) byId('diagnostics').textContent = JSON.stringify({
    deviceInspection: inspectedDevices,
    configuration: active?.configuration ?? result.data.configuration.segments.at(-1),
    integrity: segments.at(-1), diagnostic, truncated: result.data.integrity.truncated,
  }, null, 2);
}

function event(segmentId, type, details, severity) {
  result.event(segmentId, type, details, severity);
  refresh();
}

const capture = new Capture({ hooks: {
  event,
  report(segmentId, data, receivedMs, transport, compromised) {
    result.report(segmentId, data, receivedMs, transport, compromised);
    const reading = compromised ? { state: 'invalid' } : data.latest;
    byId('rms').textContent = levelText(reading, 'rmsDbfs');
    byId('peak').textContent = levelText(reading, 'peakDbfs');
    byId('frames').textContent = data.pcmFrames.toLocaleString('es');
    byId('duration').textContent = (compromised ? 0 : data.validDurationSeconds).toFixed(1) + ' s';
    if (reading?.waveform) {
      display = { bins: reading.waveform };
      requestAnimationFrame(draw);
    }
    refresh();
  },
  end(segmentId, end) {
    end.configuration.environment = configurations.get(segmentId);
    configurations.delete(segmentId);
    result.end(segmentId, end);
    byId('status').textContent = end.reason === 'operator'
      ? (end.final ? 'Captura detenida' : 'Captura detenida · informe final incompleto')
      : 'Captura finalizada · ' + end.reason;
    if (end.compromised) {
      byId('rms').textContent = byId('peak').textContent = 'Inválido';
      byId('duration').textContent = '0,0 s';
      display = null;
      waveform.clearRect(0, 0, canvas.width, canvas.height);
    }
    refresh();
  },
} });

async function stop(reason) {
  const stopped = capture.stop(reason);
  refresh();
  await stopped;
}

byId('start').onclick = async () => {
  if (capture.active || testing) return;
  const segmentId = result.segment();
  if (!segmentId) return;
  result.data.captureSource = {
    kind: byId('evidence').value === 'physical' ? 'microphone' : 'simulated-audio-input',
    evidence: byId('evidence').value,
  };
  configurations.set(segmentId, metadata());
  byId('segment').add(new Option(segmentId, segmentId));
  byId('segment').value = segmentId;
  byId('status').textContent = 'Inicializando ' + segmentId;
  byId('frames').textContent = byId('duration').textContent = '—';
  byId('rms').textContent = byId('peak').textContent = 'Desconocido';
  display = null;
  waveform.clearRect(0, 0, canvas.width, canvas.height);
  if (segmentId !== 'S1') result.event(segmentId, 'reinitialize-request', { requestedHz: Number(byId('rate').value) });
  const started = capture.start(Number(byId('rate').value), segmentId);
  refresh();
  if (await started) {
    byId('status').textContent = 'Capturando ' + segmentId;
    if (segmentId !== 'S1') event(segmentId, 'reinitialize-result', { state: 'running' });
  }
  refresh();
};

byId('stop').onclick = () => void stop('operator');
byId('probe').onclick = async () => {
  const segmentId = capture.active?.segmentId;
  const reading = await capture.compare();
  if (reading) event(segmentId, 'analyser-time-domain', reading);
};
byId('inspect').onclick = async () => {
  const evidence = await devices(navigator.mediaDevices);
  inspectedDevices = evidence;
  byId('diagnostics').parentElement.open = true;
  event(capture.active?.segmentId ?? null, 'device-inspection', evidence);
  byId('status').textContent = evidence.state === 'known'
    ? evidence.value.length + ' entradas de audio visibles · detalles en el informe'
    : 'Enumeración de audio: ' + evidence.state;
};
byId('diagnostics').parentElement.ontoggle = refresh;
document.addEventListener('visibilitychange', () => {
  event(capture.active?.segmentId ?? null, 'visibility', { state: document.visibilityState });
  if (document.hidden && capture.active?.phase === 'running') void stop('visibility-suspected');
});
window.addEventListener('resize', () => {
  const orientation = metadata().viewportOrientation;
  if (orientation !== lastOrientation) {
    lastOrientation = orientation;
    event(capture.active?.segmentId ?? null, 'orientation', { orientation });
  }
});
let lastOrientation = metadata().viewportOrientation;
for (const value of criteria) byId('criterion').add(new Option(value, value));
for (const value of statuses) byId('outcome').add(new Option(value, value));
byId('outcome').value = 'INCONCLUSO';

function showResults() {
  byId('results').textContent = result.data.testResults.slice(-12).map(row =>
    row.criterion + ' · ' + row.evidence + ' · ' + row.status + ' · ' + JSON.stringify(row.details)).join('\n');
}

byId('digital').onclick = async () => {
  if (capture.active || testing) return;
  testing = true;
  refresh();
  for (const key of statuses) testCounts[key] = 0;
  byId('status').textContent = 'Prueba digital en curso';
  try {
    await digitalSuite(row => {
      testCounts[row.status]++;
      result.test({ ...row, criterion: 'CA-A18', evidence: 'synthetic' });
      showResults();
    });
  } finally {
    testing = false;
    byId('status').textContent = 'Prueba digital · ' + statuses.map(key => key + ' ' + testCounts[key]).join(' · ');
    refresh();
  }
};

byId('record').onclick = () => {
  const observation = byId('observation');
  if (!observation.value.trim()) {
    observation.setCustomValidity('Describe la evidencia observada o el motivo del resultado.');
    observation.reportValidity();
    observation.setCustomValidity('');
    return;
  }
  result.test({ criterion: byId('criterion').value, status: byId('outcome').value,
    evidence: byId('evidence').value, segmentId: byId('segment').value || null,
    details: { notes: observation.value.trim(), environment: metadata(), requestedHz: Number(byId('rate').value) } });
  observation.value = '';
  showResults();
};

function download(format) {
  if (capture.active || testing) return;
  const table = byId('table').value;
  result.data.environment = metadata();
  event(null, 'export', { format, table: format === 'csv' ? table : null });
  const content = format === 'json' ? JSON.stringify(result.data, null, 2) : csvFiles(result.data)[table];
  const url = URL.createObjectURL(new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'spectra-' + result.data.sessionId + (format === 'csv' ? '-' + table : '') + '.' + format;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
byId('json').onclick = () => download('json');
byId('csv').onclick = () => download('csv');
refresh();
