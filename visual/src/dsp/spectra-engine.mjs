import {Spectrum, integratedPower} from './spectra-fft.mjs';
import {RTA} from './spectra-rta.mjs';
import {Spectrogram} from './spectra-spectrogram.mjs';
import {Weighting} from './spectra-spl.mjs';
import {FeedbackDetector} from './spectra-feedback.mjs';
import {FeedbackDataset} from './spectra-feedback-dataset.mjs';
import {matchesProfile,correctionAt} from './spectra-calibration.mjs';
const db=p=>p>0?10*Math.log10(p):-Infinity;
export class SpectraEngine {
 constructor({fs=48000,n=8192,hop=n/4,windows=[60,900],weightings=['A','C','Z'],source=null,profile=null,sessionId='session',historySeconds=30,rows=256,removeDC=false}={}){
 if(!Number.isInteger(fs)||fs<8000||fs>96000||!Number.isInteger(hop)||hop<1||hop>n||hop/fs>.25||!Array.isArray(windows)||windows.length>8||windows.some(s=>!Number.isFinite(s)||s<=0||Math.round(s*fs)<1)||!Array.isArray(weightings)||!weightings.length||weightings.some(w=>!['A','C','Z'].includes(w)))throw new RangeError('configuration');
 // Store rolling energy at 10 ms resolution rather than 900 seconds of PCM.
 this.fs=fs;this.n=n;this.hop=hop;this.sessionId=sessionId;this.fft=new Spectrum(n,fs,{removeDC});this.rta=new RTA({n,fs,maxHz:Math.min(20000,fs/2)});this.spectrogram=new Spectrogram({n,fs,overlap:1-hop/n,seconds:historySeconds,rows});this.detector=new FeedbackDetector();this.dataset=new FeedbackDataset();
 this.profile=profile&&source&&source.sampleRate===fs&&matchesProfile(profile,source)?profile:null;
 this.gains=this.profile?.curve.length?Float64Array.from({length:n/2+1},(_,i)=>10**(correctionAt(this.profile.curve,i*fs/n)/20)):null;
 // Bounded rolling energy buffers.
 this.meters=new Map([...new Set(weightings)].map(w=>[w,new BlockEnergy(fs,w,windows,this.profile?.offset??null)]));this.ring=new Float32Array(n);this.frame=new Float32Array(n);
 const dcLength = fs > 48000 ? 16384 : 8192;
 if (removeDC && n < 8192) {
  this.dcHistory = new Float32Array(dcLength);
  this.dcDelay = (dcLength - n) / 2;
  this.dcWindow = Float64Array.from({ length: dcLength }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / dcLength));
 }
 this.reset();
 }
 reset(){this.samples=0;this.next=this.dcHistory?.length ?? this.n;this.expected=null;this.latest=null;this.fftCount=0;this.rta.reset();this.spectrogram.reset();this.detector.reset();this.dataset.reset();for(const m of this.meters.values())m.reset();}
 dcReference() {
  if (!this.dcHistory || this.samples < this.dcHistory.length) return undefined;
  const { dcHistory, dcWindow } = this;
  const size = dcHistory.length;
  const offset = this.samples % size;
  let sum = 0;
  for (let i = 0; i < size; i++) sum += dcWindow[i] * dcHistory[(offset + i) % size];
  return 2 * sum / size;
 }

 push(pcm, startSample = this.expected ?? 0) {
  if (!Number.isSafeInteger(startSample) || startSample < 0 || !Number.isSafeInteger(startSample + pcm.length)) {
   throw new RangeError('sample index');
  }
  for (const value of pcm) if (!Number.isFinite(value) || Math.abs(value) > 1) throw new RangeError('PCM outside normalized range');
  const gap = this.expected !== null && startSample !== this.expected;
  if (gap) this.reset();
  this.expected = startSample + pcm.length;
  for (const meter of this.meters.values()) meter.push(pcm);
  let produced = 0;
  const base = this.samples;
  for (const value of pcm) {
   this.ring[this.samples % this.n] = value;
   if (this.dcHistory) this.dcHistory[this.samples % this.dcHistory.length] = value;
   this.samples++;
   if (this.samples !== this.next) continue;
   const delay = this.dcDelay ?? 0;
   const ring = this.dcHistory ?? this.ring;
   const frameStart = this.samples - delay - this.n;
   for (let i = 0; i < this.n; i++) this.frame[i] = ring[(frameStart + i) % ring.length];
   // A longer DC estimate keeps near-20 Hz energy visible with short FFT windows.
   const raw = this.fft.analyze(this.frame, this.dcReference());
   const time = (frameStart + this.n / 2) / this.fs;
   this.lastRawSpectrum = raw;
   const quality = this.fft.removeDC ? spectralQuality(raw, this.fft, this.hop) : undefined;
   this.fftCount++;
   const candidates = this.detector.update(raw, time);
   this.dataset.push(raw, time, quality);
   for (const candidate of candidates) candidate.event = this.dataset.remember(candidate, time);
   const display = this.gains ? { ...raw,
    amplitude: raw.amplitude.map((value, i) => value * this.gains[i]),
    psd: raw.psd.map((value, i) => value * this.gains[i] ** 2),
   } : raw;
   this.latest = { time, endSample: startSample + this.samples - base - delay, candidates, inputDc: raw.dc,
    inputSubBassPower: quality?.bassPower, quality,
    rta: this.rta.update(display, this.hop / this.fs), clipped: raw.clipped,
   };
   this.spectrogram.append(display, time);
   this.next += this.hop;
   produced++;
  }
  return { gap, produced };
 }

 read(){return {latest:this.latest,meters:Object.fromEntries([...this.meters].map(([k,m])=>[k,m.read()])),fftCount:this.fftCount};}
 capture(candidate){return this.dataset.capture(candidate,this.sessionId);}
}
function spectralQuality(raw, fft, hop) {
 const infrasonicPower = integratedPower(raw, 0, 20);
 const bassPower = integratedPower(raw, 20, 80);
 const enbwHz = fft.fs * fft.energy / fft.sum ** 2;
 // Flag potentially mixed energy near the 20 Hz boundary, without trying to
 // subtract it or infer its origin from a windowed spectrum.
 const boundaryWidth = 2 * raw.binHz;
 const nearBoundary = integratedPower(raw, Math.max(0, 20 - boundaryWidth), 20);
 const warnings = [];
 if (nearBoundary > 1e-12 && nearBoundary >= .1 * bassPower) warnings.push('possible-leakage-at-20-hz');
 if (boundaryWidth >= 20) warnings.push('insufficient-resolution-below-20-hz');
 return { infrasonicPower, bassPower, binHz: raw.binHz, enbwHz, hop, warnings };
}

