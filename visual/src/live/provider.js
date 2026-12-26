import { referenceKey, representation, spectralSeries } from '../spectral-display.js';
import { bandKey } from './bands.js';
import { fftSizes } from './analysis.js';
import { Capture, devices } from '../capture/capture.js';
import { noSignal } from '../providers.js';
import { noticeId, recentNoticeLimit, SpectralArchive } from './dataset.js';
import { appleGeneralCalibration, calibrationFor, localInstallation, matchingProfile, readInputs, sameProfileRoute, saveInputs, sourceIdentity, spectralProfile } from './profiles.js';

// The worklet feeds the worker directly. The UI receives bounded display frames and diagnostics.
export class LiveProvider {
  constructor({ storage, notify, changed }) {
    Object.assign(this, { storage, notify, changed });
    this.inputs = readInputs(storage);
    this.installationId = localInstallation(storage);
    this.archive = new SpectralArchive(globalThis.indexedDB);
    this.frame = noSignal.sample();
    this.id = 0;
    this.epoch = 0;
    this.bandHistory = {};
    this.history = [];
    this.narrowHistory = [];
    this.feedbackHistory = [];
    this.meterHistory = [];
    this.historySlot = null;
    this.pending = new Map();
    this.feedbackNotices = new Map();
  }

  sample(now = performance.now()) {
    if (this.frame.status === 'real' && now - this.lastFrame > 1200) {
      this.invalidate('El análisis dejó de recibir muestras.');
    }
    return this.frame;
  }

  invalidate(reason) {
    this.epoch++;
    this.bandHistory = {};
    this.history = [];
    this.narrowHistory = [];
    this.feedbackHistory = [];
    this.meterHistory = [];
    this.historySlot = null;
    this.frame = { status: 'invalid', id: ++this.id, reason };
    this.rejectPending(reason);
  }

  setModules(modules) {
    const requests = new Map();
    const archives = new Set();
    for (const module of modules) {
      const { bandWidth, averageSeconds } = module.config.analysis;
      if (representation(module.type, module.config.analysis) !== 'bands') continue;
      const key = bandKey(bandWidth, averageSeconds);
      requests.set(key, { fraction: bandWidth, seconds: averageSeconds });
      if (module.type !== 'rta' && module.type !== 'target') archives.add(key);
    }
    const next = [...requests.values()];
    if (JSON.stringify(next) !== JSON.stringify(this.bandRequests)) {
      this.bandRequests = next;
      if (this.run?.source) this.run.worker.postMessage({ type: 'band-requests', requests: next });
    }
    this.bandArchives = archives;
  }

  get fftSize() { return this.run?.fftSize ?? this.inputs.fftSize ?? 8192; }

  setResolution(fftSize) {
    if (!fftSizes.includes(fftSize)) throw new RangeError('Resolución FFT inválida.');
    const inputs = { ...this.inputs, fftSize };
    saveInputs(this.storage, inputs);
    this.inputs = inputs;
    if (this.run?.source && this.run.phase !== 'stopping') this.run.worker.postMessage({ type: 'resolution', fftSize });
    this.changed();
  }

  get active() { return Boolean(this.run); }

  get profile() { return this.run?.profile ?? this.inputs.profiles.find(profile => profile.id === this.inputs.selected); }

  get pendingInputProfile() {
    const source = this.run?.source;
    if (source?.digital || !source || this.run.profile || this.run.phase === 'stopping' || this.inputs.selected === 'off') return null;
    const matches = this.inputs.profiles.filter(profile => sameProfileRoute(profile, source) &&
      (!source.identified || !profile.installationId));
    return matches.find(profile => profile.id === this.inputs.selected) ?? (matches.length === 1 ? matches[0] : null);
  }

  confirmInputProfile() {
    const profile = this.pendingInputProfile;
    if (!profile) return false;
    const installationId = this.run.source.installationId;
    if (!profile.installationId && installationId) {
      this.saveProfile({ ...profile, installationId });
    } else this.applyProfile(profile);
    return true;
  }

  get appleGeneralActive() { return this.run?.calibration?.provenance === 'apple-general'; }

  get pendingAppleGeneral() {
    const run = this.run;
    return !run?.source?.digital && run?.phase === 'running' && !run.profile && !this.appleGeneralActive
      ? appleGeneralCalibration(this.inputs, run.source) : null;
  }

  updateCalibration(calibration) {
    this.run.calibration = calibration;
    if (this.frame.status === 'real') this.frame = { ...this.frame, calibration };
    this.changed();
  }

  confirmAppleGeneral() {
    const calibration = this.pendingAppleGeneral;
    if (!calibration) return false;
    this.updateCalibration(calibration);
    return true;
  }

