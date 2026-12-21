import { TestSource } from './test-source.js';
import { accumulator, addSample, levels } from './signal.js';

export const workletUrl = new URL('./processor.js', import.meta.url);
const known = (value) => ({ state: 'known', value });
const unknown = { state: 'unknown' };
const unsupported = { state: 'unsupported' };

function inspect(target, method) {
  if (!target || typeof target[method] !== 'function') return unsupported;
  try {
    return known(target[method]());
  } catch (error) {
    return { ...unknown, error: describeError(error) };
  }
}

function describeError(error) {
  return { name: error.name, message: error.message, constraint: error.constraint ?? null };
}

export async function devices(media) {
  if (!media?.enumerateDevices) return unsupported;
  try {
    const list = await media.enumerateDevices();
    return known(list.filter(device => device.kind === 'audioinput').map(({ deviceId, groupId, label }) =>
      ({ deviceId, groupId, label: label || null })));
  } catch (error) {
    return { ...unknown, error: describeError(error) };
  }
}

export function trackEvidence(track) {
  return {
    label: track.label, state: track.readyState, muted: track.muted, enabled: track.enabled,
    constraints: inspect(track, 'getConstraints'), settings: inspect(track, 'getSettings'),
    capabilities: inspect(track, 'getCapabilities'),
  };
}

export class TransportMonitor {
  sequence = 0;
  missingMessages = 0;
  duplicates = 0;
  maxExcessDelayMs = 0;
  baseline = Infinity;

  observe(message, receivedMs) {
    if (message.sequence <= this.sequence) {
      this.duplicates++;
      return false;
    }
    this.missingMessages += message.sequence - this.sequence - 1;
    this.sequence = message.sequence;
    const offset = receivedMs - message.contextTimeSeconds * 1000;
    this.baseline = Math.min(this.baseline, offset);
    this.maxExcessDelayMs = Math.max(this.maxExcessDelayMs, offset - this.baseline);
    return true;
  }
}

export class Capture {
  active = null;

  constructor({ hooks, media = globalThis.navigator?.mediaDevices,
    Context = globalThis.AudioContext ?? globalThis.webkitAudioContext,
    Worklet = globalThis.AudioWorkletNode }) {
    Object.assign(this, { hooks, media, Context, Worklet });
  }

  async start(rateHz, segmentId, { deviceId = null, pcm = null, testSignal = null } = {}) {
    if (this.active) return false;
    const run = {
      segmentId, phase: 'starting', transport: new TransportMonitor(), listeners: new AbortController(),
      configuration: { requestedTrackHz: rateHz, requestedContextHz: rateHz, contextAttempts: [], mediaAttempts: [] },
    };
    this.active = run;
    const { hooks, media } = this;
    const event = (type, details = {}, severity = 'info') => hooks.event(segmentId, type, details, severity);
    const check = () => {
      if (run.cancelled) throw new DOMException('Inicio cancelado', 'AbortError');
    };
    try {
      if (!this.Context || (!testSignal && !media?.getUserMedia)) throw new Error('Se requiere un contexto seguro con Web Audio y micrófono.');
      const config = run.configuration;
      config.supportedConstraints = inspect(media, 'getSupportedConstraints');
      try {
        config.contextAttempts.push({ sampleRate: rateHz });
        run.context = new this.Context({ sampleRate: rateHz });
      } catch (error) {
        if (!['NotSupportedError', 'TypeError', 'RangeError'].includes(error.name)) throw error;
        config.contextAttempts[0].error = describeError(error);
        config.contextAttempts.push({});
        run.context = new this.Context();
      }
      const context = run.context;
      const resumed = context.resume().then(() => null, error => error);
      const listen = (target, type, handler) =>
        target.addEventListener(type, handler, { signal: run.listeners.signal });
      listen(context, 'statechange', () => {
        event('context-state', { state: context.state });
        if (run.phase === 'running' && context.state !== 'running') void this.stop('context-' + context.state);
      });
      config.contextHz = context.sampleRate;
      if (testSignal) {
        // Validate against the actual context rate before starting the graph.
        new TestSource(testSignal, context.sampleRate);
      } else {
        config.devicesBefore = await devices(media);
        check();
        const preferred = {
          sampleRate: { ideal: rateHz },
          ...(pcm ? {} : { channelCount: { ideal: 1 } }),
          ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
          autoGainControl: false, echoCancellation: false, noiseSuppression: false,
        };
        let constraints = { audio: preferred, video: false };
        for (;;) {
          const attempt = { constraints };
          config.mediaAttempts.push(attempt);
          event('permission-request', { constraints });
          try {
            run.stream = await media.getUserMedia(constraints);
            event('permission-result', { state: 'granted' });
            break;
          } catch (error) {
            attempt.error = describeError(error);
            event('permission-result', attempt.error, 'error');
            check();
            if (deviceId || error.name !== 'OverconstrainedError' || constraints.audio === true) throw error;
            constraints = { audio: true, video: false };
          }
        }
        check();
        run.track = run.stream.getAudioTracks()[0];
        if (!run.track) throw new Error('No se obtuvo una pista de audio.');
        for (const type of ['mute', 'unmute', 'ended']) {
          listen(run.track, type, () => {
            event('track-' + type, trackEvidence(run.track));
            if (type !== 'unmute') void this.stop('track-' + type);
          });
        }
        listen(media, 'devicechange', () => {
          const track = trackEvidence(run.track);
          event('device-change', { track });
          if (JSON.stringify(track.settings) !== JSON.stringify(config.track.settings)) {
            event('configuration-change', { track }, 'warning');
            void this.stop('configuration-change');
          }
        });
        config.track = trackEvidence(run.track);
        config.devicesAfter = await devices(media);
        check();
        const trackHz = config.track.settings.value?.sampleRate;
        config.rateMismatch = typeof trackHz === 'number' ? known(trackHz !== context.sampleRate) : unknown;
      }
      await context.audioWorklet.addModule(workletUrl);
      const resumeError = await resumed;
      if (resumeError) throw resumeError;
      check();
      if (context.state !== 'running' || (run.track && (run.track.muted || run.track.readyState !== 'live'))) {
        throw new Error('Contexto o pista sin captura activa.');
      }
      if (run.stream) run.source = context.createMediaStreamSource(run.stream);
      run.node = new this.Worklet(context, 'spectra-capture', {
        numberOfInputs: testSignal ? 0 : 1, channelCountMode: 'max', channelInterpretation: 'discrete',
        outputChannelCount: [1], processorOptions: { synthetic: false, testSignal },
      });
      run.node.port.onmessage = ({ data }) => {
        const receivedMs = performance.now();
        if (!data.final) run.node?.port.postMessage('ack');
        if (run.transport.observe(data, receivedMs)) {
          hooks.report(segmentId, data, receivedMs, run.transport, run.compromised);
        } else {
          event('duplicate-message', { sequence: data.sequence }, 'warning');
        }
        if (data.final) run.resolveFinal?.(true);
      };
      listen(run.node, 'processorerror', () => {
        event('processor-error', {}, 'error');
        void this.stop('processor-error');
      });
      if (pcm) {
        hooks.ready?.(config);
        run.node.port.postMessage({ pcm }, [pcm]);
      }
      run.startedMs = performance.now();
      run.phase = 'running';
      run.node.connect(context.destination);
      run.source?.connect(run.node);
      event('capture-start', { contextHz: config.contextHz, track: config.track });
      return true;
    } catch (error) {
      if (!run.cancelled) event('start-error', describeError(error), 'error');
      await this.release(run, run.cancelled ? 'cancelled' : 'start-error', false);
      return false;
    }
  }

