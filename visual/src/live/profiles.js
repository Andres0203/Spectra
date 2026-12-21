import { metrics } from '../registry.js';
import { createProfile, matchesProfile, parseCurve } from '../dsp/spectra-calibration.mjs';

const key = 'spectra.visual.input.v1';
const validText = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 100;
const finiteIn = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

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
    knownUnprocessed: Boolean(settings.deviceId && reportedGain && processing.every(value => value === false)),
    defaultRoute: !reportedId,
  };
}

export function verification(record) {
  if (!record || !Object.hasOwn(metrics, record.metric) || !validText(record.evidence) || !finiteIn(record.lower, 50, 139) ||
      !finiteIn(record.upper, record.lower + 1, 140)) return null;
  return { evidence: record.evidence.trim(), metric: record.metric, lower: record.lower, upper: record.upper };
}

export function inputProfile(source, { name, offset, curveText = '', checked = null }) {
  if (!validText(name)) throw new RangeError('Indica un nombre de perfil.');
  if (offset !== null && !finiteIn(offset, -100, 200)) throw new RangeError('Offset fuera de rango.');
  const check = verification(checked);
  if (checked && (!check || offset === null || !source.knownUnprocessed)) {
    throw new RangeError('La validación requiere rango, evidencia y procesamiento automático desactivado y reportado.');
  }
  const profile = createProfile({ ...source, offset, curve: curveText.trim() ? parseCurve(curveText) : [] });
  if (profile.curve.some(([, value]) => !finiteIn(value, -60, 60))) throw new RangeError('Corrección frecuencial fuera de rango (±60 dB).');
  return { ...profile, name: name.trim(), checked: check };
}

export function calibrationFor(profile, source) {
  if (!profile || !matchesProfile(profile, source) || profile.offset === null) return { status: 'unavailable' };
  if (!profile.checked || !source.knownUnprocessed) return { status: 'estimated', offset: profile.offset };
  return { status: 'valid', offset: profile.offset, ...profile.checked };
}

export function readInputs(storage) {
  const fallback = { deviceId: '', gain: '', profiles: [], selected: '' };
  try {
    const data = JSON.parse(storage.getItem(key));
    return { deviceId: typeof data.deviceId === 'string' ? data.deviceId : '', gain: validText(data.gain) ? data.gain : '',
      selected: typeof data.selected === 'string' ? data.selected : '',
      profiles: (Array.isArray(data.profiles) ? data.profiles : []).slice(0, 24).flatMap(profile => {
        try {
          if (!validText(profile.id)) return [];
          return [{ id: profile.id, ...inputProfile({ ...profile, knownUnprocessed: true },
            { name: profile.name, offset: profile.offset, curveText: profile.curve.map(point => point.join(' ')).join('\n'),
              checked: profile.checked }) }];
        } catch { return []; }
      }) };
  } catch { return fallback; }
}

export function saveInputs(storage, data) {
  storage.setItem(key, JSON.stringify(data));
}
