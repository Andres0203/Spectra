import { parseCalibrationFile } from './calibration-file.js';
import { metrics } from '../registry.js';
import { createProfile, matchesProfile, parseCurve } from '../dsp/spectra-calibration.mjs';

const key = 'spectra.visual.input.v1';
export const defaultAppleGeneralOffset = 126;
const validText = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 100;
const finiteIn = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

export function localInstallation(storage) {
  const key = 'spectra.visual.calibration-installation.v1';
  try {
    const existing = storage.getItem(key);
    if (validText(existing)) return existing;
    const identity = globalThis.crypto.randomUUID();
    storage.setItem(key, identity);
    return identity;
  } catch { return null; }
}

export function sameProfileRoute(profile, source) {
  return matchesProfile(profile, source) && (!profile.installationId || profile.installationId === source.installationId);
}

export function sourceIdentity(configuration, gain, deviceId = '') {
  const settings = configuration.track.settings.value ?? {};
  const processing = [settings.autoGainControl, settings.echoCancellation, settings.noiseSuppression];
  const reportedId = settings.deviceId || deviceId;
  const label = configuration.track.label || '';
  const reportedGain = validText(gain);
  return {
    sourceId: reportedId || JSON.stringify(['system-input', label, settings.groupId || '']),
    sampleRate: configuration.contextHz,
    gainId: JSON.stringify([reportedGain ? gain.trim() : null, settings.sampleRate ?? null, settings.channelCount ?? null, ...processing]),
    knownUnprocessed: Boolean(settings.deviceId && !['default', 'communications'].includes(settings.deviceId) && reportedGain && processing.every(value => value === false)),
    defaultRoute: !deviceId,
    identified: Boolean(settings.deviceId && !['default', 'communications'].includes(settings.deviceId)),
    routeLabel: label,
    automaticProcessingActive: processing.some(value => value === true),
  };
}

export function verification(record) {
  if (!record || !Object.hasOwn(metrics, record.metric) || !validText(record.evidence) || !finiteIn(record.lower, 50, 139) ||
      !finiteIn(record.upper, record.lower + 1, 140)) return null;
  return { evidence: record.evidence.trim(), metric: record.metric, lower: record.lower, upper: record.upper };
}

export function inputProfile(source, { name, offset, curveText = '', checked = null,
  measurement = null, curveEnabled = true, microphone = '', serial = '', orientation = '', chain = '', calibrationFile = null }) {
  if (!validText(name)) throw new RangeError('Indica un nombre de perfil.');
  if (offset !== null && !finiteIn(offset, -100, 200)) throw new RangeError('Offset fuera de rango.');
  const check = verification(checked);
  if (checked && (!check || offset === null || !source.knownUnprocessed)) {
    throw new RangeError('La validación requiere rango, evidencia y procesamiento automático desactivado y reportado.');
  }
  const imported = calibrationFile && parseCalibrationFile(calibrationFile.name, calibrationFile.text, calibrationFile.convention);
  const profile = createProfile({ ...source, offset, curve: imported?.points ?? (curveText.trim() ? parseCurve(curveText) : []) });
  if (profile.curve.some(([, value]) => !finiteIn(value, -60, 60))) throw new RangeError('Corrección frecuencial fuera de rango (±60 dB).');
  const reference = measurement && finiteIn(measurement.referenceDb, 50, 140)
    && ['A', 'C', 'Z'].includes(measurement.weighting) && ['room', 'calibrator'].includes(measurement.mode)
    && (measurement.mode === 'room' || (finiteIn(measurement.toneHz, 990, 1010) && finiteIn(measurement.toneShare, .9, 1)))
    ? { referenceDb: measurement.referenceDb, weighting: measurement.weighting, mode: measurement.mode,
      ...(measurement.mode === 'calibrator' ? { toneHz: measurement.toneHz, toneShare: measurement.toneShare } : {}) }
    : null;
  return { ...profile, ...(reference ? { measurement: reference } : {}), name: name.trim(), checked: check, curveEnabled: curveEnabled !== false,
    microphone: validText(microphone) ? microphone.trim() : '', serial: validText(serial) ? serial.trim() : '',
    orientation: validText(orientation) ? orientation.trim() : '', chain: validText(chain) ? chain.trim() : '',
    installationId: validText(source.installationId) ? source.installationId : null,
    calibrationFile: imported && { name: imported.name, text: imported.text, convention: imported.convention } };
}

