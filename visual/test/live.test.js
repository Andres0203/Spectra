import assert from 'node:assert/strict';
import test from 'node:test';
import { PCMBridge } from '../src/capture/pcm-bridge.js';
import { LiveAnalysis } from '../src/live/analysis.js';
import { calibrationFor, inputProfile, sourceIdentity } from '../src/live/profiles.js';
import { graphReference, levelHistory, targetTraces } from '../src/graph-data.js';
import { createInstance } from '../src/workspace.js';
import { meterReading } from '../src/providers.js';
import { metrics } from '../src/registry.js';

const fs = 48000;
const tone = (start, length, amplitude = .25) => Float32Array.from({ length },
  (_, index) => amplitude * Math.sin(2 * Math.PI * 1000 * (start + index) / fs));

test('channel transport handles discontinuity, overload and reuses the fixed transfer pool', () => {
  const packets = [];
  const port = { postMessage: value => packets.push(value) };
  const bridge = new PCMBridge(port, 4, 1);
  bridge.accept(100, new Float32Array([.1, .2]), 2);
  bridge.accept(102, new Float32Array([.3, .4]), 2);
  assert.equal(packets[0].start, 100);
  assert.deepEqual(new Float32Array(packets[0].buffer), new Float32Array([.1, .2, .3, .4]));
  bridge.accept(104, new Float32Array([.5, .6]), 2);
  assert.equal(packets[1].reason, 'Análisis retrasado');
  port.onmessage({ data: packets[0].buffer });
  bridge.accept(106, new Float32Array([.7, .8]), 2);
  bridge.accept(110, new Float32Array([.1, .3]), 2);
  bridge.accept(112, new Float32Array([.5, .7]), 2);
  assert.equal(packets[2].start, 110);
  port.onmessage({ data: packets[2].buffer });
  bridge.accept(114, new Float32Array([0, 1]), 2);
  assert.equal(packets[3].reason, 'PCM inválido o saturación digital');
});

test('shared engine exposes matching RTA, spectrogram, meters, candidate and a labelled spectral example', () => {
  const source = { sourceId: 'mic', gainId: 'gain', sampleRate: fs };
  const analysis = new LiveAnalysis({ fs, source, sessionId: 'session-test' });
  let frame;
  for (let start = 0; start < fs * 3; start += 1024) {
    frame = analysis.push(tone(start, 1024), start).frame ?? frame;
  }
  const freqs = analysis.engine.spectrogram.frequencies;
  const peak = values => freqs[values.indexOf(Math.max(...values))];
  assert.ok(Math.abs(peak(frame.spectrum) - 1000) < 30);
  assert.ok(Math.abs(peak(frame.row) - 1000) < 30);
  assert.ok(Math.abs(frame.meters.Z.leq - 20 * Math.log10(.25 / Math.sqrt(2))) < .05);
  assert.equal(frame.meters.Z.rolling.find(item => item.seconds === 1).ready, true);
  assert.ok(frame.feedback.some(item => Math.abs(item.hz - 1000) < 5));
  const example = analysis.example(1000, 'non-feedback');
  assert.equal(example.sessionId, 'session-test');
  assert.equal(example.label, 'non-feedback');
  assert.equal(example.db.length, example.frames * example.bins);
  assert.equal(analysis.engine.dataset.examples.length, 0);
  analysis.measure(94);
  const interrupted = analysis.push(tone(150000, 1024), 150000);
  assert.equal(interrupted.gap, true);
  assert.equal(interrupted.frame, undefined);
  assert.equal(analysis.example(1000, 'feedback'), null);
  assert.equal(analysis.reference, null);
});

test('early RTA candidates publish their first spectral crop once, even after the tone stops', () => {
  const analysis = new LiveAnalysis({ fs, sessionId: 'early' });
  const hop = analysis.engine.hop;
  const onset = .5;
  const frequency = 2510;
  let event, first, alertLatency, end;
  const notices = [];
  for (end = 0; end < 3 * fs; end += hop) {
    const pcm = Float32Array.from({ length: hop }, (_, i) => {
      const time = (end + i) / fs - onset;
      return time < 0 || time >= .4 ? 0
        : .01 * 10 ** (time / .4) * Math.sin(2 * Math.PI * frequency * time);
    });
    const { frame } = analysis.push(pcm, end);
    notices.push(...analysis.newNotices());
    const candidate = frame?.feedback.find(item => Math.abs(item.hz - frequency) < 2);
    if (!event && candidate) {
      assert.equal(candidate.status, 'rising');
      alertLatency = (end + hop) / fs - onset;
      event = candidate.event;
      first = analysis.example(frequency, 'uncertain', event);
    }
  }
  assert.ok(alertLatency > 0 && alertLatency < .4, alertLatency);
  const [notice] = notices.filter(item => item.event.id === event.id);
  assert.equal(notices.filter(item => item.event.id === event.id).length, 1);
  assert.deepEqual(notice.event, event);
  assert.deepEqual(notice.spectrum.db, first.db);
  assert.deepEqual(notice.spectrum.analysis, first.analysis);
  assert.equal(notice.spectrum.label, undefined);
  const later = analysis.example(frequency, 'feedback', event);
  assert.equal(later.label, 'feedback');
  assert.deepEqual(later.db, first.db);
  assert.deepEqual(later.candidate, first.candidate);
  assert.equal(later.candidate.detectorVersion, 2);
  assert.ok(later.firstBin < later.centerBin && later.centerBin < later.firstBin + later.bins);
  assert.ok(later.frames < analysis.engine.dataset.frames);
  assert.ok(later.times[0] < 0 && later.times.at(-1) === 0);
  assert.throws(() => analysis.example(frequency, 'feedback', { ...event, time: event.time + 1 }), /ya no está disponible/);
  analysis.configure(4096);
  assert.deepEqual(analysis.newNotices(), []);
  assert.throws(() => analysis.example(frequency, 'feedback', event), /ya no está disponible/);
  assert.deepEqual(notice.spectrum.db, first.db);
});

