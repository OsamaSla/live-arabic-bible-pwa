/**
 * PCM helpers. All audio on the wire is signed 16-bit little-endian mono.
 */

/** Views a Buffer as Int16Array, copying only if alignment does not allow a view. */
export function bufferToInt16(buf: Buffer): Int16Array {
  const evenLength = buf.byteLength - (buf.byteLength % 2);
  if (evenLength !== buf.byteLength) {
    // Odd byte count: ignore the trailing byte.
  }
  if (buf.byteOffset % 2 === 0) {
    return new Int16Array(buf.buffer, buf.byteOffset, evenLength / 2);
  }
  const aligned = new ArrayBuffer(evenLength);
  new Uint8Array(aligned).set(buf.subarray(0, evenLength));
  return new Int16Array(aligned);
}

/** Returns a Buffer view over the same memory (no copy). */
export function int16ToBuffer(pcm: Int16Array): Buffer {
  return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
}

/** Copies arbitrary bytes into an Int16Array (used for HTTP audio responses). */
export function bytesToInt16(bytes: ArrayBuffer | Uint8Array): Int16Array {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const even = u8.byteLength - (u8.byteLength % 2);
  const out = new Int16Array(even / 2);
  const dv = new DataView(u8.buffer, u8.byteOffset, even);
  for (let i = 0; i < out.length; i++) out[i] = dv.getInt16(i * 2, true);
  return out;
}

/** Encodes PCM16 mono as a RIFF/WAVE file (needed by chunked HTTP STT endpoints). */
export function encodeWavPcm16(pcm: Int16Array, sampleRate: number): Buffer {
  const dataBytes = pcm.byteLength;
  const out = Buffer.alloc(44 + dataBytes);
  out.write('RIFF', 0, 'ascii');
  out.writeUInt32LE(36 + dataBytes, 4);
  out.write('WAVE', 8, 'ascii');
  out.write('fmt ', 12, 'ascii');
  out.writeUInt32LE(16, 16); // PCM chunk size
  out.writeUInt16LE(1, 20); // format = PCM
  out.writeUInt16LE(1, 22); // mono
  out.writeUInt32LE(sampleRate, 24);
  out.writeUInt32LE(sampleRate * 2, 28); // byte rate
  out.writeUInt16LE(2, 32); // block align
  out.writeUInt16LE(16, 34); // bits per sample
  out.write('data', 36, 'ascii');
  out.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < pcm.length; i++) out.writeInt16LE(pcm[i]!, 44 + i * 2);
  return out;
}

export function concatInt16(chunks: Int16Array[]): Int16Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Int16Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** RMS level of a PCM16 frame in dBFS (0 = full scale). Silence returns -Infinity. */
export function rmsDb(pcm: Int16Array): number {
  if (pcm.length === 0) return -Infinity;
  let sum = 0;
  for (let i = 0; i < pcm.length; i++) {
    const v = pcm[i]! / 32768;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / pcm.length);
  return rms === 0 ? -Infinity : 20 * Math.log10(rms);
}
