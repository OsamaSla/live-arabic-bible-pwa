/**
 * Streaming linear-interpolation resampler (mono Float32).
 *
 * Keeps its fractional read position across chunks, so an AudioContext that
 * ignores the requested 16 kHz rate (or runs at 44.1 / 48 kHz) still produces a
 * continuous 16 kHz stream for the relay.
 */
export class StreamingResampler {
  private readonly ratio: number;
  private readonly passthrough: boolean;
  private buffer: Float32Array = new Float32Array(0);
  private position = 0;

  constructor(inputRate: number, outputRate: number) {
    if (!(inputRate > 0) || !(outputRate > 0)) {
      throw new RangeError('Sample rates must be positive numbers');
    }
    this.ratio = inputRate / outputRate;
    this.passthrough = inputRate === outputRate;
  }

  reset(): void {
    this.buffer = new Float32Array(0);
    this.position = 0;
  }

  process(input: Float32Array): Float32Array {
    if (input.length === 0) return new Float32Array(0);
    if (this.passthrough) return input.slice();

    const buf = new Float32Array(this.buffer.length + input.length);
    buf.set(this.buffer, 0);
    buf.set(input, this.buffer.length);

    const out: number[] = [];
    let pos = this.position;
    while (Math.floor(pos) + 1 < buf.length) {
      const i = Math.floor(pos);
      const frac = pos - i;
      const a = buf[i] ?? 0;
      const b = buf[i + 1] ?? a;
      out.push(a + (b - a) * frac);
      pos += this.ratio;
    }

    // "pos" now points at the next output sample; keep everything it depends on.
    const keepFrom = Math.min(Math.floor(pos), buf.length);
    this.buffer = buf.slice(keepFrom);
    this.position = pos - keepFrom;
    return Float32Array.from(out);
  }
}
