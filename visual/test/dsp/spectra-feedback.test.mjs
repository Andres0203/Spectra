import test from 'node:test';import assert from 'node:assert/strict';import {Spectrum} from '../../src/dsp/spectra-fft.mjs';import {FeedbackDetector} from '../../src/dsp/spectra-feedback.mjs';
const n=8192,fs=48000,s=new Spectrum(n,fs);const frame=(f=2510,a=.1,h=0)=>s.analyze(Float64Array.from({length:n},(_,i)=>a*Math.sin(2*Math.PI*f*i/fs)+h*Math.sin(4*Math.PI*f*i/fs)));
const run=(det,fn)=>{let r;for(let i=0;i<=20;i++)r=det.update(fn(i),i*.05);return r;};
test('persistent tone',()=>{const r=run(new FeedbackDetector(),()=>frame());assert.ok(Math.abs(r[0].hz-2510)<1);});
test('growing tone higher score',()=>{const a=run(new FeedbackDetector(),()=>frame())[0];const b=run(new FeedbackDetector(),i=>frame(2510,.02*10**(i/20)))[0];assert.ok(b.score>a.score);});
test('transient rejected',()=>{const d=new FeedbackDetector();assert.deepEqual(d.update(frame(),0),[]);assert.deepEqual(d.update(frame(2510,0),.05),[]);});
test('silence',()=>assert.deepEqual(run(new FeedbackDetector(),()=>frame(2510,0)),[]));
test('harmonic penalty',()=>{const r=run(new FeedbackDetector(),()=>frame(500,.1,.08));assert.ok(r.some(x=>Math.abs(x.hz-500)<1));assert.ok(!r.some(x=>Math.abs(x.hz-1000)<1));});
test('gap resets',()=>{const d=new FeedbackDetector();run(d,()=>frame());assert.deepEqual(d.update(frame(),2),[]);});
test('clipping resets',()=>{const d=new FeedbackDetector();run(d,()=>frame());assert.deepEqual(d.update(frame(2510,1.2),1.05),[]);assert.deepEqual(d.update(frame(),1.1),[]);});
test('invalid timestamp',()=>{const d=new FeedbackDetector();d.update(frame(),0);assert.throws(()=>d.update(frame(),0));});
test('only rising, sustained risk suggests a conservative manual cut', () => {
  const detector = new FeedbackDetector();
  const steady = run(detector, () => frame());
  assert.equal(steady[0].recommendation, null);
  detector.reset();
  const growing = run(detector, i => frame(2510, .002 * 10 ** (2 * i / 20)));
  assert.equal(growing[0].status, 'high');
  assert.deepEqual(growing[0].recommendation, {
    frequencyHz: growing[0].hz, gainDb: -2, q: null, manualOnly: true,
  });
  let settled;
  for (let i = 21; i <= 30; i++) settled = detector.update(frame(2510, .2), i * .05);
  assert.equal(settled[0].status, 'suspected');
  assert.equal(settled[0].recommendation, null);
});

test('brief loss keeps the track while clipping starts a new one', () => {
  const detector = new FeedbackDetector();
  const [before] = run(detector, () => frame());
  assert.deepEqual(detector.update(frame(2510, 0), 1.05), []);
  const [after] = detector.update(frame(), 1.10);
  assert.equal(after.id, before.id);
  assert.deepEqual(detector.update(frame(2510, 1.2), 1.15), []);
  let recovered;
  for (let i = 24; i <= 40; i++) recovered = detector.update(frame(), i * .05);
  assert.notEqual(recovered[0].id, before.id);
});
