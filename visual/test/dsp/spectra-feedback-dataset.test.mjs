import test from 'node:test';import assert from 'node:assert/strict';import {FeedbackDataset} from '../../src/dsp/spectra-feedback-dataset.mjs';import {Spectrum} from '../../src/dsp/spectra-fft.mjs';
const fft=new Spectrum(2048,48000),frame=fft.analyze(Float32Array.from({length:2048},(_,i)=>.1*Math.sin(2*Math.PI*1000*i/48000)));const fill=d=>{for(let i=0;i<4;i++)d.push(frame,i*.05);};const make=()=>new FeedbackDataset({frames:4,bins:9,maxExamples:2});
test('real FFT crop and timestamps',()=>{const d=make();fill(d);const id=d.capture({hz:1000},'s1');const e=JSON.parse(d.export()).examples[0];assert.equal(id,1);assert.equal(e.db.length,36);assert.equal(e.times.at(-1),0);assert.equal(e.label,'unlabeled');assert.ok(e.db[4]>e.db[0]);});
test('manual labels and deletion',()=>{const d=make();fill(d);const id=d.capture({hz:1000},'s1');d.label(id,'feedback');assert.equal(JSON.parse(d.export()).examples[0].label,'feedback');assert.throws(()=>d.label(id,'auto'));d.remove(id);assert.equal(JSON.parse(d.export()).examples.length,0);});
test('bounded examples',()=>{const d=make();fill(d);d.capture({hz:1000},'s');d.capture({hz:1000},'s');assert.equal(d.capture({hz:1000},'s'),null);});
test('gap and clipping clear history',()=>{const d=make();fill(d);d.push(frame,1);assert.equal(d.capture({hz:1000},'s'),null);d.push({...frame,clipped:1},1.1);assert.equal(d.history.length,0);});
test('invalid and edge candidates',()=>{const d=make();fill(d);assert.equal(d.capture({hz:10},'s'),null);assert.throws(()=>d.capture({hz:NaN},'s'));assert.throws(()=>d.push(frame,0));});
test('no raw PCM and independent copy',()=>{const d=make();fill(d);d.capture({hz:1000},'s');const before=d.export();d.reset();assert.equal(d.export(),before);assert.ok(!before.includes('pcm'));});

test('a low-frequency example moves the crop without inventing missing bins', () => {
  const detectorDataset = new FeedbackDataset();
  const fft = new Spectrum(8192, 48000);
  const low = fft.analyze(Float32Array.from({ length: 8192 }, (_, i) => .1 * Math.sin(2 * Math.PI * 90 * i / 48000)));
  for (let i = 0; i < 48; i++) detectorDataset.push(low, i * 2048 / 48000);
  assert.ok(detectorDataset.capture({ hz: 90 }, 'low'));
  const [example] = detectorDataset.examples;
  assert.equal(example.firstBin, 0);
  assert.equal(example.centerBin, Math.round(90 / low.binHz));
  assert.equal(example.db.length, 48 * 33);
  assert.ok(example.db[example.centerBin] > example.db.at(32));
});