// Rolling Leq uses completed 10 ms blocks, plus explicit warm-up status.
class BlockEnergy {
 constructor(fs,type,windows,offset){this.fs=fs;this.filter=new Weighting(fs,type);this.offset=offset;this.block=Math.round(fs*.01);this.windows=windows.map(s=>{const n=Math.round(s*fs/this.block);if(n<1||n>360000)throw new RangeError('rolling window');return {s:n*this.block/fs,buf:new Float64Array(n),sum:0};});this.reset();}
 reset(){this.filter.reset();this.count=0;this.sum=this.fast=this.slow=this.peak=this.maxFast=0;for(const w of this.windows){w.buf.fill(0);w.sum=0;}this.partial=0;this.blocks=0;}
 push(pcm){const af=-Math.expm1(-8/this.fs),as=-Math.expm1(-1/this.fs);for(const x of pcm){const y=this.filter.sample(x),p=y*y;this.count++;this.sum+=p;this.fast+=af*(p-this.fast);this.slow+=as*(p-this.slow);this.peak=Math.max(this.peak,p);this.maxFast=Math.max(this.maxFast,this.fast);this.partial+=p;if(this.count%this.block===0){for(const w of this.windows){const i=this.blocks%w.buf.length;w.sum+=this.partial-w.buf[i];w.buf[i]=this.partial;}this.blocks++;this.partial=0;}}}
 read(){const l=p=>db(p)+(this.offset??0),r={unit:this.offset===null?"dBFS":"dB SPL (estimated)",fast:l(this.fast),slow:l(this.slow),peak:l(this.peak),maxFast:l(this.maxFast),leq:l(this.count?this.sum/this.count:0),seconds:this.count/this.fs};r.rolling=this.windows.map(w=>({seconds:w.s,ready:this.blocks>=w.buf.length,level:l(this.blocks?Math.max(0,w.sum)/(Math.min(this.blocks,w.buf.length)*this.block):0)}));return r;}
}