  clearAppleGeneral() {
    if (!this.appleGeneralActive || this.run.phase === 'stopping') return false;
    this.updateCalibration({ status: 'unavailable' });
    return true;
  }

  setAppleGeneralOffset(offset) {
    if (!Number.isFinite(offset) || offset < -100 || offset > 200) throw new RangeError('Offset fuera de rango.');
    const inputs = { ...this.inputs, appleGeneralOffset: Math.round(offset * 10) / 10 };
    saveInputs(this.storage, inputs);
    this.inputs = inputs;
    if (this.appleGeneralActive && this.run.phase !== 'stopping') {
      this.updateCalibration(appleGeneralCalibration(inputs, this.run.source) ?? { status: 'unavailable' });
    } else this.changed();
  }

  applyProfile(profile) {
    const run = this.run;
    if (!run?.source || run.source.digital || !sameProfileRoute(profile, run.source)) return;
    const previous = spectralProfile(run.profile);
    const next = spectralProfile(profile);
    const sameCurve = JSON.stringify(previous?.curve ?? []) === JSON.stringify(next.curve);
    run.profile = profile;
    if (!sameCurve) {
      run.worker.postMessage({ type: 'profile', profile: next });
    }
    this.updateCalibration(calibrationFor(profile, run.source));
  }

  get diagnostics() { return this.run?.diagnostics ?? this.previousDiagnostics; }

  async listDevices({ permission = false } = {}) {
    const media = navigator.mediaDevices;
    let stream;
    try {
      if (permission && !this.active) stream = await media.getUserMedia({ audio: true, video: false });
      const list = (await devices(media)).value ?? [];
      const knownLabels = new Map((this.reportedDevices ?? []).map(item => [item.deviceId, item.label]));
      const available = list.map(item => ({ ...item, label: item.label || knownLabels.get(item.deviceId) || null }));
      if (available.some(item => item.label)) this.reportedDevices = available;
      return available;
    } finally {
      for (const track of stream?.getTracks() ?? []) track.stop();
    }
  }

  updateInputs(values) {
    if (this.active) throw new Error('Detén la captura para modificar la entrada.');
    const inputs = { ...this.inputs, ...values };
    saveInputs(this.storage, inputs);
    if (inputs.deviceId !== this.inputs.deviceId || inputs.gain !== this.inputs.gain) this.lastSource = null;
    this.inputs = inputs;
  }

  get profileSource() {
    return this.run?.source?.digital ? null : this.run?.source ?? this.lastSource ?? this.profile;
  }

  saveProfile(profile) {
    const profiles = this.inputs.profiles.filter(item => item.id !== profile.id);
    if (profiles.length >= 24) throw new Error('Se alcanzó el límite de perfiles.');
    const inputs = { ...this.inputs, profiles: [...profiles, profile], selected: profile.id };
    saveInputs(this.storage, inputs);
    this.inputs = inputs;
    this.applyProfile(profile);
  }

  spectralReference(analysis) {
    if (this.frame.status !== 'real') return false;
    const spectrum = spectralSeries(this.frame, 'spectrogram', analysis, {});
    const row = spectrum.history?.at(-1);
    if (!row?.some(Number.isFinite)) return false;
    const key = referenceKey(analysis);
    const references = new Map(this.run.spectralReferences);
    references.set(key, row);
    if (references.size > 24) references.delete(references.keys().next().value);
    this.run.spectralReferences = references;
    this.frame = { ...this.frame, spectralReferences: references };
    this.changed();
    return true;
  }

