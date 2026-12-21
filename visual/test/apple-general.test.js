import assert from 'node:assert/strict';
import test from 'node:test';
import { appleGeneralCalibration, inputProfile, readInputs, sourceIdentity } from '../src/live/profiles.js';
import { LiveProvider } from '../src/live/provider.js';
import { meterReading } from '../src/providers.js';

const storage = () => ({ getItem() { return this.value ?? null; }, setItem(_key, value) { this.value = value; } });
const source = (label, settings = {}) => sourceIdentity({ contextHz: 48000, track: { label, settings: { value: settings } } }, '');

test('Apple General defaults to provisional +126, and never auto-validates or applies to unknown/external routes', () => {
  const inputs = readInputs(storage());
  assert.equal(inputs.appleGeneralOffset, 126);
  for (const label of ['Micrófono del iPhone', 'iPad Microphone', 'Micrófono integrado del iPad']) {
    assert.deepEqual(appleGeneralCalibration(inputs, source(label)), { status: 'estimated', offset: 126, provenance: 'apple-general' });
  }
  for (const label of ['', 'USB', 'Focusrite Scarlett', 'AirPods', 'Ruta del sistema', 'iPhone Bluetooth Microphone']) {
    assert.equal(appleGeneralCalibration(inputs, source(label)), null);
  }
  assert.equal(appleGeneralCalibration(inputs, source('iPhone Microphone', { autoGainControl: true })), null);
  assert.equal(appleGeneralCalibration({ ...inputs, selected: 'off' }, source('iPad Microphone')), null);
});

test('matching individual profiles retain priority, including on unidentified inputs', () => {
  const inputs = readInputs(storage());
  const mic = source('Micrófono del iPhone');
  const profile = { id: 'phone', ...inputProfile(mic, { name: 'iPhone', offset: 125.3 }) };
  assert.equal(appleGeneralCalibration({ ...inputs, profiles: [profile] }, mic), null);
  assert.equal(appleGeneralCalibration({ ...inputs, profiles: [profile] }, source('iPad Microphone')).offset, 126);
  const live = new LiveProvider({ storage: storage(), notify() {}, changed() {} });
  live.inputs = { ...inputs, profiles: [profile] };
  live.run = { source: mic, phase: 'running', calibration: { status: 'unavailable' } };
  assert.equal(live.pendingInputProfile, profile);
  assert.equal(live.pendingAppleGeneral, null);
  assert.ok(live.confirmInputProfile());
  assert.equal(live.run.calibration.offset, 125.3);
});

test('confirmation is capture-local, editable offset persists, readings are estimated, and individual profile replaces it', () => {
  const local = storage();
  const live = new LiveProvider({ storage: local, notify() {}, changed() {} });
  const mic = source('iPad Microphone');
  const run = () => ({ source: mic, phase: 'running', calibration: { status: 'unavailable' } });
  live.run = run();
  live.frame = { status: 'real', calibration: live.run.calibration, meters: { A: { unit: 'dBFS', leq: -60 } } };
  assert.equal(meterReading(live.frame, 'LAeq', 'session').unit, 'dBFS');
  assert.ok(live.confirmAppleGeneral());
  assert.equal(meterReading(live.frame, 'LAeq', 'session').value, 66);
  assert.equal(meterReading(live.frame, 'LAeq', 'session').unit, 'dB SPL estimado');
  live.setAppleGeneralOffset(125.5);
  assert.equal(readInputs(local).appleGeneralOffset, 125.5);
  assert.equal(meterReading(live.frame, 'LAeq', 'session').value, 65.5);
  assert.ok(live.clearAppleGeneral());
  assert.equal(meterReading(live.frame, 'LAeq', 'session').unit, 'dBFS');
  live.run = run();
  assert.equal(live.appleGeneralActive, false);
  assert.ok(live.confirmAppleGeneral());
  const personal = { id: 'ipad', ...inputProfile(mic, { name: 'Individual', offset: 124.5 }) };
  live.saveProfile(personal);
  assert.equal(live.appleGeneralActive, false);
  assert.equal(live.run.calibration.offset, 124.5);
  assert.equal(live.pendingAppleGeneral, null);
  assert.throws(() => live.setAppleGeneralOffset(NaN));
});
