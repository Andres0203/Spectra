// Local, bounded spectral examples. No PCM or automatic ground truth.
export class FeedbackDataset {
 constructor({frames=48,bins=33,maxExamples=256,maxGap=.25}={}){
  if(!Number.isInteger(frames)||frames<2||frames>128||!Number.isInteger(bins)||bins<3||bins>129||bins%2!==1||!Number.isInteger(maxExamples)||maxExamples<1||maxExamples>1024||!Number.isFinite(maxGap)||maxGap<=0)throw new RangeError('configuration');
  Object.assign(this,{frames,bins,maxExamples,maxGap});this.history=[];this.examples=[];this.seq=0;
 }
 reset(){this.history=[];}
 push({amplitude,binHz,clipped=0},time,quality){
  if(!amplitude||amplitude.length<2||amplitude.length>16385||!Number.isFinite(binHz)||binHz<=0||!Number.isFinite(time)||time<0||!Number.isFinite(clipped)||clipped<0||Array.from(amplitude).some(v=>!Number.isFinite(v)||v<0))throw new RangeError('frame');
  const last=this.history.at(-1);if(last&&time<=last.time)throw new RangeError('time');
  if(clipped){this.reset();return;}
  if(last&&(time-last.time>this.maxGap||last.binHz!==binHz||last.db.length!==amplitude.length))this.reset();
  this.history.push({time,binHz,quality,db:Float32Array.from(amplitude,v=>Math.max(-120,20*Math.log10(Math.max(v,1e-6))))});if(this.history.length>this.frames)this.history.shift();
 }
 capture(candidate,sessionId){
  if(typeof sessionId!=='string'||!sessionId.trim()||sessionId.length>128||!Number.isFinite(candidate?.hz)||candidate.hz<=0)throw new RangeError('candidate/session');
  if(this.history.length!==this.frames)return null;
  if(this.examples.length>=this.maxExamples)return null;
  const last=this.history.at(-1),center=Math.round(candidate.hz/last.binHz),half=(this.bins-1)/2;
  if(center-half<0||center+half>=last.db.length)return null;
  const example={id:++this.seq,sessionId,label:'unlabeled',frequencyHz:candidate.hz,binHz:last.binHz,centerBin:center,frames:this.frames,bins:this.bins,times:this.history.map(f=>f.time-last.time),db:this.history.flatMap(f=>Array.from(f.db.subarray(center-half,center+half+1)))};
  if (last.quality) example.quality = this.history.map(frame => frame.quality);
  this.examples.push(example);return example.id;
 }
 label(id,label){if(!['feedback','non-feedback','uncertain'].includes(label))throw new RangeError('label');const e=this.examples.find(e=>e.id===id);if(!e)throw new RangeError('id');e.label=label;}
 remove(id){this.examples=this.examples.filter(e=>e.id!==id);}
 export(){return JSON.stringify({schema:'spectra-feedback-dataset-v1',units:'dBFS peak bin amplitude',examples:this.examples});}
}
