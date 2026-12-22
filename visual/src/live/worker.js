import { LiveAnalysis } from './analysis.js';

let analysis, input, auditWorker;
let displayReady = true, pendingFrame = null;
function display() {
  if (!displayReady || !pendingFrame) return;
  const frame = pendingFrame;
  pendingFrame = null;
  displayReady = false;
  const transfer = [frame.spectrum.buffer, frame.row.buffer];
  for (const { levels, peaks } of Object.values(frame.bandTraces)) transfer.push(levels.buffer, peaks.buffer);
  postMessage({ type: 'frame', frame }, transfer);
}
function ready(profileChanged = false) {
  pendingFrame = null;
  postMessage({ type: 'ready', profileChanged, frequencies: analysis.engine.spectrogram.frequencies,
    bands: analysis.bandAnalysis.descriptors, fftSize: analysis.engine.n, sampleRate: analysis.fs, step: analysis.engine.hop / analysis.fs * 1000 });
}
const fail = error => postMessage({ type: 'error', message: error.message });

function receive({ data }) {
  const { buffer, reason, start } = data;
  if (reason) {
    analysis.invalidate();
    pendingFrame = null;
    postMessage({ type: 'invalid', reason });
    return;
  }
  try {
    const { frame, gap, offset, referenceError, referenceQuality } = analysis.push(new Float32Array(buffer), start);
    if (gap) {
      pendingFrame = null;
      postMessage({ type: 'invalid', reason: 'Discontinuidad de captura' });
    }
    if (offset !== null) postMessage({ type: 'offset', offset, referenceQuality });
    if (referenceError) postMessage({ type: 'reference-error', message: referenceError });
    if (frame) {
      // A short-lived warning must survive even when a newer frame replaces it for display.
      const notices = analysis.newNotices();
      if (notices.length) postMessage({ type: 'feedback-notices', notices });
      pendingFrame = frame;
      display();
    }
  } catch (error) {
    analysis.invalidate();
    pendingFrame = null;
    fail(error);
  } finally {
    input.postMessage(buffer, [buffer]);
  }
}

self.onmessage = ({ data }) => {
  try {
    switch (data.type) {
      case 'init':
        analysis = new LiveAnalysis(data.options);
        input = data.port;
        ready();
        input.onmessage = receive;
        break;
      case 'band-requests': analysis.setBands(data.requests); break;
      case 'summary': postMessage({ type: 'summary', id: data.id, result: analysis.summary() }); break;
      case 'display-ack': displayReady = true; display(); break;
      case 'resolution':
        if (analysis.configure(data.fftSize)) ready();
        break;
      case 'profile':
        if (analysis.configure(analysis.engine.n, data.profile)) ready(true);
        break;
      case 'reference': analysis.measure(data.reference, data.options); break;
      case 'cancel-reference': analysis.cancelReference(); break;
      case 'audit': {
        const snapshot = analysis.auditSnapshot();
        auditWorker?.terminate();
        const job = auditWorker = new Worker(new URL('./audit-worker.js', import.meta.url), { type: 'module' });
        const requestId = data.id;
        const finish = result => {
          job.terminate();
          auditWorker = null;
          postMessage({ type: 'audit', id: requestId, ...result });
        };
        job.onmessage = ({ data }) => finish(data);
        job.onerror = () => finish({ message: 'Falló la comprobación independiente de PCM.' });
        job.postMessage(snapshot, [snapshot.pcm.buffer, snapshot.recent.buffer]);
        break;
      }
      case 'example': postMessage({ type: 'example', id: data.id, example: analysis.example(data.hz, data.label, data.event) }); break;
    }
  } catch (error) {
    const message = error.message;
    if (data.type === 'init') postMessage({ type: 'fatal', message });
    else if (data.type === 'reference') postMessage({ type: 'reference-error', message });
    else if (data.type === 'summary') postMessage({ type: 'summary', id: data.id, message });
    else if (data.type === 'audit') postMessage({ type: 'audit', id: data.id, message });
    else if (data.type === 'example') postMessage({ type: 'example', id: data.id, message });
    else fail(error);
  }
};
