import { LiveAnalysis } from './analysis.js';

let analysis, input;
let displayReady = true, pendingFrame = null;
function display() {
  if (!displayReady || !pendingFrame) return;
  const frame = pendingFrame;
  pendingFrame = null;
  displayReady = false;
  postMessage({ type: 'frame', frame }, [frame.spectrum.buffer, frame.row.buffer]);
}
function ready(profileChanged = false) {
  pendingFrame = null;
  postMessage({ type: 'ready', profileChanged, frequencies: analysis.engine.spectrogram.frequencies,
    fftSize: analysis.engine.n, sampleRate: analysis.fs, step: analysis.engine.hop / analysis.fs * 1000 });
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
    const { frame, gap, offset, referenceError } = analysis.push(new Float32Array(buffer), start);
    if (gap) {
      pendingFrame = null;
      postMessage({ type: 'invalid', reason: 'Discontinuidad de captura' });
    }
    if (offset !== null) postMessage({ type: 'offset', offset });
    if (referenceError) postMessage({ type: 'reference-error', message: referenceError });
    if (frame) {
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
      case 'display-ack': displayReady = true; display(); break;
      case 'resolution':
        if (analysis.configure(data.fftSize)) ready();
        break;
      case 'profile':
        if (analysis.configure(analysis.engine.n, data.profile)) ready(true);
        break;
      case 'reference': analysis.measure(data.reference); break;
      case 'cancel-reference': analysis.cancelReference(); break;
      case 'audit': postMessage({ type: 'audit', result: analysis.audit() }); break;
      case 'example': postMessage({ type: 'example', id: data.id, example: analysis.example(data.hz, data.label) }); break;
    }
  } catch (error) {
    const message = error.message;
    if (data.type === 'init') postMessage({ type: 'fatal', message });
    else if (data.type === 'reference') postMessage({ type: 'reference-error', message });
    else if (data.type === 'audit') postMessage({ type: 'audit', message });
    else if (data.type === 'example') postMessage({ type: 'example', id: data.id, message });
    else fail(error);
  }
};
