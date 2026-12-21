import assert from 'node:assert/strict';
import test from 'node:test';
import { LiveAnalysis } from '../src/live/analysis.js';
import { calibrationFor, inputProfile, matchingProfile, sameProfileRoute } from '../src/live/profiles.js';
import { targetTraces } from '../src/graph-data.js';
import { diagnosticTrace } from '../src/variants.js';
import { octaveSmoothing } from '../src/spectrum.js';
import { targetCurveFor, targetPresets } from '../src/target-presets.js';
import { normalizeConfig } from '../src/registry.js';

test('direct DFT verifies the reported sub-bass separately from DC, using the same continuous PCM', () => {
  const dc = 10 ** (-89.4 / 20);
  const tone = Math.sqrt(2 * 10 ** (-64.9 / 10));
  const rate = 48000;
  const fftSize = 8192;
  const make = (withTone, start) => Float32Array.from({ length: fftSize }, (_, index) =>
    dc + (withTone ? tone * Math.sin(2 * Math.PI * 60 * (start + index) / rate) : 0));
  const analysis = new LiveAnalysis({ fs: rate });
  analysis.push(make(false, 2000), 2000);
  const quiet = analysis.audit();
  assert.equal(quiet.startSample, 2000);
  assert.equal(quiet.endSample, 2000 + fftSize);
  assert.ok(Math.abs(20 * Math.log10(quiet.removedDc) + 89.4) < .01);
  assert.ok(quiet.bandPower < 1e-22 && quiet.fftBandPower < 1e-22);
  analysis.invalidate();
  analysis.push(make(true, 18384), 18384);
  const withTone = analysis.audit();
  assert.ok(Math.abs(10 * Math.log10(withTone.bandPower) + 64.9) < .1);
  assert.ok(Math.abs(10 * Math.log10(withTone.bandPower / withTone.fftBandPower)) < .001);
  assert.ok(withTone.rms > 10 * Math.abs(withTone.mean));
  analysis.invalidate();
  assert.throws(() => analysis.audit(), /continua/);
});

const grid = Array.from({ length: 120 }, (_, i) => 20 * 1000 ** (i / 119));
const fauxFrame = (spectrum, timeMs = 0) => ({ status: 'real', timeMs, epoch: 1, frequencies: grid, spectrum });

test('Target presets preserve the original curve when smoothing the measured trace and optionally the reference', () => {
  const custom = '20 0\n80 3\n200 0\n2400 -3\n20000 -8';
  assert.deepEqual(targetPresets, ['Flat', 'FOH Neutral', 'FOH Warm', 'Live Punch', 'Speech', 'Custom']);
  const builtins = targetPresets.slice(0, -1).map(preset => targetCurveFor(preset, custom));
  assert.equal(new Set(builtins).size, 5);
  assert.equal(targetCurveFor('Custom', custom), custom);
  const levels = grid.map((_, i) => -45 + 4 * Math.sin(i / 2));
  const frame = fauxFrame(levels);
  const cache = {};
  const original = targetTraces(frame, custom, cache);
  for (const smoothing of octaveSmoothing.slice(1)) {
    const trace = targetTraces(frame, custom, cache, { smoothing, smoothTarget: false });
    assert.deepEqual(trace.reference, original.reference);
  }
  const smoothed = targetTraces(frame, custom, cache, { smoothing: '1/3', smoothTarget: true });
  assert.notDeepEqual(smoothed.reference, original.reference);
  assert.notDeepEqual(smoothed.response, original.response);
  assert.deepEqual(targetTraces(frame, custom, cache).reference, original.reference);
  const edited = normalizeConfig('target', { analysis: { targetPreset: 'Custom', targetCurve: custom,
    smoothing: '1/24', averageSeconds: .2, smoothTarget: true } }).analysis;
  assert.equal(edited.targetCurve, custom);
  assert.equal(edited.smoothing, '1/24');
  assert.equal(edited.averageSeconds, .2);
});

test('diagnostics average in power, then compare differences or calculate dB dispersion', () => {
  const first = grid.map(() => -40);
  const second = grid.map(() => -20);
  const frame = { ...fauxFrame(second, 1000), history: [first, second], historyIndex: 10, historyStepMs: 1000 };
  const expected = -20 + 10 * Math.log10(1 - Math.exp(-1) * .99);
  const options = { seconds: '6', smoothing: '1/3', averageSeconds: 1 };
  const value = (mode, config = {}) => diagnosticTrace(frame, { ...options, ...config, mode }, {})[40];
  assert.ok(Math.abs(value('balance') - expected) < 1e-5);
  assert.ok(Math.abs(value('drift') - (expected + 40)) < 1e-5);
  assert.ok(Math.abs(value('stability') - (expected + 40) / 2) < 1e-5);
  assert.equal(value('drift', { averageSeconds: 0, smoothing: 'Off' }), 20);
  const peak = grid.map((_, index) => index === 40 ? -5 : -60);
  const localized = { ...frame, history: [first, peak] };
  assert.ok(diagnosticTrace(localized, { ...options, mode: 'balance' }, {})[40] <
    diagnosticTrace(localized, { ...options, mode: 'balance', smoothing: 'Off' }, {})[40]);
  assert.equal(normalizeConfig('diagnostics', { analysis: { smoothing: '1/48', averageSeconds: .2 } }).analysis.smoothing, '1/48');
});

test('iPhone and iPad profiles are isolated even if a browser reports the same route and gain', () => {
  const device = installationId => ({ sourceId: 'identical-id', gainId: 'fixed', sampleRate: 48000,
    identified: true, installationId });
  const ipad = device('ipad');
  const iphone = device('iphone');
  const profile = { id: 'p1', ...inputProfile(ipad, { offset: 126, name: 'iPad' }) };
  const profiles = { selected: profile.id, profiles: [profile] };
  assert.equal(matchingProfile(profiles, ipad), profile);
  assert.equal(matchingProfile(profiles, iphone), null);
  assert.equal(sameProfileRoute(profile, iphone), false);
  assert.equal(calibrationFor(profile, iphone).status, 'unavailable');
  assert.equal(matchingProfile({ ...profiles, profiles: [{ ...profile, installationId: null }] }, ipad), null);
  assert.equal(matchingProfile(profiles, { ...ipad, identified: false }), null);
});
