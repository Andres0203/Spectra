import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accumulator, addSample, levels, CrossingEstimator } from '../lab/src/signal.js';
import { TransportMonitor } from '../lab/src/capture.js';
import { BlockMonitor } from '../lab/src/monitor.js';
import { tones, rates, maxRelativeError } from '../lab/src/digital.js';

const closeDb = (actual, expected) => assert.ok(Math.abs(actual - expected) <= .01, actual + ' vs ' + expected);
const sine = (index, hz, rate, amplitude, phase) => amplitude * Math.sin(2 * Math.PI * index * hz / rate + phase);

test('silence, unknown and invalid are distinct and JSON finite', () => {
  const data = accumulator();
  assert.equal(levels(data).state, 'unknown');
  addSample(data, 0);
  assert.deepEqual(levels(data), { state: 'silence', rmsLinear: 0, peakLinear: 0, rmsDbfs: null, peakDbfs: null });
  addSample(data, Infinity);
  assert.equal(levels(data).state, 'invalid');
});

test('signed constants and energetic aggregation retain independent peak', () => {
  const data = accumulator();
  for (const value of [-.5, -.5]) addSample(data, value);
  closeDb(levels(data).rmsDbfs, -6.0206);
  for (const value of [.25, .25, .25, .25, .25, .25]) addSample(data, value);
  closeDb(levels(data).rmsDbfs, 10 * Math.log10(7 / 64));
  closeDb(levels(data).peakDbfs, -6.0206);
});

for (const amplitude of [1, .5, .1]) {
  test('reference sine levels, amplitude ' + amplitude, () => {
    const data = accumulator();
    for (let index = 0; index < 4800; index++) addSample(data, sine(index, 1000, 48000, amplitude, 0));
    closeDb(levels(data).rmsDbfs, 20 * Math.log10(amplitude / Math.SQRT2));
    closeDb(levels(data).peakDbfs, 20 * Math.log10(amplitude));
  });
}

for (const rate of rates) {
  for (const hz of tones) {
    test('zero crossings ' + hz + ' Hz at ' + rate + ' Hz', () => {
      for (const phase of [0, .71, 2.94]) {
        for (const amplitude of [.1, .5, 1]) {
          const estimate = new CrossingEstimator();
          for (let index = 0; index < rate / 4; index++) estimate.add(Math.fround(sine(index, hz, rate, amplitude, phase)));
          assert.ok(Math.abs(estimate.frequency(rate) / hz - 1) <= maxRelativeError);
        }
      }
    });
  }
}

test('estimator rejects silence, insufficient periods and invalid values', () => {
  const estimate = new CrossingEstimator();
  for (let index = 0; index < 800; index++) estimate.add(0);
  assert.equal(estimate.frequency(48000), null);
  for (const sample of [-1, 1, -1, 1]) estimate.add(sample);
  assert.equal(estimate.frequency(48000), null);
  estimate.add(NaN);
  for (let index = 0; index < 1000; index++) estimate.add(sine(index, 1000, 48000, 1, 0));
  assert.equal(estimate.frequency(48000), null);
});

const block = (length, value = .25) => new Float32Array(length).fill(value);

test('variable blocks, first channel, windows and exact summary boundaries', () => {
  const monitor = new BlockMonitor(1000);
  monitor.block(40, [block(75), block(75, .9)], 75);
  monitor.block(115, [block(950)], 950);
  const summary = monitor.snapshot(true);
  assert.equal(summary.blocks, 2);
  assert.equal(summary.pcmFrames, 1025);
  assert.equal(summary.validDurationSeconds, 1.025);
  assert.deepEqual(summary.blockSizes, { 75: 1, 950: 1 });
  assert.deepEqual(summary.inputChannels, { 1: 1, 2: 1 });
  assert.equal(summary.gaps, 0);
  assert.deepEqual(summary.summaries.map(row => [row.startFrame, row.endFrame, row.frames, row.peakLinear]),
    [[40, 1040, 1000, .25], [1040, 1065, 25, .25]]);
  assert.equal(summary.latest.waveform.length, 100);
});

test('DSP holes, empty and non-finite blocks do not count as silence or bridge summaries', () => {
  const monitor = new BlockMonitor(1000);
  monitor.block(0, [block(60)], 60);
  monitor.block(70, [], 35);
  monitor.block(105, [block(11, NaN)], 11);
  monitor.block(116, [block(8, 1)], 8);
  monitor.block(124, [block(30, 0)], 30);
  const data = monitor.snapshot(true);
  assert.equal(data.gaps, 1);
  assert.equal(data.emptyBlocks, 1);
  assert.equal(data.pcmFrames, 109);
  assert.equal(data.validFrames, 90);
  assert.deepEqual(data.intervals.map(row => [row.startFrame, row.endFrame, row.reason]), [
    [60, 70, 'dsp-gap'], [70, 105, 'empty-input'], [105, 116, 'invalid-pcm-or-overlap'], [116, 124, 'digital-full-scale'],
  ]);
  assert.deepEqual(data.summaries.map(row => [row.frames, row.state]), [[60, 'known'], [30, 'silence']]);
  const next = new BlockMonitor(1000);
  next.block(100000, [block(30)], 30);
  assert.equal(next.snapshot().gaps, 0);
});

test('DSP overlaps are invalid and transport delays remain independent', () => {
  const monitor = new BlockMonitor(1000);
  monitor.block(20, [block(60)], 60);
  monitor.block(75, [block(10)], 10);
  const transport = new TransportMonitor();
  assert.ok(transport.observe({ sequence: 1, contextTimeSeconds: 1 }, 1020));
  assert.ok(!transport.observe({ sequence: 1, contextTimeSeconds: 1 }, 1030));
  assert.ok(transport.observe({ sequence: 3, contextTimeSeconds: 1.1 }, 1520));
  assert.equal(transport.missingMessages, 1);
  assert.equal(transport.duplicates, 1);
  assert.ok(Math.abs(transport.maxExcessDelayMs - 400) < 1e-6);
  assert.equal(monitor.snapshot().validFrames, 60);
  assert.equal(monitor.gaps, 1);
});

test('backpressure bounds summaries and discloses truncation', () => {
  const monitor = new BlockMonitor(100);
  for (let index = 0; index < 300; index++) {
    monitor.block(index * 101, [block(100)], 100);
  }
  const evidence = monitor.snapshot();
  assert.equal(evidence.summaries.length, 256);
  assert.equal(evidence.intervals.length, 256);
  assert.equal(evidence.dropped, 87);
  assert.equal(evidence.validFrames, 30000);
});
