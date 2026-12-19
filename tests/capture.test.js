import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Capture } from '../lab/src/capture.js';

function fixture({ permission, rejectModule = false, rejectRate = false } = {}) {
  const track = Object.assign(new EventTarget(), {
    readyState: 'live', muted: false, enabled: true,
    getSettings: () => ({ sampleRate: 48000 }),
    stop() { this.readyState = 'ended'; },
  });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const media = Object.assign(new EventTarget(), {
    enumerateDevices: async () => [{ kind: 'audioinput', label: '' }],
    getUserMedia: async constraints => permission ? permission(constraints, stream) : stream,
  });
  const end = [];
  const events = [];
  const nodes = [];
  class Context extends EventTarget {
    constructor(config) {
      super();
      if (rejectRate && config?.sampleRate) throw new DOMException('unsupported', 'NotSupportedError');
      this.sampleRate = config?.sampleRate ?? 48000;
      this.state = 'suspended';
      this.audioWorklet = { addModule: async () => {
        if (rejectModule) throw new Error('module');
      } };
    }
    resume() { this.state = 'running'; return Promise.resolve(); }
    close() { this.state = 'closed'; return Promise.resolve(); }
    createMediaStreamSource() { return { connect() {}, disconnect() { this.disconnected = true; } }; }
  }
  class Worklet extends EventTarget {
    constructor() {
      super();
      nodes.push(this);
      this.port = {
        postMessage: message => {
          if (message === 'finish') queueMicrotask(() =>
            this.port.onmessage({ data: { sequence: 1, contextTimeSeconds: 1, final: true } }));
        },
        close() { this.closed = true; },
      };
    }
    connect() {}
    disconnect() { this.disconnected = true; }
  }
  const capture = new Capture({ hooks: { end: (id, data) => end.push({ id, ...data }),
    event: (id, type, details) => events.push({ id, type, details }), report() {} }, media, Context, Worklet });
  return { capture, track, nodes, end, events };
}

test('start/stop, release and reinitialization use distinct segments', async () => {
  const { capture, track, nodes, end } = fixture();
  assert.equal(await capture.start(48000, 'S1'), true);
  const run = capture.active;
  assert.equal(await capture.start(48000, 'other'), false);
  assert.equal(await capture.stop(), true);
  assert.equal(track.readyState, 'ended');
  assert.equal(run.source.disconnected, true);
  assert.equal(nodes[0].disconnected, true);
  assert.equal(nodes[0].port.closed, true);
  assert.equal(nodes[0].port.onmessage, null);
  assert.equal(end[0].resources.context, 'closed');
  assert.equal(end[0].final, true);
  track.readyState = 'live';
  assert.equal(await capture.start(44100, 'S2'), true);
  await capture.stop();
  assert.deepEqual(end.map(row => row.id), ['S1', 'S2']);
});

test('cancel while permission is pending; late stream is closed', async () => {
  let grant;
  const { capture, track, end } = fixture({
    permission: (_constraints, stream) => new Promise(resolve => { grant = () => resolve(stream); }),
  });
  const start = capture.start(48000, 'S1');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await capture.stop(), true);
  assert.equal(await capture.start(48000, 'other'), false);
  grant();
  assert.equal(await start, false);
  assert.equal(track.readyState, 'ended');
  assert.equal(end[0].reason, 'cancelled');
});

test('partial failure closes acquired resources', async () => {
  const { capture, track, end } = fixture({ rejectModule: true });
  assert.equal(await capture.start(48000, 'S1'), false);
  assert.equal(track.readyState, 'ended');
  assert.equal(end[0].resources.context, 'closed');
  assert.equal(capture.active, null);
});

test('denied permission is recorded without retry', async () => {
  const { capture, events, end } = fixture({
    permission: async () => { throw new DOMException('Denied', 'NotAllowedError'); },
  });
  assert.equal(await capture.start(48000, 'S1'), false);
  assert.equal(events.find(event => event.type === 'permission-result').details.name, 'NotAllowedError');
  assert.equal(end[0].configuration.mediaAttempts.length, 1);
});

test('unsupported context rate and track restrictions are recorded across fallback', async () => {
  const { capture, end } = fixture({ rejectRate: true, permission: async (constraints, stream) => {
    if (constraints.audio !== true) throw new DOMException('Rate', 'OverconstrainedError');
    return stream;
  } });
  assert.equal(await capture.start(96000, 'S1'), true);
  await capture.stop();
  const config = end[0].configuration;
  assert.equal(config.contextAttempts[0].error.name, 'NotSupportedError');
  assert.deepEqual(config.contextAttempts[1], {});
  assert.deepEqual(config.mediaAttempts[0].constraints.audio.sampleRate, { ideal: 96000 });
  assert.equal(config.mediaAttempts[1].constraints.audio, true);
  assert.equal(config.contextHz, 48000);
});
