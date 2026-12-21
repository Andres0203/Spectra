export const testSignals = ['silence', 'white', 'pink', 'tone'];

export class TestSource {
  constructor({ kind, frequencyHz = 60 }, rate) {
    if (!testSignals.includes(kind) || kind === 'tone' &&
        (!Number.isFinite(frequencyHz) || frequencyHz < 1 || frequencyHz >= rate / 2)) {
      throw new RangeError('Señal de prueba inválida.');
    }
    Object.assign(this, { kind, step: 2 * Math.PI * frequencyHz / rate });
    this.seed = 1;
    this.phase = this.low = this.mid = this.high = this.fast = this.bright = this.edge = this.delay = 0;
  }

  sample() {
    if (this.kind === 'silence') return 0;
    if (this.kind === 'tone') {
      const sample = .1 * Math.sin(this.phase);
      this.phase = (this.phase + this.step) % (2 * Math.PI);
      return sample;
    }
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    const white = this.seed / 2 ** 31 - 1;
    if (this.kind === 'white') return white * .1;
    // Paul Kellet’s pinking filter. The generator runs at the worklet rate.
    this.low = .99886 * this.low + white * .0555179;
    this.mid = .99332 * this.mid + white * .0750759;
    this.high = .969 * this.high + white * .153852;
    this.fast = .8665 * this.fast + white * .3104856;
    this.bright = .55 * this.bright + white * .5329522;
    this.edge = -.7616 * this.edge - white * .016898;
    const pink = this.low + this.mid + this.high + this.fast + this.bright + this.edge + this.delay + white * .5362;
    this.delay = white * .115926;
    return pink * .045;
  }
}
