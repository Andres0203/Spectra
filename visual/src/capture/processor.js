import { TestSource } from './test-source.js';
import { PCMBridge } from './pcm-bridge.js';
import { BlockMonitor } from './monitor.js';

class SpectraCapture extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.tone = processorOptions.tone;
    this.testSource = processorOptions.testSignal ? new TestSource(processorOptions.testSignal, sampleRate) : null;
    this.monitor = new BlockMonitor(sampleRate, processorOptions.synthetic);
    this.sequence = 0;
    this.ready = true;
    this.finished = false;
    this.lastSentFrame = null;
    this.port.onmessage = ({ data }) => {
      if (data?.pcm) this.bridge = new PCMBridge(data.pcm);
      if (data === 'ack') this.ready = true;
      if (data === 'finish' && !this.finished) this.send(true);
    };
  }

  send(final) {
    this.finished = final;
    if (final) this.bridge?.close();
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
    if (this.testSource) {
      if (this.samples?.length !== quantum) this.samples = new Float32Array(quantum);
      for (let index = 0; index < quantum; index++) this.samples[index] = this.testSource.sample();
    }
    const channels = this.tone || this.testSource ? [this.samples] : inputs[0];
    this.bridge?.accept(currentFrame, channels[0], quantum);
    this.monitor.block(currentFrame, channels, quantum);
    this.lastSentFrame ??= currentFrame;
    if (this.ready && currentFrame - this.lastSentFrame >= this.monitor.windowFrames) this.send(false);
    return true;
  }
}

registerProcessor('spectra-capture', SpectraCapture);
