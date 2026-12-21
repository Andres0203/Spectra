import { Weighting } from './spectra-spl.mjs';

// Correction values are additive dB, not measured microphone response.
export function parseCurve(text){
 const points=[];
 for(const line of text.split(/\r?\n/)){
  const s=line.trim(); if(!s||/^[#*;]/.test(s))continue;
  const a=s.split(/[\s,;]+/).map(Number);
  if(a.length<2||!Number.isFinite(a[0])||a[0]<=0||!Number.isFinite(a[1]))throw new TypeError('Invalid calibration row');
  points.push([a[0],a[1]]);
 }
 points.sort((a,b)=>a[0]-b[0]);
 if(points.length<2||points.some((p,i)=>i&&p[0]===points[i-1][0]))throw new RangeError('Calibration frequencies');
 return points;
}
export function correctionAt(points,f){
 if(!Number.isFinite(f)||f<0)throw new RangeError('Frequency');
 if(!points.length||f<points[0][0]||f>points.at(-1)[0])return 0;
 let lo=0,hi=points.length-1;
 while(hi-lo>1){const m=(lo+hi)>>1;if(points[m][0]<=f)lo=m;else hi=m;}
 const [a,x]=points[lo],[b,y]=points[hi];return x+(y-x)*Math.log(f/a)/Math.log(b/a);
}
export function estimateOffset(referenceDb,pcm){
 if(!Number.isFinite(referenceDb)||!pcm.length)throw new RangeError('Reference');
 let sum=0;for(const x of pcm){if(!Number.isFinite(x)||Math.abs(x)>=1)throw new RangeError('Invalid or clipped PCM');sum+=x*x;}
 if(sum===0)throw new RangeError('Silence');return referenceDb-10*Math.log10(sum/pcm.length);
}
export function measureReference(referenceDb, pcm, { sampleRate, weighting, mode }) {
 if (!Number.isFinite(referenceDb) || !['room', 'calibrator'].includes(mode) || pcm.length !== sampleRate) {
  throw new RangeError('Referencia acústica inválida.');
 }
 const filter = new Weighting(sampleRate, weighting);
 let energy = 0;
 const skip = Math.round(sampleRate * .1);
 const weighted = new Float64Array(pcm.length - skip);
 for (const [i, sample] of pcm.entries()) {
  if (!Number.isFinite(sample) || Math.abs(sample) >= 1) throw new RangeError('La referencia contiene PCM inválido o saturado.');
  const value = filter.sample(sample);
  if (i < skip) continue;
  weighted[i - skip] = value;
  energy += value ** 2;
 }
 const meanPower = energy / weighted.length;
 if (meanPower <= 1e-12) throw new RangeError('La referencia acústica no contiene energía válida.');
 if (mode === 'room') return { offset: referenceDb - 10 * Math.log10(meanPower), referenceDb, weighting, mode };

 // Measure the fundamental in the steady portion of the capture. Exclude DC,
 // harmonics and environmental noise from the calibrator's digital reference.
 let best = { hz: 1000, power: 0 };
 const probe = hz => {
  const coefficient = 2 * Math.cos(2 * Math.PI * hz / sampleRate);
  let last = 0, previous = 0;
  for (const value of weighted) {
   const next = value + coefficient * last - previous;
   previous = last;
   last = next;
  }
  const power = 2 * (last ** 2 + previous ** 2 - coefficient * last * previous) / weighted.length ** 2;
  if (power > best.power) best = { hz, power };
 };
 for (let hz = 980; hz <= 1020; hz++) probe(hz);
 if (best.power / meanPower < .4 || Math.abs(best.hz - 1000) > 11) {
  throw new RangeError('Se requiere un tono estable y dominante a 1 kHz (±10 Hz).');
 }
 // Refine the grid to avoid biasing the offset for a tone between candidates.
 const centre = best.hz;
 for (let tenth = -5; tenth <= 5; tenth++) probe(centre + tenth / 10);
 const toneShare = Math.min(1, best.power / meanPower);
 if (toneShare < .9 || Math.abs(best.hz - 1000) > 10) throw new RangeError('El tono a 1 kHz debe aportar al menos el 90 % de la potencia ponderada.');
 return { offset: referenceDb - 10 * Math.log10(best.power), referenceDb, mode, weighting, toneHz: best.hz, toneShare };
}

export function createProfile({sourceId,gainId,offset=null,curve=[],sampleRate}){
 if(!sourceId||!gainId||!Number.isFinite(sampleRate)||sampleRate<=0||offset!==null&&!Number.isFinite(offset))throw new RangeError('Profile');
 const points=curve.length?parseCurve(curve.map(p=>p.join(' ')).join('\n')):[];
 return {version:1,sourceId,gainId,sampleRate,offset,curve:points};
}
export function matchesProfile(p,source){return p.sourceId===source.sourceId&&p.gainId===source.gainId&&p.sampleRate===source.sampleRate;}
export function correctSpectrum(frame,profile){
 if(!(frame.binHz>0)||frame.amplitude.length!==frame.psd.length)throw new RangeError('Spectrum');
 const amplitude=new Float64Array(frame.amplitude.length),psd=new Float64Array(amplitude.length);
 for(let i=0;i<amplitude.length;i++){const g=10**(correctionAt(profile.curve,i*frame.binHz)/20);amplitude[i]=frame.amplitude[i]*g;psd[i]=frame.psd[i]*g*g;}
 // Temporal metrics remain raw; corrected peak frequency must be recomputed by consumers.
 return {...frame,amplitude,psd,dominantHz:null,frequencyCorrected:true};
}
