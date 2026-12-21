// Heuristic candidate detector; no automatic EQ or calibrated probability.
export class FeedbackDetector {
  constructor({minHz=80,maxHz=12000,minDb=-65,prominenceDb=15,persistence=0.65}={}) {
    if(![minHz,maxHz,minDb,prominenceDb,persistence].every(Number.isFinite)||minHz<=0||maxHz<=minHz||prominenceDb<=0||persistence<=0) throw new RangeError('configuration');
    Object.assign(this,{minHz,maxHz,minDb,prominenceDb,persistence}); this.reset();
  }
  reset(){this.tracks=[];this.last=null;this.binHz=null;}
  update({amplitude:a,binHz:d,clipped=0},time){
    if(!a||a.length<8||!Number.isFinite(d)||d<=0||!Number.isFinite(time)||time<0|| (this.last!==null&&time<=this.last)) throw new RangeError('frame/time');
    if(this.last!==null&&(time-this.last>0.25||this.binHz!==d)) this.reset();
    this.last=time;this.binHz=d;
    if(clipped){this.tracks=[];return [];}
    const db=v=>20*Math.log10(Math.max(v,1e-15)); const peaks=[];
    for(let k=Math.max(4,Math.ceil(this.minHz/d));k<=Math.min(a.length-5,Math.floor(this.maxHz/d));k++){
      if(!(a[k]>a[k-1]&&a[k]>=a[k+1]))continue;
      const level=db(a[k]);if(level<this.minDb)continue;
      const neighbors=[];for(let j=3;j<=8;j++){if(k-j>=0)neighbors.push(db(a[k-j]));if(k+j<a.length)neighbors.push(db(a[k+j]));}
      neighbors.sort((x,y)=>x-y);const prominence=level-neighbors[Math.floor(neighbors.length/2)];if(prominence<this.prominenceDb)continue;
      const l=db(a[k-1]),r=db(a[k+1]),den=l-2*level+r;const delta=den<0?Math.max(-.5,Math.min(.5,.5*(l-r)/den)):0;
      peaks.push({hz:(k+delta)*d,level,prominence});
    }
    peaks.sort((a,b)=>b.level-a.level);const selected=peaks.slice(0,32),used=new Set(),next=[];
    for(const p of selected){
      const harmonic=selected.some(q=>q.hz<p.hz*.55&&q.level>p.level-18&&Math.abs(p.hz/q.hz-Math.round(p.hz/q.hz))*q.hz<=Math.max(d,p.hz*.003));
      const old=this.tracks.filter(t=>!used.has(t)&&Math.abs(t.hz-p.hz)<=Math.max(d,p.hz*.003)).sort((a,b)=>Math.abs(a.hz-p.hz)-Math.abs(b.hz-p.hz))[0];
      if(old)used.add(old);const start=old?.start??time,initial=old?.initial??p.level,age=time-start,growth=p.level-initial;
      const score=Math.max(0,Math.min(100,35*Math.min(1,age/this.persistence)+25*Math.min(1,p.prominence/30)+25*Math.max(0,Math.min(1,growth/12))+15-(harmonic?30:0)));
      next.push({...p,start,initial,age,growth,score,harmonic});
    }
    this.tracks=next;
    return next.filter(t=>t.age>=this.persistence&&t.score>=65).sort((a,b)=>b.score-a.score).slice(0,5).map(t=>({...t,status:t.score>=85?'high':'suspected',recommendation:{frequencyHz:t.hz,gainDb:-3,q:10,manualOnly:true}}));
  }
}
