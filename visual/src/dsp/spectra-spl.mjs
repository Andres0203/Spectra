// IEC 61672-1 analog A/C poles. Low-frequency high-pass poles use the bilinear
// transform, accurate far below Nyquist. The double 12194 Hz pole uses a
// magnitude-matched second-order section (Vicanek, 2016): the bilinear transform
// forces a zero at Nyquist and under-reads by 6.5 dB at 16 kHz with fs = 48 kHz.
// Normalized to 0 dB at 1 kHz. Not a certified IEC 61672 class 1 implementation.
const db=p=>p>0?10*Math.log10(p):-Infinity;
export const weightingPoles={f1:20.598997,f2:107.65265,f3:737.86223,f4:12194.217};
function highPass(fs,f){const k=2*fs,w=2*Math.PI*f;return {b:[1,-1,0],a:[-(k-w)/(k+w),0]};}
function doublePoleLowPass(fs,f){
 const w=2*Math.PI*f/fs,a1=-2*Math.exp(-w),a2=Math.exp(-2*w);
 const A0=(1+a1+a2)**2,A1=(1-a1+a2)**2,A2=-4*a2,p1=Math.sin(w/2)**2,p0=1-p1,p2=4*p0*p1;
 // Q = 1/2: match unity gain at DC and the analog gain of 1/2 at the pole frequency.
 const B0=A0,B1=((A0*p0+A1*p1+A2*p2)/4-B0*p0)/p1,b0=(Math.sqrt(B0)+Math.sqrt(B1))/2;
 return {b:[b0,Math.sqrt(B0)-b0,0],a:[a1,a2]};
}
export function analogWeighting(type,f){
 if(type==='Z')return 1;const {f1,f2,f3,f4}=weightingPoles,f2s=f*f;
 const c=f4**2*f2s/((f2s+f1**2)*(f2s+f4**2));
 return type==='C'?c:c*f2s/Math.sqrt((f2s+f2**2)*(f2s+f3**2));
}
function response(sections,fs,f){
 const w=2*Math.PI*f/fs;let mag=1;
 for(const {b,a} of sections){
  const c1=Math.cos(w),s1=Math.sin(w),c2=Math.cos(2*w),s2=Math.sin(2*w);
  mag*=Math.hypot(b[0]+b[1]*c1+b[2]*c2,b[1]*s1+b[2]*s2)/Math.hypot(1+a[0]*c1+a[1]*c2,a[0]*s1+a[1]*s2);
 }
 return mag;
}
export class Weighting {
 constructor(fs,type='A'){
  if(!Number.isFinite(fs)||fs<8000||!['A','C','Z'].includes(type))throw new RangeError('weighting');
  const {f1,f2,f3,f4}=weightingPoles;
  this.sections=type==='Z'?[]:[highPass(fs,f1),highPass(fs,f1),doublePoleLowPass(fs,f4),...(type==='A'?[highPass(fs,f2),highPass(fs,f3)]:[])];
  for(const q of this.sections){q.s1=0;q.s2=0;}
  this.fs=fs;this.type=type;
  this.gain=type==='Z'?1:1/response(this.sections,fs,1000);
 }
 magnitude(f){return this.gain*response(this.sections,this.fs,f);}
 sample(x){for(const q of this.sections){const y=q.b[0]*x+q.s1;q.s1=q.b[1]*x-q.a[0]*y+q.s2;q.s2=q.b[2]*x-q.a[1]*y;x=y;}return x*this.gain;}
 reset(){for(const q of this.sections)q.s1=q.s2=0;}
}
export class SPLMeter {
 constructor(fs,{weighting='A',offset=null}={}){if(offset!==null&&!Number.isFinite(offset))throw new RangeError('offset');this.fs=fs;this.filter=new Weighting(fs,weighting);this.weighting=weighting;this.offset=offset;this.af=-Math.expm1(-1/(fs*.125));this.as=-Math.expm1(-1/fs);this.reset();}
 reset(){this.filter.reset();this.fast=this.slow=this.sum=this.peak=this.maxFast=0;this.count=0;}
 push(pcm){for(const x of pcm)if(!Number.isFinite(x))throw new TypeError('PCM');for(const x of pcm){const y=this.filter.sample(x),p=y*y;this.fast+=this.af*(p-this.fast);this.slow+=this.as*(p-this.slow);this.sum+=p;this.count++;this.peak=Math.max(this.peak,p);this.maxFast=Math.max(this.maxFast,this.fast);}return this.read();}
 read(){const level=p=>db(p)+(this.offset??0);return {weighting:this.weighting,unit:this.offset===null?'dBFS':'dB SPL (estimated)',fast:level(this.fast),slow:level(this.slow),leq:level(this.count?this.sum/this.count:0),peak:level(this.peak),maxFast:level(this.maxFast),seconds:this.count/this.fs};}
}
