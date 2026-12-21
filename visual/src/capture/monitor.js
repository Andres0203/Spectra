import { accumulator, addSample, CrossingEstimator, levels } from './signal.js';

export class BlockMonitor {
  expected = null;
  firstFrame = null;
  blocks = 0;
  pcmFrames = 0;
  validFrames = 0;
  emptyBlocks = 0;
  gaps = 0;
  invalidBlocks = 0;
  blockSizes = {};
  inputChannels = {};
  summary = accumulator();
  window = accumulator();
  waveform = [];
  summaries = [];
  intervals = [];
  dropped = 0;

  constructor(rateHz, synthetic = false) {
    this.rateHz = rateHz;
    this.windowFrames = Math.round(rateHz / 10);
    this.binFrames = Math.max(1, Math.ceil(this.windowFrames / 128));
    this.estimator = synthetic ? new CrossingEstimator() : null;
  }

  retain(list, item) {
    if (list.length < 256) list.push(item);
    else this.dropped++;
  }

  block(frame, channels, quantum) {
    const mono = channels[0];
    const size = mono?.length || quantum;
    this.firstFrame ??= frame;
    this.blocks++;
    const overlap = this.highestEnd !== undefined && frame < this.highestEnd;
    const gap = this.expected !== null && this.expected !== frame;
    if (gap) {
      this.gaps++;
      this.invalidate(Math.min(this.expected, frame), Math.max(this.expected, frame),
        frame < this.expected ? 'dsp-overlap' : 'dsp-gap');
    }
    this.expected = frame + size;
    this.highestEnd = Math.max(this.highestEnd ?? frame, this.expected);
    this.blockSizes[size] = (this.blockSizes[size] ?? 0) + 1;
    this.inputChannels[channels.length] = (this.inputChannels[channels.length] ?? 0) + 1;
    this.pcmFrames += mono?.length ?? 0;
    const fullScale = !this.estimator && mono?.some(value => Math.abs(value) >= 1);
    if (!mono?.length || !mono.every(Number.isFinite) || overlap || fullScale) {
      if (!mono?.length) this.emptyBlocks++;
      this.invalidate(frame, frame + size, !mono?.length ? 'empty-input' : fullScale ? 'digital-full-scale' : 'invalid-pcm-or-overlap');
      return;
    }
    this.validFrames += mono.length;
    this.lastValidEnd = frame + mono.length;
    for (let index = 0; index < mono.length; index++) {
      const value = mono[index];
      const position = frame + index;
      this.windowStart ??= position;
      this.summaryStart ??= position;
      addSample(this.window, value);
      addSample(this.summary, value);
      this.estimator?.add(value);
      const bin = Math.floor((this.window.samples - 1) / this.binFrames);
      const pair = this.waveform[bin] ?? [value, value];
      pair[0] = Math.min(pair[0], value);
      pair[1] = Math.max(pair[1], value);
      this.waveform[bin] = pair;
      if (this.window.samples === this.windowFrames) {
        this.latest = { ...levels(this.window), waveform: this.waveform, startFrame: this.windowStart, endFrame: position + 1 };
        this.window = accumulator();
        this.windowStart = null;
        this.waveform = [];
      }
      if (this.summary.samples === this.rateHz) this.flushSummary(position + 1);
    }
  }

  invalidate(startFrame, endFrame, reason) {
    this.invalidBlocks++;
    this.flushSummary(this.lastValidEnd ?? startFrame);
    this.window = accumulator();
    this.windowStart = null;
    this.waveform = [];
    this.latest = { ...levels(this.window, false), waveform: [] };
    if (this.estimator) this.estimator.invalid = true;
    const previous = this.intervals.at(-1);
    if (previous?.endFrame === startFrame && previous.reason === reason) previous.endFrame = endFrame;
    else this.retain(this.intervals, { startFrame, endFrame, reason, state: 'invalid' });
  }

  flushSummary(endFrame) {
    if (this.summary.samples) {
      this.retain(this.summaries, { startFrame: this.summaryStart, endFrame, frames: this.summary.samples,
        ...levels(this.summary) });
    }
    this.summary = accumulator();
    this.summaryStart = null;
  }

  snapshot(final = false) {
    if (final) this.flushSummary(this.lastValidEnd);
    const snapshot = {
      blocks: this.blocks, pcmFrames: this.pcmFrames, validFrames: this.validFrames,
      emptyBlocks: this.emptyBlocks, gaps: this.gaps, invalidObservations: this.invalidBlocks,
      blockSizes: { ...this.blockSizes }, inputChannels: { ...this.inputChannels },
      firstFrame: this.firstFrame, endFrame: this.expected, rateHz: this.rateHz,
      validDurationSeconds: this.validFrames / this.rateHz,
      latest: this.latest, summaries: this.summaries.splice(0), intervals: this.intervals.splice(0),
      dropped: this.dropped, frequencyHz: this.estimator?.frequency(this.rateHz) ?? null,
    };
    return snapshot;
  }
}