  compare() {
    const run = this.active;
    if (run?.phase !== 'running' || !run.source) return null;
    // Probe the recent time-domain buffer once. Connect only to the silent processor graph
    // through a zero gain on this parallel branch so the analyser is pulled.
    if (run.probe) return null;
    const analyser = run.context.createAnalyser();
    analyser.fftSize = 1024; // Web Audio uses this property for time-domain buffer length too.
    const silence = run.context.createGain();
    silence.gain.value = 0;
    run.source.connect(analyser);
    analyser.connect(silence).connect(run.context.destination);
    run.probe = { analyser, silence };
    return new Promise(resolve => {
      run.probe.resolve = resolve;
      run.probe.timer = setTimeout(() => {
        const values = new Float32Array(analyser.fftSize);
        try {
          analyser.getFloatTimeDomainData(values);
          const result = accumulator();
          const valid = values.every(Number.isFinite);
          if (valid) for (const value of values) addSample(result, value);
          resolve({ frames: values.length, channelPolicy: 'AnalyserNode internal mono', ...levels(result, valid) });
        } catch (error) {
          resolve({ state: 'unknown', error: describeError(error) });
        } finally {
          this.removeProbe(run);
        }
      }, 120);
    });
  }

  removeProbe(run) {
    if (!run.probe) return;
    const { analyser, silence, timer, resolve } = run.probe;
    clearTimeout(timer);
    run.source.disconnect(analyser);
    analyser.disconnect();
    silence.disconnect();
    resolve?.(null);
    run.probe = null;
  }

  async stop(reason = 'operator') {
    const run = this.active;
    if (!run || run.phase === 'stopping') return false;
    const phase = run.phase;
    run.phase = 'stopping';
    if (phase === 'starting') {
      run.cancelled = true;
      // Permit no replacement start until an outstanding permission prompt settles.
      if (run.context && run.context.state !== 'closed') await run.context.close().catch(() => {});
      return true;
    }
    run.compromised = reason !== 'operator';
    if (run.track) run.configuration.trackAtStop = trackEvidence(run.track);
    if (run.track && JSON.stringify(run.configuration.trackAtStop.settings) !== JSON.stringify(run.configuration.track.settings)) {
      run.compromised = true;
      this.hooks.event(run.segmentId, 'configuration-change', { track: run.configuration.trackAtStop }, 'warning');
      if (reason === 'operator') reason = 'configuration-change';
    }
    this.removeProbe(run);
    const final = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 500);
      run.resolveFinal = value => {
        clearTimeout(timer);
        resolve(value);
      };
      run.node.port.postMessage('finish');
    });
    await this.release(run, reason, final);
    return true;
  }

  async release(run, reason, final) {
    run.phase = 'stopping';
    run.listeners.abort();
    this.removeProbe(run);
    run.source?.disconnect();
    run.node?.disconnect();
    if (run.node) {
      run.node.port.onmessage = null;
      run.node.port.close();
    }
    const tracks = run.stream?.getTracks() ?? [];
    for (const track of tracks) track.stop();
    let closeError = null;
    if (run.context && run.context.state !== 'closed') {
      try {
        await run.context.close();
      } catch (error) {
        closeError = describeError(error);
      }
    }
    this.active = null;
    this.hooks.end(run.segmentId, {
      configuration: run.configuration, reason, final, compromised: Boolean(run.compromised || !final),
      elapsedMs: run.startedMs === undefined ? null : performance.now() - run.startedMs,
      resources: { tracks: tracks.map(track => track.readyState), context: run.context?.state ?? 'not_applicable', closeError },
    });
  }
}
