import { BlockMonitor } from './monitor.js';

class SpectraCapture extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.tone = processorOptions.tone;
    this.monitor = new BlockMonitor(sampleRate, processorOptions.synthetic);
    this.sequence = 0;
    this.ready = true;
    this.finished = false;
    this.lastSentFrame = null;
    this.port.onmessage = ({ data }) => {
      if (data === 'ack') this.ready = true;
      if (data === 'finish' && !this.finished) this.send(true);
    };
  }

  send(final) {
    this.finished = final;
    this.ready = false;
    this.lastSentFrame = currentFrame;
    this.port.postMessage({
      ...this.monitor.snapshot(final), sequence: ++this.sequence, currentFrame,
      contextTimeSeconds: currentTime, final,
    });
  }

  process(inputs, outputs) {
    // Output is freshly zero-filled by Web Audio and never receives input samples.
    if (this.finished) return false;
    const quantum = outputs[0][0].length;
    if (this.tone) {
      if (this.monitor.validFrames >= sampleRate / 2) {
        this.send(true);
        return false;
      }
      if (this.samples?.length !== quantum) this.samples = new Float32Array(quantum);
      const { frequencyHz, phase, amplitude } = this.tone;
      for (let index = 0; index < quantum; index++) {
        this.samples[index] = amplitude * Math.sin(
          2 * Math.PI * frequencyHz * (this.monitor.validFrames + index) / sampleRate + phase);
      }
    }
    this.monitor.block(currentFrame, this.tone ? [this.samples] : inputs[0], quantum);
    this.lastSentFrame ??= currentFrame;
    if (this.ready && currentFrame - this.lastSentFrame >= this.monitor.windowFrames) this.send(false);
    return true;
  }
}

registerProcessor('spectra-capture', SpectraCapture);
