// Arithmetic cross-check: direct DFT of only the bins contributing to the 20–80 Hz band. Run on
// demand in the worker, on the same PCM window used by the shared FFT.
export function auditPcm(pcm, sampleRate, removedDc) {
  const samples = pcm.length;
  const spacing = sampleRate / samples;
  const weights = Float64Array.from(pcm, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / samples));
  let sum = 0, squares = 0, peak = 0, windowEnergy = 0, weightedSquares = 0;
  const weighted = Float64Array.from(pcm, (value, i) => {
    sum += value;
    squares += value ** 2;
    peak = Math.max(peak, Math.abs(value));
    windowEnergy += weights[i] ** 2;
    const sample = (value - removedDc) * weights[i];
    weightedSquares += sample ** 2;
    return sample;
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
  return { bandPower, windowedPower: weightedSquares / windowEnergy, mean: sum / samples, rms: Math.sqrt(squares / samples), peak, samples, sampleRate };
}

// Separate, longer Blackman periodogram using Goertzel projections. Its DC,
// window, grid and normalization are derived directly from this PCM excerpt.
export function independentLowPower(pcm, sampleRate) {
  const length = pcm.length;
  if (length < sampleRate * .68) return null;
  const mean = pcm.reduce((sum, sample) => sum + sample, 0) / length;
  let windowEnergy = 0, totalEnergy = 0;
  const values = Float64Array.from(pcm, (sample, index) => {
    const phase = 2 * Math.PI * (index + .5) / length;
    const weight = .42 - .5 * Math.cos(phase) + .08 * Math.cos(2 * phase);
    windowEnergy += weight ** 2;
    totalEnergy += (sample - mean) ** 2;
    return (sample - mean) * weight;
  });
  let infrasonicPower = 0, bassPower = 0;
  const spacing = sampleRate / length;
  for (let bin = 0; bin * spacing < 80; bin++) {
    const coefficient = 2 * Math.cos(2 * Math.PI * bin / length);
    let last = 0, previous = 0;
    for (const sample of values) {
      const next = sample + coefficient * last - previous;
      previous = last;
      last = next;
    }
    const power = Math.max(0, last ** 2 + previous ** 2 - coefficient * last * previous)
      * (bin === 0 ? 1 : 2) / (windowEnergy * length);
    if (bin * spacing < 20) infrasonicPower += power;
    else bassPower += power;
  }
  return { mean, infrasonicPower, bassPower, totalPower: totalEnergy / length, seconds: length / sampleRate, binHz: spacing };
}

export function summarizePcmAudit({ pcm, recent, fs, fftPower, endSample, quality, fftBandPower, removedDc }) {
  const result = auditPcm(pcm, fs, removedDc);
  return { ...result, independent: independentLowPower(recent, fs), fftPower, quality, fftBandPower,
    removedDc, startSample: endSample - pcm.length, endSample };
}
