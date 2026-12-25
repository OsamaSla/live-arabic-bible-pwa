import { describe, expect, it } from 'vitest';
import { StreamingResampler } from '../src/lib/audio/resampler';

function ramp(length: number, step = 1): Float32Array {
  return Float32Array.from({ length }, (_, i) => i * step);
}

describe('StreamingResampler', () => {
  it('rejects non-positive sample rates', () => {
    expect(() => new StreamingResampler(0, 16000)).toThrow(RangeError);
    expect(() => new StreamingResampler(48000, -1)).toThrow(RangeError);
  });

  it('passes samples through unchanged when rates match', () => {
    const r = new StreamingResampler(16000, 16000);
    const input = Float32Array.from([0.1, -0.2, 0.3]);
    const out = r.process(input);
    expect(Array.from(out)).toEqual(Array.from(input));
    expect(out).not.toBe(input);
  });

  it('returns empty output for empty input', () => {
    const r = new StreamingResampler(48000, 16000);
    expect(r.process(new Float32Array(0)).length).toBe(0);
  });

  it('downsamples 48 kHz to 16 kHz (ratio 3) on a constant signal', () => {
    const r = new StreamingResampler(48000, 16000);
    const input = new Float32Array(4800).fill(0.5);
    const out = r.process(input);
    expect(out.length).toBe(1600);
    for (const v of out) expect(v).toBeCloseTo(0.5, 6);
  });

  it('downsamples 32 kHz to 16 kHz (ratio 2) on a linear ramp', () => {
    const r = new StreamingResampler(32000, 16000);
    const out = r.process(ramp(20));
    // picks input indices 0, 2, 4, ... 18 (stops before needing sample 20)
    expect(Array.from(out)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
  });

  it('upsamples 8 kHz to 16 kHz (ratio 0.5) with interpolation', () => {
    const r = new StreamingResampler(8000, 16000);
    const out = r.process(Float32Array.from([0, 1, 2, 3]));
    expect(Array.from(out)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
  });

  it('continues seamlessly across chunks at a fractional ratio', () => {
    // 44.1 kHz -> 16 kHz: 2.75625 input samples per output sample.
    const input = Float32Array.from({ length: 400 }, (_, i) => Math.sin(i / 7));
    const inputRate = 44100;
    const outputRate = 16000;

    const oneShot = new StreamingResampler(inputRate, outputRate).process(input);

    const streamed = new StreamingResampler(inputRate, outputRate);
    const chunks: number[] = [];
    for (let offset = 0; offset < input.length; offset += 37) {
      const piece = input.subarray(offset, Math.min(input.length, offset + 37));
      for (const v of streamed.process(piece)) chunks.push(v);
    }

    // One-shot stops when the right neighbour is missing; streaming may emit a
    // few extra samples after the next chunk arrives, but must agree on the overlap.
    expect(chunks.length).toBeGreaterThanOrEqual(oneShot.length);
    expect(oneShot.length).toBeGreaterThan(100);
    for (let i = 0; i < oneShot.length; i++) {
      expect(chunks[i] ?? Number.NaN).toBeCloseTo(oneShot[i] ?? Number.NaN, 5);
    }
    // 400 / 2.75625 ≈ 145 output samples.
    expect(oneShot.length).toBeGreaterThanOrEqual(144);
    expect(oneShot.length).toBeLessThanOrEqual(146);
  });

  it('reset() clears buffered state', () => {
    const r = new StreamingResampler(8000, 16000);
    expect(Array.from(r.process(Float32Array.from([0, 1, 2, 3])))).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
    r.reset();
    expect(Array.from(r.process(Float32Array.from([10, 11, 12, 13])))).toEqual([10, 10.5, 11, 11.5, 12, 12.5]);
  });
});