  async start(testSignal = null) {
    if (this.run) return false;
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    const { port1, port2 } = new MessageChannel();
    this.frame = noSignal.sample();
    const run = { worker, phase: 'starting', diagnostics: null };
    this.run = run;
    const sessionId = crypto.randomUUID();
    worker.onmessage = ({ data }) => { if (this.run === run) this.receive(run, data); };
    worker.onerror = () => this.failed(run, 'No se pudo ejecutar el análisis local.');
    worker.onmessageerror = worker.onerror;
    run.capture = new Capture({ hooks: {
      ready: config => {
        let profile = null;
        if (testSignal) {
          run.source = { digital: testSignal.kind, routeLabel: 'Generador digital' };
        } else {
          if (config.devicesAfter.value?.some(item => item.label)) this.reportedDevices = config.devicesAfter.value;
          this.lastSource = run.source = { ...sourceIdentity(config, this.inputs.gain, this.inputs.deviceId),
            installationId: this.installationId };
          run.captureEvidence = { requested: config.mediaAttempts.at(-1)?.constraints.audio,
            reported: config.track.settings.value };
          profile = matchingProfile(this.inputs, run.source);
        }
        run.profile = profile;
        run.calibration = calibrationFor(profile, run.source);
        worker.postMessage({ type: 'init', options: { fs: config.contextHz, fftSize: this.inputs.fftSize ?? 8192, sessionId, source: run.source, bandRequests: this.bandRequests ?? [], profile: spectralProfile(profile) },
          port: port2 }, [port2]);
      },
      report: (_id, data, _received, transport) => {
        const { validFrames, gaps, invalidObservations, rateHz } = data;
        run.diagnostics = { validFrames, gaps, invalidObservations, rateHz, missingMessages: transport.missingMessages };
      },
      event: (_id, name, detail) => {
        if (name === 'start-error') run.error = detail.message;
        if (name === 'device-change' && run.source && (!run.source.identified || this.appleGeneralActive)) {
          void run.capture.stop('configuration-change');
        }
      },
      end: (_id, result) => {
        if (this.run !== run) return;
        this.previousDiagnostics = { ...run.diagnostics, resources: result.resources };
        this.finish(run, run.error ?? (result.reason === 'operator' || result.reason === 'cancelled' ? null :
          'Captura detenida: ' + result.reason));
      },
    } });
    this.changed();
    const started = await run.capture.start(48000, sessionId, { deviceId: this.inputs.deviceId, pcm: port1, testSignal });
    if (this.run !== run) {
      port1.close();
      port2.close();
      return false;
    }
    if (run.phase === 'starting') run.phase = 'running';
    this.changed();
    return started;
  }

  failed(run, message) {
    if (this.run !== run) return;
    run.error = message;
    run.phase = 'stopping';
    this.invalidate(message);
    void run.capture.stop('worker-error');
  }

  async stop() {
    const run = this.run;
    if (!run || run.phase === 'stopping') return;
    run.phase = 'stopping';
    this.frame = noSignal.sample();
    this.changed();
    // Keep the run reserved until a pending browser permission prompt settles.
    await run.capture.stop();
  }

  finish(run, message) {
    run.worker.terminate();
    this.run = null;
    this.bandHistory = {};
    this.history = [];
    this.narrowHistory = [];
    this.feedbackHistory = [];
    this.meterHistory = [];
    this.historySlot = null;
    this.epoch++;
    this.frame = message ? { status: 'invalid', reason: message, id: ++this.id } : noSignal.sample();
    this.rejectPending(message ?? 'Captura detenida.');
    this.changed();
    if (message) this.notify(message);
  }

