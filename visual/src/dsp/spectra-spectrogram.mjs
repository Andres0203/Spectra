import { Spectrum } from './spectra-fft.mjs';

export class Spectrogram {
  constructor({n=2048,fs=48000,overlap=.75,seconds=30,rows=256,minHz=20,maxHz=Math.min(20000,fs/2),floorDb=-120,interpolate=true}={}) {
    this.fft=new Spectrum(n,fs);
    if(![overlap,seconds,minHz,maxHz,floorDb].every(Number.isFinite)||overlap<0||overlap>=1||seconds<=0||minHz<=0||maxHz<=minHz||maxHz>fs/2||!Number.isInteger(rows)||rows<2||rows>4096) throw new RangeError('Invalid spectrogram configuration');
    this.n=n;this.fs=fs;this.hop=Math.max(1,Math.round(n*(1-overlap)));this.rows=rows;this.floorDb=floorDb;this.interpolate=interpolate;
    this.capacity=Math.ceil(seconds*fs/this.hop);if(this.capacity*rows>16000000)throw new RangeError('History too large');
    this.history=new Float32Array(this.capacity*rows);this.times=new Float64Array(this.capacity);this.pcm=new Float32Array(n);this.frame=new Float32Array(n);
    this.frequencies=Float64Array.from({length:rows},(_,i)=>minHz*(maxHz/minHz)**(i/(rows-1)));
    this.reset();
  }
  reset(){this.mode=null;this.write=0;this.count=0;this.samples=0;this.next=this.n;this.history.fill(this.floorDb);}
  push(pcm){for(const v of pcm)if(!Number.isFinite(v)||Math.abs(v)>3.4028234663852886e38)throw new TypeError('Invalid PCM');if(this.mode==='external')throw new Error('Reset before changing input mode');this.mode='pcm';let produced=0;for(const v of pcm){this.pcm[this.samples%this.n]=v;this.samples++;if(this.samples===this.next){for(let i=0;i<this.n;i++)this.frame[i]=this.pcm[(this.samples+i)%this.n];this._append(this.fft.analyze(this.frame),(this.samples-this.n/2)/this.fs);this.next+=this.hop;produced++;}}return produced;}
  append(spectrum,time){if(this.mode==='pcm')throw new Error('Reset before changing input mode');this._append(spectrum,time);this.mode='external';}
  _append(spectrum,time){const {psd,binHz}=spectrum;if(binHz!==this.fs/this.n||psd.length!==this.n/2+1||!psd.every(v=>Number.isFinite(v)&&v>=0)||!Number.isFinite(time)||(this.count&&time<=this.times[(this.write+this.capacity-1)%this.capacity]))throw new RangeError('Invalid spectrum or timestamp');
    const offset=this.write*this.rows;for(let i=0;i<this.rows;i++){const k=Math.min(psd.length-1,this.frequencies[i]/binHz),a=Math.floor(k),b=Math.min(a+1,psd.length-1);const p=this.interpolate?psd[a]+(psd[b]-psd[a])*(k-a):psd[Math.min(psd.length-1,Math.round(k))];this.history[offset+i]=Math.max(this.floorDb,10*Math.log10(p));}this.times[this.write]=time;this.write=(this.write+1)%this.capacity;this.count=Math.min(this.count+1,this.capacity);
  }
  snapshot(){const data=new Float32Array(this.count*this.rows),times=new Float64Array(this.count);for(let i=0;i<this.count;i++){const k=(this.write-this.count+i+this.capacity)%this.capacity;data.set(this.history.subarray(k*this.rows,(k+1)*this.rows),i*this.rows);times[i]=this.times[k];}return {data,times,frequencies:this.frequencies.slice(),rows:this.rows,columns:this.count,unit:'dBFS/Hz',hopSeconds:this.hop/this.fs};}
}
