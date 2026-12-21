import test from 'node:test';import assert from 'node:assert/strict';import {SPLMeter,Weighting} from '../../src/dsp/spectra-spl.mjs';
const fs=48000, tone=(f,n=fs*3)=>Float64Array.from({length:n},(_,i)=>Math.sin(2*Math.PI*f*i/fs));
const near=(a,b,t=.1)=>assert.ok(Math.abs(a-b)<t,`${a} vs ${b}`);
for(const weighting of ['A','C','Z'])test(`${weighting} 1kHz`,()=>{const m=new SPLMeter(fs,{weighting});m.push(tone(1000));near(m.read().leq,-3.0103);});
for(const [weighting,target] of [['A',-19.1],['C',-.3]])test(`${weighting} 100Hz`,()=>{const m=new SPLMeter(fs,{weighting});m.push(tone(100));near(m.read().leq+3.0103,target,.35);});
test('fast slow step',()=>{const m=new SPLMeter(fs,{weighting:'Z'});m.push(new Float64Array(fs/8).fill(1));near(m.read().fast,10*Math.log10(1-Math.exp(-1)));near(m.read().slow,10*Math.log10(1-Math.exp(-.125)));});
test('chunk invariance',()=>{const x=tone(400),a=new SPLMeter(fs),b=new SPLMeter(fs);a.push(x);for(let i=0;i<x.length;i+=127)b.push(x.subarray(i,i+127));assert.deepEqual(a.read(),b.read());});
test('offset peak reset silence',()=>{const m=new SPLMeter(fs,{weighting:'Z',offset:120});m.push([.5,-1]);near(m.read().peak,120);m.reset();assert.equal(m.read().leq,-Infinity);assert.equal(m.read().seconds,0);});
test('invalid input atomic',()=>{const m=new SPLMeter(fs);assert.throws(()=>m.push([1,NaN]));assert.equal(m.read().seconds,0);assert.throws(()=>new Weighting(fs,'X'));});
