/** PCM conversion helpers shared by mic capture and playback. */

/** Converts mono Float32 samples in [-1, 1] to PCM signed 16-bit little-endian samples. */
export function floatToPcm16(input: Float32Array): Int16Array {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i] ?? 0));
    out[i] = Math.round(s < 0 ? s * 32768 : s * 32767);
  }
  return out;
}

/**
 * Converts PCM16 samples to Float32 in [-1, 1). When `output` is given, writes
 * into it in place (used to fill an AudioBuffer channel without allocating).
 */
export function pcm16ToFloat(input: Int16Array, output?: Float32Array): Float32Array {
  const out = output ?? new Float32Array(input.length);
  const n = Math.min(input.length, out.length);
  for (let i = 0; i < n; i++) {
    out[i] = (input[i] ?? 0) / 32768;
  }
  return out;
}

/** RMS level of Float32 samples in dBFS (-Infinity for silence / empty input). */
export function rmsDb(samples: Float32Array): number {
  if (samples.length === 0) return -Infinity;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] ?? 0;
    sum += s * s;
  }
  const rms = Math.sqrt(sum / samples.length);
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

/** Maps a dBFS value to a 0..1 meter level (-60 dB .. 0 dB). */
export function dbToLevel(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db + 60) / 60));
}
