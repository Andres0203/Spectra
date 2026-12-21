// A direct DFT of only the bins contributing to the 20–80 Hz band. Run on
// demand in the worker, on the same PCM window used by the shared FFT.
export function auditPcm(pcm, sampleRate, removedDc) {
  const samples = pcm.length;
  const spacing = sampleRate / samples;
  const weights = Float64Array.from(pcm, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / samples));
  let sum = 0, squares = 0, peak = 0, windowEnergy = 0;
  const weighted = Float64Array.from(pcm, (value, i) => {
    sum += value;
    squares += value ** 2;
    peak = Math.max(peak, Math.abs(value));
    windowEnergy += weights[i] ** 2;
    return (value - removedDc) * weights[i];
  });
  let bandPower = 0;
  const first = Math.max(0, Math.floor(20 / spacing - .5));
  const last = Math.min(samples / 2, Math.ceil(80 / spacing + .5));
  for (let bin = first; bin <= last; bin++) {
    const start = Math.max(0, bin - .5) * spacing;
    const end = Math.min(samples / 2, bin + .5) * spacing;
    const overlap = Math.max(0, Math.min(80, end) - Math.max(20, start));
    if (!overlap) continue;
    const angle = 2 * Math.PI * bin / samples;
    let real = 0, imaginary = 0;
    for (let i = 0; i < samples; i++) {
      real += weighted[i] * Math.cos(angle * i);
      imaginary -= weighted[i] * Math.sin(angle * i);
    }
    const factor = bin === 0 || bin === samples / 2 ? 1 : 2;
    bandPower += (real ** 2 + imaginary ** 2) * factor * overlap / ((end - start) * samples * windowEnergy);
  }
  return { bandPower, mean: sum / samples, rms: Math.sqrt(squares / samples), peak, samples, sampleRate };
}