test('offset requires a clean second and displays calibrated units only for the matching chain', () => {
  const settings = { deviceId: 'input', sampleRate: fs, channelCount: 2,
    autoGainControl: false, echoCancellation: false, noiseSuppression: false };
  const source = sourceIdentity({ contextHz: fs, track: { settings: { value: settings } } }, 'gain 4');
  const live = new LiveAnalysis({ fs, source });
  live.measure(94);
  const { offset } = live.push(tone(0, fs), 0);
  assert.ok(Math.abs(offset - (94 - 20 * Math.log10(.25 / Math.sqrt(2)))) < .001);
  const estimated = inputProfile(source, { name: 'Reference', offset });
  const calibrated = inputProfile(source, { name: 'Reference', offset,
    checked: { evidence: 'Reference documented', metric: 'LZeq', lower: 80, upper: 110 } });
  const configured = new LiveAnalysis({ fs, source, profile: calibrated });
  const capture = configured.push(tone(0, fs), 0).frame;
  const makeFrame = profile => ({ ...capture, status: 'real', calibration: calibrationFor(profile, source) });
  assert.equal(meterReading(makeFrame(calibrated), 'LZeq', '1').unit, 'dB SPL validado');
  assert.equal(meterReading(makeFrame(estimated), 'LZeq', '1').unit, 'dB SPL estimado');
  assert.equal(meterReading(makeFrame(calibrated), 'LZeq', '60').warming, true);
  assert.equal(meterReading(makeFrame(calibrated), 'LZeq', '60').unit, 'dB SPL estimado');
  const changed = { ...source, gainId: 'changed physical gain' };
  assert.equal(calibrationFor(calibrated, changed).status, 'unavailable');
  const mismatched = new LiveAnalysis({ fs, source: changed, profile: calibrated });
  assert.equal(meterReading({ ...mismatched.push(tone(0, fs), 0).frame, status: 'real',
    calibration: calibrationFor(calibrated, changed) }, 'LZeq', '1').unit, 'dBFS');
  assert.throws(() => inputProfile({ ...source, knownUnprocessed: false }, { name: 'Invalid', offset,
    checked: calibrated.checked }));
});


test('single-channel references are explicit and live traces use measured data', () => {
  const target = createInstance('target');
  const spectrogram = createInstance('spectrogram');
  spectrogram.config.analysis.mode = 'difference';
  const live = { status: 'real', frequencies: [20, 100, 1000, 20000], spectrum: [-5, -18, -27, -36] };
  assert.match(graphReference(target, live), /curva objetivo/);
  assert.match(graphReference(spectrogram, live), /referencia del canal 1/);
  target.config.analysis.targetCurve = '100 -3\n1000 0\n20000 -5';
  live.spectralReference = new Float32Array([-42, -23, -12, -30]);
  assert.equal(graphReference(target, live), '');
  assert.equal(graphReference(spectrogram, live), '');
  const cache = {};
  const trace = targetTraces(live, target.config.analysis.targetCurve, cache);
  assert.deepEqual(trace.reference, [NaN, -3, 0, -5]);
  assert.ok(trace.response.every(Number.isNaN));
  assert.equal(cache.insufficient, true);
});

test('manual offset applies to each weighted raw metric and to retained history', () => {
  const chain = sourceIdentity({ contextHz: fs, track: { label: 'Micrófono interno', settings: { value: {} } } }, '');
  const profile = inputProfile(chain, { name: 'Micrófono interno', offset: 126 });
  const changed = sourceIdentity({ contextHz: fs, track: { label: 'USB', settings: { value: {} } } }, '');
  assert.equal(calibrationFor(profile, changed).status, 'unavailable');
  const { frame } = new LiveAnalysis({ fs, source: chain }).push(tone(0, fs), 0);
  const uncalibrated = { ...frame, status: 'real', calibration: { status: 'unavailable' } };
  const manual = { ...uncalibrated, calibration: calibrationFor(profile, chain) };
  for (const metric of Object.keys(metrics)) {
    const raw = meterReading(uncalibrated, metric, '1');
    const reading = meterReading(manual, metric, '1');
    assert.equal(raw.unit, 'dBFS');
    assert.equal(reading.unit, 'dB SPL estimado');
    assert.ok(Math.abs(reading.value - raw.value - 126) < .0001);
  }
  const history = { ...manual, meterHistory: [{ timeMs: frame.timeMs - 250, meters: frame.meters }] };
  const levels = levelHistory(history, { metric: 'LAF', integration: 'session', seconds: 6 });
  assert.equal(levels[0].value, meterReading(manual, 'LAF', 'session').value);
});