export function matchingProfile(inputs, source) {
  if (!source.identified || !source.installationId || inputs.selected === 'off') return null;
  const matches = inputs.profiles.filter(profile => profile.installationId === source.installationId && sameProfileRoute(profile, source));
  return matches.find(profile => profile.id === inputs.selected) ?? (matches.length === 1 ? matches[0] : null);
}

// Conservative allowlist: a generic/default/USB/Bluetooth label is not proof of an Apple internal mic.
// This is operator-confirmed, never a validated calibration or a frequency correction.
export function appleGeneralCalibration(inputs, source) {
  if (!source || inputs.selected === 'off' || source.automaticProcessingActive ||
      inputs.profiles.some(profile => sameProfileRoute(profile, source))) return null;
  const label = (source.routeLabel ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
  const internal = /^(?:(?:iphone|ipad)(?: built-in)? microphone|built-in (?:iphone|ipad) microphone|microfono (?:integrado )?(?:(?:del|de) )?(?:iphone|ipad))$/.test(label);
  const offset = inputs.appleGeneralOffset ?? defaultAppleGeneralOffset;
  return internal && finiteIn(offset, -100, 200) ? { status: 'estimated', offset, provenance: 'apple-general' } : null;
}

// Spectra adds the offset to dBFS RMS (a full-scale sine reads −3.01 dBFS).
// Other tools may report sensitivity as dBFS at a reference SPL (negative sign).
export function offsetConvention(offset) {
  if (!Number.isFinite(offset)) return 'dB SPL = dBFS RMS + offset. Un seno a plena escala mide −3,01 dBFS RMS.';
  const text = 'dB SPL = dBFS RMS + offset · 0 dBFS RMS ≙ ' + offset.toFixed(1) + ' dB SPL.';
  return offset < 40 ? text + ' Un offset tan bajo implica una sensibilidad inverosímil: comprueba si el valor de origen usa el signo opuesto.' : text;
}

export function calibrationFor(profile, source) {
  if (!profile || !sameProfileRoute(profile, source) || profile.offset === null) return { status: 'unavailable' };
  if (!profile.checked || !source.knownUnprocessed) return { status: 'estimated', offset: profile.offset };
  return { status: 'valid', offset: profile.offset, ...profile.checked };
}

export function readInputs(storage) {
  const fallback = { deviceId: '', gain: '', profiles: [], selected: '', fftSize: 8192, appleGeneralOffset: defaultAppleGeneralOffset };
  try {
    const data = JSON.parse(storage.getItem(key));
    return { appleGeneralOffset: finiteIn(data.appleGeneralOffset, -100, 200) ? data.appleGeneralOffset : defaultAppleGeneralOffset,
      fftSize: [2048, 4096, 8192, 16384].includes(data.fftSize) ? data.fftSize : 8192, deviceId: typeof data.deviceId === 'string' ? data.deviceId : '', gain: validText(data.gain) ? data.gain : '',
      selected: typeof data.selected === 'string' ? data.selected : '',
      profiles: (Array.isArray(data.profiles) ? data.profiles : []).slice(0, 24).flatMap(profile => {
        try {
          if (!validText(profile.id)) return [];
          return [{ id: profile.id, ...inputProfile({ ...profile, knownUnprocessed: true },
            { ...profile, curveText: profile.curve.map(point => point.join(' ')).join('\n'),
              checked: profile.checked }) }];
        } catch { return []; }
      }) };
  } catch { return fallback; }
}

export function saveInputs(storage, data) {
  storage.setItem(key, JSON.stringify(data));
}

// The file and its convention stay in the profile for later reactivation.
export function spectralProfile(profile) {
  return profile && { ...profile, offset: null, curve: profile.curveEnabled === false ? [] : profile.curve };
}
