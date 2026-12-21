// Bilinear transform of analog A/C weighting, normalized at 1 kHz.
const db=p=>p>0?10*Math.log10(p):-Infinity;
function section(fs,f,g=null){const k=2*fs,w=2*Math.PI*f, r=(k-w)/(k+w);return {b:g===null?[1,-1,0]:[1,1,0],a:[1,-r,0],s:0};}
export class Weighting {
 constructor(fs,type='A'){
  if(!Number.isFinite(fs)||fs<8000||!['A','C','Z'].includes(type))throw new RangeError('weighting');
  this.sections=type==='Z'?[]:[section(fs,20.598997),section(fs,20.598997),section(fs,12194.217,1),section(fs,12194.217,1),...(type==='A'?[section(fs,107.65265),section(fs,737.86223)]:[])];
  const w=2*Math.PI*1000/fs,c=Math.cos(w);let mag=1;
  for(const {b,a} of this.sections)mag*=Math.sqrt((b[0]**2+b[1]**2+2*b[0]*b[1]*c)/(1+a[1]**2+2*a[1]*c));
  this.gain=1/mag;
 }
 sample(x){for(const q of this.sections){const y=q.b[0]*x+q.s;q.s=q.b[1]*x-q.a[1]*y;x=y;}return x*this.gain;}
 reset(){for(const q of this.sections)q.s=0;}
}
export class SPLMeter {
 constructor(fs,{weighting='A',offset=null}={}){if(offset!==null&&!Number.isFinite(offset))throw new RangeError('offset');this.fs=fs;this.filter=new Weighting(fs,weighting);this.weighting=weighting;this.offset=offset;this.af=-Math.expm1(-1/(fs*.125));this.as=-Math.expm1(-1/fs);this.reset();}
 reset(){this.filter.reset();this.fast=this.slow=this.sum=this.peak=this.maxFast=0;this.count=0;}
 push(pcm){for(const x of pcm)if(!Number.isFinite(x))throw new TypeError('PCM');for(const x of pcm){const y=this.filter.sample(x),p=y*y;this.fast+=this.af*(p-this.fast);this.slow+=this.as*(p-this.slow);this.sum+=p;this.count++;this.peak=Math.max(this.peak,p);this.maxFast=Math.max(this.maxFast,this.fast);}return this.read();}
 read(){const level=p=>db(p)+(this.offset??0);return {weighting:this.weighting,unit:this.offset===null?'dBFS':'dB SPL (estimated)',fast:level(this.fast),slow:level(this.slow),leq:level(this.count?this.sum/this.count:0),peak:level(this.peak),maxFast:level(this.maxFast),seconds:this.count/this.fs};}
}
