// A small, fixed pool transfers channel 1 directly to the analysis worker.
export class PCMBridge {
  constructor(port, size = 1024, capacity = 8) {
    this.port = port;
    this.size = size;
    this.available = Array.from({ length: capacity }, () => new Float32Array(size));
    this.expected = null;
    this.offset = 0;
    this.failed = false;
    port.onmessage = ({ data }) => {
      if (data instanceof ArrayBuffer && data.byteLength === size * 4) this.available.push(new Float32Array(data));
    };
  }

  accept(start, input, quantum) {
    const discontinuity = this.expected !== null && start !== this.expected;
    this.expected = start + quantum;
    if (discontinuity) this.invalidate('Discontinuidad de captura');
    if (!input || input.length !== quantum) return this.invalidate('Entrada sin muestras');
    for (const value of input) {
      if (!Number.isFinite(value) || Math.abs(value) >= 1) return this.invalidate('PCM inválido o saturación digital');
    }
    for (let i = 0; i < input.length; i++) {
      if (!this.buffer) {
        this.buffer = this.available.pop();
        if (!this.buffer) return this.invalidate('Análisis retrasado');
        this.start = start + i;
      }
      this.buffer[this.offset++] = input[i];
      if (this.offset !== this.size) continue;
      const { buffer } = this.buffer;
      this.port.postMessage({ start: this.start, buffer }, [buffer]);
      this.buffer = null;
      this.offset = 0;
      this.failed = false;
    }
  }

  invalidate(reason) {
    if (this.buffer) this.available.push(this.buffer);
    this.buffer = null;
    this.offset = 0;
    if (this.failed) return;
    this.failed = true;
    this.port.postMessage({ reason });
  }

  close() { this.port.close(); }
}
