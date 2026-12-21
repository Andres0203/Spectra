export class Spectrum {
  constructor(n=8192, fs=48000, { removeDC = false } = {}) {
    if (!Number.isInteger(n)||n<4||n>32768||(n&(n-1))||!Number.isFinite(fs)||fs<=0) throw new RangeError('Invalid FFT configuration');
    this.n=n; this.fs=fs; this.removeDC=removeDC; this.w=Float64Array.from({length:n},(_,i)=>0.5-0.5*Math.cos(2*Math.PI*i/n));
    this.sum=this.w.reduce((a,b)=>a+b,0); this.energy=this.w.reduce((a,b)=>a+b*b,0);
    this.re=new Float64Array(n); this.im=new Float64Array(n);
  }
  analyze(x, dcReference) {
    const {n,fs,w,re,im}=this; if(x.length!==n) throw new RangeError('Frame length');
    let dc = 0;
    if (this.removeDC && Number.isFinite(dcReference)) dc = dcReference;
    else if (this.removeDC) {
      // Project out the constant component before windowing. With a periodic Hann
      // this alters only bins 0 and 1 (and their conjugates), not the audio stream.
      for (let i = 0; i < n; i++) dc += x[i] * w[i];
      dc /= this.sum;
    }
    let energy=0,peak=0,clipped=0;
    for(let i=0,j=0;i<n;i++) {const v=x[i]; if(!Number.isFinite(v)) throw new TypeError('Invalid PCM'); energy+=v*v; peak=Math.max(peak,Math.abs(v)); if(Math.abs(v)>=1) clipped++; re[j]=(v-dc)*w[i]; im[j]=0; let bit=n>>1; while(bit&&(j&bit)){j^=bit;bit>>=1;} j^=bit;}
    for(let len=2;len<=n;len*=2) for(let j=0;j<len/2;j++){const a=-2*Math.PI*j/len,c=Math.cos(a),s=Math.sin(a); for(let i=j;i<n;i+=len){const k=i+len/2,r=re[k]*c-im[k]*s,t=re[k]*s+im[k]*c; re[k]=re[i]-r; im[k]=im[i]-t; re[i]+=r; im[i]+=t;}}
    const amplitude=new Float64Array(n/2+1),psd=new Float64Array(n/2+1); let kmax=1;
    for(let k=0;k<=n/2;k++){const p=re[k]**2+im[k]**2, factor=k===0||k===n/2?1:2; amplitude[k]=factor*Math.sqrt(p)/this.sum; psd[k]=factor*p/(fs*this.energy); if(k>0&&amplitude[k]>amplitude[kmax])kmax=k;}
    let dominantHz=null; if(amplitude[kmax]>0){let d=0;if(kmax>1&&kmax<n/2){const a=Math.log(Math.max(amplitude[kmax-1],1e-300)),b=Math.log(amplitude[kmax]),c=Math.log(Math.max(amplitude[kmax+1],1e-300));const den=a-2*b+c;if(den<0)d=Math.max(-.5,Math.min(.5,.5*(a-c)/den));} dominantHz=(kmax+d)*fs/n;}
    return {amplitude,psd,binHz:fs/n,dc,rms:Math.sqrt(energy/n),peak,clipped,dominantHz};
  }
}


// Integrate one-sided PSD against the actual width of each bin in the requested band.
export function integratedPower({ psd, binHz }, low, high) {
  let power = 0;
  const last = psd.length - 1;
  const firstBin = Math.max(0, Math.floor(low / binHz - .5));
  const lastBin = Math.min(last, Math.ceil(high / binHz + .5));
  for (let bin = firstBin; bin <= lastBin; bin++) {
    const left = Math.max(0, bin - .5) * binHz;
    const right = Math.min(last, bin + .5) * binHz;
    const overlap = Math.max(0, Math.min(right, high) - Math.max(left, low));
    power += psd[bin] * binHz * overlap / (right - left);
  }
  return power;
}
