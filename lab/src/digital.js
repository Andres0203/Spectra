import { workletUrl } from './capture.js';

export const rates = [44100, 48000, 96000];
export const tones = [125, 1000, 4000];
export const maxRelativeError = 0.001;

export async function digitalSuite(onResult) {
  // Offline rendering uses a real AudioWorklet with no hardware output.
  for (const rateHz of rates) {
    for (const frequencyHz of tones) {
      const tone = { frequencyHz, phase: 0.71, amplitude: 0.5 };
      let node;
      let timer;
      try {
        const context = new OfflineAudioContext(1, rateHz, rateHz);
        await context.audioWorklet.addModule(workletUrl);
        node = new AudioWorkletNode(context, 'spectra-capture', {
          outputChannelCount: [1], processorOptions: { synthetic: true, tone },
        });
        const report = new Promise(resolve => {
          timer = setTimeout(() => resolve(null), 3000);
          node.port.onmessage = ({ data }) => {
            if (data.final) resolve(data);
          };
        });
        node.connect(context.destination);
        await context.startRendering();
        const snapshot = await report;
        const measuredHz = snapshot?.frequencyHz ?? null;
        const relativeError = measuredHz === null ? null : Math.abs(measuredHz / frequencyHz - 1);
        onResult({
          status: !snapshot ? 'INCONCLUSO' :
            relativeError !== null && relativeError <= maxRelativeError && snapshot.rateHz === rateHz && !snapshot.gaps
              ? 'PASS' : 'FAIL',
          details: { tone, requestedHz: rateHz, contextHz: context.sampleRate, workletHz: snapshot?.rateHz ?? null,
            measuredHz, relativeError, frames: snapshot?.validFrames ?? null, clock: 'shared-context' },
        });
      } catch (error) {
        onResult({ status: 'BLOQUEADO', details: { tone, requestedHz: rateHz, error: error.name, message: error.message } });
      } finally {
        clearTimeout(timer);
        if (node) {
          node.port.onmessage = null;
          node.port.close();
          node.disconnect();
        }
      }
    }
  }
}