  rejectPending(reason) {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error(reason));
    }
    this.pending.clear();
  }

  receive(run, data) {
    if (run.phase === 'stopping') return;
    switch (data.type) {
      case 'ready':
        if (run.fftSize && (run.fftSize !== data.fftSize || data.profileChanged)) {
          // A different frequency grid invalidates histories and differential references.
          this.epoch++;
          this.bandHistory = {};
          this.history = [];
          this.narrowHistory = [];
          this.feedbackHistory = [];
          this.meterHistory = [];
          this.historySlot = null;
          run.spectralReferences = null;
          this.frame = noSignal.sample();
          this.rejectPending('Cambió la configuración espectral.');
        }
        run.fftSize = data.fftSize;
        run.sampleRate = data.sampleRate;
        run.frequencies = Array.from(data.frequencies);
        run.bandGrids = data.bands;
        run.historyStep = data.step * Math.max(1, Math.round(85 / data.step));
        run.blank = new Float32Array(run.frequencies.length).fill(NaN);
        break;
      case 'feedback-notices':
        for (const notice of data.notices) {
          const key = noticeId(notice.event);
          this.feedbackNotices.set(key, notice);
          if (this.feedbackNotices.size > recentNoticeLimit) {
            this.feedbackNotices.delete(this.feedbackNotices.keys().next().value);
          }
        }
        break;
      case 'frame': {
        run.worker.postMessage({ type: 'display-ack' });
        const { row, timeMs, ...values } = data.frame;
        this.lastFrame = performance.now();
        const slot = Math.floor(timeMs / run.historyStep + 1e-6);
        if (this.historySlot !== slot) {
          const capacity = Math.ceil(60000 / run.historyStep);
          const missing = this.historySlot === null ? 0 : Math.max(0, slot - this.historySlot - 1);
          const blanks = Array(Math.min(missing, capacity - 1)).fill(run.blank);
          this.history = [...this.history, ...blanks, row].slice(-capacity);
          this.narrowHistory = [...this.narrowHistory, ...blanks, values.spectrum].slice(-capacity);
          this.feedbackHistory = [...this.feedbackHistory, ...blanks.map(() => null), values.feedback].slice(-capacity);
          const meterSlot = Math.floor(timeMs / 250);
          if (this.meterHistory.at(-1)?.slot !== meterSlot) {
            this.meterHistory = [...this.meterHistory, { slot: meterSlot, timeMs, meters: values.meters }].slice(-241);
          }
          this.bandHistory = Object.fromEntries(Array.from(this.bandArchives ?? [], key => [
            key, [...(this.bandHistory[key] ?? []), ...blanks.map(() => null),
              values.bandTraces[key]?.levels ?? null].slice(-capacity),
          ]));
          this.historySlot = slot;
          this.historyEnd = this.lastFrame;
        }
        this.frame = { ...values, status: 'real', id: ++this.id, epoch: this.epoch, timeMs,
          historyEndMs: this.historyEnd, historyIndex: this.historySlot, history: this.history, narrowHistory: this.narrowHistory, historyStepMs: run.historyStep,
          digital: run.source.digital, bandHistory: this.bandHistory, bandGrids: run.bandGrids, psd: row,
          feedbackHistory: this.feedbackHistory, meterHistory: this.meterHistory,
          spectralReferences: run.spectralReferences,
          fftSize: run.fftSize, fftHz: run.sampleRate / run.fftSize, frequencies: run.frequencies, calibration: run.calibration,
        };
        break;
      }
      case 'fatal':
        this.failed(run, data.message);
        break;
      case 'invalid':
      case 'error':
        this.invalidate(data.reason ?? data.message);
        break;
      case 'audit':
        this.resolve(data.id, data.result, data.message);
        break;
      case 'summary':
        this.resolve(data.id, data.result, data.message);
        break;
      case 'offset':
        if (data.referenceQuality) this.references = [...this.references ?? [], data.referenceQuality].slice(-10);
      // falls through
      case 'reference-error':
        this.resolve('reference', data.referenceQuality ?? data.offset, data.message);
        break;
      case 'example':
        this.resolve(data.id, data.example, data.example ? null : data.message ?? 'Se necesitan más cuadros espectrales válidos en esa frecuencia.');
        break;
    }
  }

  resolve(id, value, error) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if (error) entry.reject(new Error(error));
    else entry.resolve(value);
  }

  request(id, data) {
    if (this.run?.phase !== 'running' || this.frame.status !== 'real') return Promise.reject(new Error('Se requiere captura válida.'));
    if (this.pending.has(id)) return Promise.reject(new Error('Ya hay una operación pendiente.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (id === 'reference') this.run?.worker.postMessage({ type: 'cancel-reference' });
        this.resolve(id, null, 'La captura no produjo datos suficientes.');
      }, 3000);
      this.pending.set(id, { resolve, reject, timer });
      this.run.worker.postMessage(data);
    });
  }

  summary() {
    const id = crypto.randomUUID();
    return this.request(id, { type: 'summary', id });
  }

  audit() {
    const id = crypto.randomUUID();
    return this.request(id, { type: 'audit', id });
  }

  measure(reference, options) { return this.request('reference', { type: 'reference', reference, options }); }

  async recentFeedback() {
    const inMemory = Array.from(this.feedbackNotices.values(), ({ event }) => event).reverse();
    const saved = await this.archive.recentNotices();
    const labelled = new Map(saved.map(notice => [noticeId(notice.event), notice]));
    const unique = new Map(inMemory.map(event => {
      const key = noticeId(event);
      const { label, labelSource } = labelled.get(key) ?? {};
      return [key, { event, label, labelSource }];
    }));
    for (const notice of saved) {
      const key = noticeId(notice.event);
      if (!unique.has(key)) unique.set(key, notice);
    }
    return [...unique.values()].slice(0, recentNoticeLimit);
  }

  // A warning that ran out on screen is stored as a false positive, marked as
  // automatic. It never replaces a label, and leaves room for manual examples.
  async autoLabel(event) {
    const spectrum = this.feedbackNotices.get(noticeId(event))?.spectrum;
    if (spectrum) await this.archive.autoLabelNotice(event, spectrum);
  }

  async label(hz, label, event) {
    if (event) {
      const spectrum = this.feedbackNotices.get(noticeId(event))?.spectrum;
      const saved = await this.archive.labelNotice(event, label, spectrum);
      if (saved === null) throw new Error('El espectro de ese aviso ya no está disponible.');
      if (saved) return;
    } else {
      const id = crypto.randomUUID();
      const example = await this.request(id, { type: 'example', id, hz, label });
      if (await this.archive.add(example)) return;
    }
    throw new Error('Archivo lleno. Exporta y borra los ejemplos para continuar.');
  }
}
