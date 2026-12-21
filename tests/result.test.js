import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BlockMonitor } from '../lab/src/monitor.js';
import { Result, csvCell, csvFiles, limits } from '../lab/src/result.js';

const read = name => JSON.parse(readFileSync(new URL('../contracts/' + name, import.meta.url), 'utf8'));
const schema = read('lab-result.schema.json');
const example = read('lab-result.example.json');
const make = () => new Result({
  sessionId: 'simulated-fixture', software: { version: '0.1.0', commit: null, revisionState: 'unknown' },
  environment: { deviceModel: null }, now: () => 1000, utc: () => '2026-01-01T00:00:00.000Z',
});

test('contract required groups, architecture IDs and evidence enums', () => {
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  for (const key of schema.required) assert.ok(Object.hasOwn(example, key), key);
  assert.deepEqual(schema.properties.architecture.enum, ['ARCH-WEB', 'ARCH-NATIVE', 'ARCH-HYBRID']);
  assert.deepEqual(schema.$defs.evidence.enum, ['synthetic', 'simulated', 'physical']);
  assert.ok(!schema.properties.platformDiagnostics.required?.includes('webAudio'));
  assert.equal(example.captureSource.evidence, 'synthetic');
  assert.equal(example.software.commit, null);
  assert.equal(example.testResults[0].status, 'INCONCLUSO');
});

test('JSON and CSV derive from the same evidence and distinguish silence and invalidity', () => {
  const result = make();
  result.data.captureSource.evidence = 'simulated';
  const id = result.segment();
  const monitor = new BlockMonitor(48000);
  monitor.block(250, [new Float32Array(128)], 128);
  const report = { ...monitor.snapshot(true), currentFrame: 378, contextTimeSeconds: 378 / 48000, sequence: 1 };
  result.report(id, report, 1010, { missingMessages: 0, duplicates: 0, maxExcessDelayMs: 0 }, false);
  assert.equal(result.data.levels[0].state, 'silence');
  assert.equal(result.data.levels[0].peakLinear, 0);
  assert.equal(result.data.levels[0].peakDbfs, null);
  const before = result.data.integrity.segments[0];
  assert.ok(before.validFrames <= before.pcmFrames);
  assert.equal(before.validDurationSeconds, before.validFrames / 48000);
  result.end(id, { configuration: {}, reason: 'visibility-suspected', final: false, compromised: true, elapsedMs: 50, resources: {} });
  assert.equal(result.data.levels[0].state, 'invalid');
  assert.equal(result.data.levels[0].peakLinear, null);
  assert.equal(before.validFrames, 0);
  assert.equal(before.validDurationSeconds, 0);
  assert.equal(before.observedValidFrames, 128);
  assert.deepEqual(JSON.parse(JSON.stringify(result.data)), result.data);
  const files = csvFiles(result.data);
  assert.match(files.metrics, /simulated-fixture,ARCH-WEB,S1,250,378,128,48000,invalid,,,,/);
  assert.match(files.intervals, /invalid,visibility-suspected,true/);
  assert.match(files.segments, /elapsedMonotonicSeconds/);
  assert.doesNotMatch(JSON.stringify(result.data), /waveform|rawPcm|NaN|Infinity/);
  assert.equal(csvCell('a,"b"\nc'), '"a,""b""\nc"');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell(-48), '-48');
});

test('session buffers disclose caps without creating orphan segments', () => {
  const result = make();
  for (let index = 0; index < limits.events + 3; index++) result.event(null, 'test', {});
  assert.equal(result.data.events.length, limits.events);
  assert.equal(result.data.integrity.truncated.events, 3);
  for (let index = 0; index < limits.segments; index++) assert.ok(result.segment());
  assert.equal(result.segment(), null);
  assert.equal(result.data.integrity.truncated.segments, 1);
});
