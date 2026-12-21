import { LiveAnalysis } from './analysis.js';

let analysis, input;
let displayReady = true;
const fail = error => postMessage({ type: 'error', message: error.message });

function receive({ data }) {
  const { buffer, reason, start } = data;
  if (reason) {
    analysis.invalidate();
    postMessage({ type: 'invalid', reason });
    return;
  }
  try {
    const { frame, gap, offset, referenceError } = analysis.push(new Float32Array(buffer), start);
    if (gap) postMessage({ type: 'invalid', reason: 'Discontinuidad de captura' });
    if (offset !== null) postMessage({ type: 'offset', offset });
    if (referenceError) postMessage({ type: 'reference-error', message: referenceError });
    if (frame && displayReady) {
      displayReady = false;
      postMessage({ type: 'frame', frame }, [frame.spectrum.buffer, frame.row.buffer]);
    }
  } catch (error) {
    analysis.invalidate();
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
        postMessage({ type: 'ready', frequencies: analysis.engine.spectrogram.frequencies,
          step: analysis.engine.hop / analysis.fs * 1000 });
        input.onmessage = receive;
        break;
      case 'display-ack': displayReady = true; break;
      case 'reference': analysis.measure(data.reference); break;
      case 'cancel-reference': analysis.cancelReference(); break;
      case 'example': postMessage({ type: 'example', id: data.id, example: analysis.example(data.hz, data.label) }); break;
    }
  } catch (error) {
    const message = error.message;
    if (data.type === 'init') postMessage({ type: 'fatal', message });
    else if (data.type === 'reference') postMessage({ type: 'reference-error', message });
    else if (data.type === 'example') postMessage({ type: 'example', id: data.id, message });
    else fail(error);
  }
};
