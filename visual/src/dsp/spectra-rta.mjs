import { Spectrum } from './spectra-fft.mjs';
const db = p => p > 0 ? 10*Math.log10(p) : -Infinity;
export class RTA {
  constructor({n=8192,fs=48000,fraction=3,minHz=20,maxHz=20000,averageSeconds=.5,holdSeconds=2,decayDbPerSecond=12}={}) {
    if (![0,1,3,6,12,24,48].includes(fraction)||![minHz,maxHz,averageSeconds,holdSeconds,decayDbPerSecond].every(Number.isFinite)||minHz<=0||maxHz<minHz||Math.min(averageSeconds,holdSeconds,decayDbPerSecond)<0) throw new RangeError('Invalid RTA configuration');
    this.fft=new Spectrum(n,fs); this.fs=fs; this.n=n; this.df=fs/n; this.averageSeconds=averageSeconds; this.holdSeconds=holdSeconds; this.decay=decayDbPerSecond;
    this.bands=[]; const top=Math.min(maxHz,fs/2);
    if(fraction===0){for(let k=1;k<=n/2;k++){const hz=k*this.df;if(hz>=minHz&&hz<=top)this.bands.push({hz,low:hz-this.df/2,high:Math.min(fs/2,hz+this.df/2),weights:[[k,this.df]],resolved:true});}}
    else {
      this.bands = octaveBands(n, fs, fraction, minHz, top);
    }
    this.reset();
  }
  reset(){this.mean=null;this.peaks=null;this.age=null;}
  analyze(pcm,elapsedSeconds=this.n/this.fs){return this.update(this.fft.analyze(pcm),elapsedSeconds);}
  update(frame,dt){if(!Number.isFinite(dt)||dt<=0||frame.binHz!==this.df||frame.psd.length!==this.n/2+1||!frame.psd.every(p=>Number.isFinite(p)&&p>=0))throw new RangeError('Invalid spectrum or elapsed time');const power=this.bands.map(b=>b.weights.reduce((s,[k,w])=>s+frame.psd[k]*w,0));const first=this.mean===null;const a=this.averageSeconds===0?0:Math.exp(-dt/this.averageSeconds);if(first){this.mean=power.slice();this.peaks=power.map(db);this.age=power.map(()=>0);}return this.bands.map((b,i)=>{const current=db(power[i]);if(!first){this.mean[i]=a*this.mean[i]+(1-a)*power[i];if(current>=this.peaks[i]){this.peaks[i]=current;this.age[i]=0;}else{const old=this.age[i];this.age[i]+=dt;const decayTime=Math.max(0,this.age[i]-this.holdSeconds)-Math.max(0,old-this.holdSeconds);this.peaks[i]=Math.max(current,this.peaks[i]-this.decay*decayTime);}}return {hz:b.hz,low:b.low,high:b.high,resolved:b.resolved,power:power[i],dbfs:current,averageDbfs:db(this.mean[i]),peakDbfs:this.peaks[i]};});}
}

export function octaveBands(n, fs, fraction, minHz = 20, top = Math.min(20000, fs / 2)) {
  const df = fs / n;
  const bands = [];
  const ratio = 10 ** .3;
  const offset = fraction % 2 === 0 ? .5 : 0;
  const half = ratio ** (1 / (2 * fraction));
  const first = Math.floor(fraction * Math.log(minHz / 1000) / Math.log(ratio)) - 1;
  const last = Math.ceil(fraction * Math.log(top / 1000) / Math.log(ratio)) + 1;
  for (let band = first; band <= last; band++) {
    const hz = 1000 * ratio ** ((band + offset) / fraction);
    // Keep a band that overlaps the analysis range even when its exact
    // centre is just outside it (for example the nominal 20 Hz band).
    const low = Math.max(minHz, hz / half);
    const high = Math.min(top, hz * half);
    if (high <= low) continue;
    const weights = [];
    const firstBin = Math.max(0, Math.floor(low / df - .5));
    const lastBin = Math.min(n / 2, Math.ceil(high / df + .5));
    for (let bin = firstBin; bin <= lastBin; bin++) {
      const left = Math.max(0, bin - .5) * df;
      const right = Math.min(fs / 2, (bin + .5) * df);
      const overlap = Math.max(0, Math.min(right, high) - Math.max(left, low));
      if (overlap) weights.push([bin, overlap * df / (right - left)]);
    }
    bands.push({ hz, low, high, weights, resolved: high - low >= 2 * df });
  }
  return bands;
}
