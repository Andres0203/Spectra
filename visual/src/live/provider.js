import { Capture, devices } from '../capture/capture.js';
import { matchesProfile } from '../dsp/spectra-calibration.mjs';
import { noSignal } from '../providers.js';
import { SpectralArchive } from './dataset.js';
import { calibrationFor, readInputs, saveInputs, sourceIdentity } from './profiles.js';

// The worklet feeds the worker directly. The UI receives bounded display frames and diagnostics.
export class LiveProvider {
  constructor({ storage, notify, changed }) {
    Object.assign(this, { storage, notify, changed });
    this.inputs = readInputs(storage);
    this.archive = new SpectralArchive(globalThis.indexedDB);
    this.frame = noSignal.sample();
    this.id = 0;
    this.epoch = 0;
    this.history = [];
    this.spectrumHistory = [];
    this.feedbackHistory = [];
    this.meterHistory = [];
    this.historySlot = null;
    this.pending = new Map();
  }

  sample(now = performance.now()) {
    if (this.frame.status === 'real' && now - this.lastFrame > 1200) {
      this.invalidate('El análisis dejó de recibir muestras.');
    }
    return this.frame;
  }

  invalidate(reason) {
    this.epoch++;
    this.history = [];
    this.spectrumHistory = [];
    this.feedbackHistory = [];
    this.meterHistory = [];
    this.historySlot = null;
    this.frame = { status: 'invalid', id: ++this.id, reason };
    this.rejectPending(reason);
  }

  get active() { return Boolean(this.run); }

  get profile() { return this.inputs.profiles.find(profile => profile.id === this.inputs.selected); }

  get diagnostics() { return this.run?.diagnostics ?? this.previousDiagnostics; }

  async listDevices() { return (await devices(navigator.mediaDevices)).value ?? []; }

  updateInputs(values) {
    if (this.active) throw new Error('Detén la captura para modificar la entrada.');
    const inputs = { ...this.inputs, ...values };
    saveInputs(this.storage, inputs);
    if (inputs.deviceId !== this.inputs.deviceId || inputs.gain !== this.inputs.gain) this.lastSource = null;
    this.inputs = inputs;
  }

  get profileSource() { return this.run?.source ?? this.lastSource ?? this.profile; }

  saveProfile(profile) {
    const profiles = this.inputs.profiles.filter(item => item.id !== profile.id);
    if (profiles.length >= 24) throw new Error('Se alcanzó el límite de perfiles.');
    const inputs = { ...this.inputs, profiles: [...profiles, profile], selected: profile.id };
    saveInputs(this.storage, inputs);
    this.inputs = inputs;
    const run = this.run;
    if (run?.source) {
      run.calibration = calibrationFor(profile, run.source);
      if (this.frame.status === 'real') this.frame = { ...this.frame, calibration: run.calibration };
      this.changed();
    }
  }

  spectralReference() {
    if (this.frame.status !== 'real' || !this.frame.history?.length) return false;
    this.frame = { ...this.frame, spectralReference: this.frame.history.at(-1) };
    this.run.spectralReference = this.frame.spectralReference;
    this.changed();
    return true;
  }

  async start() {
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
        this.lastSource = run.source = sourceIdentity(config, this.inputs.gain, this.inputs.deviceId);
        const profile = this.profile && matchesProfile(this.profile, run.source) ? this.profile : null;
        run.calibration = calibrationFor(profile, run.source);
        worker.postMessage({ type: 'init', options: { fs: config.contextHz, sessionId, source: run.source, profile: profile && { ...profile, offset: null } },
          port: port2 }, [port2]);
      },
      report: (_id, data, _received, transport) => {
        const { validFrames, gaps, invalidObservations, rateHz } = data;
        run.diagnostics = { validFrames, gaps, invalidObservations, rateHz, missingMessages: transport.missingMessages };
      },
      event: (_id, name, detail) => {
        if (name === 'start-error') run.error = detail.message;
      },
      end: (_id, result) => {
        if (this.run !== run) return;
        this.previousDiagnostics = { ...run.diagnostics, resources: result.resources };
        this.finish(run, run.error ?? (result.reason === 'operator' || result.reason === 'cancelled' ? null :
          'Captura detenida: ' + result.reason));
      },
    } });
    this.changed();
    const started = await run.capture.start(48000, sessionId, { deviceId: this.inputs.deviceId, pcm: port1 });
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
    this.history = [];
    this.spectrumHistory = [];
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
        run.frequencies = Array.from(data.frequencies);
        run.historyStep = data.step * 2;
        run.blank = new Float32Array(run.frequencies.length).fill(NaN);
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
          this.spectrumHistory = [...this.spectrumHistory, ...blanks, values.spectrum].slice(-capacity);
          this.feedbackHistory = [...this.feedbackHistory, ...blanks.map(() => null), values.feedback].slice(-capacity);
          const meterSlot = Math.floor(timeMs / 250);
          if (this.meterHistory.at(-1)?.slot !== meterSlot) {
            this.meterHistory = [...this.meterHistory, { slot: meterSlot, timeMs, meters: values.meters }].slice(-241);
          }
          this.historySlot = slot;
          this.historyEnd = this.lastFrame;
        }
        this.frame = { ...values, status: 'real', id: ++this.id, epoch: this.epoch, timeMs,
          historyEndMs: this.historyEnd, historyIndex: this.historySlot, history: this.history, historyStepMs: run.historyStep,
          spectrumHistory: this.spectrumHistory, feedbackHistory: this.feedbackHistory, meterHistory: this.meterHistory,
          spectralReference: run.spectralReference,
          frequencies: run.frequencies, calibration: run.calibration,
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
      case 'offset':
      case 'reference-error':
        this.resolve('reference', data.offset, data.message);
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

  measure(reference) { return this.request('reference', { type: 'reference', reference }); }

  async label(hz, label) {
    const id = crypto.randomUUID();
    const example = await this.request(id, { type: 'example', id, hz, label });
    if (!await this.archive.add(example)) throw new Error('Archivo lleno. Exporta y borra los ejemplos para continuar.');
  }
}
