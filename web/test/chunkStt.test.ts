import { describe, expect, it } from 'vitest';
import { AUDIO_IN_SAMPLE_RATE } from '@assembly/shared';
import {
  ChunkSttFallback,
  isAudiblePcm,
  pcm16ToBase64,
  resampleToPcm16,
} from '../src/lib/chunkStt';

describe('chunked STT fallback helpers', () => {
  it('encodes PCM16 little-endian samples as base64 bytes', () => {
    const pcm = new Int16Array([1, -1, 256]);
    const bytes = Buffer.from(pcm16ToBase64(pcm), 'base64');
    expect(bytes.readInt16LE(0)).toBe(1);
    expect(bytes.readInt16LE(2)).toBe(-1);
    expect(bytes.readInt16LE(4)).toBe(256);
  });

  it('skips silent chunks and accepts audible speech', () => {
    expect(isAudiblePcm(new Int16Array(0))).toBe(false);
    expect(isAudiblePcm(new Int16Array(640))).toBe(false);
    const loud = new Int16Array(640);
    for (let i = 0; i < loud.length; i += 1) loud[i] = Math.round(4000 * Math.sin(i / 5));
    expect(isAudiblePcm(loud)).toBe(true);
  });

  it('resamples audio to 16 kHz mono PCM16', () => {
    const input = new Float32Array(3200);
    for (let i = 0; i < input.length; i += 1) input[i] = Math.sin(i / 8) * 0.5;
    expect(resampleToPcm16(input, AUDIO_IN_SAMPLE_RATE).length).toBe(3200);
    const resampled = resampleToPcm16(input, 32000);
    expect(resampled.length).toBe(1600);
    expect(Math.max(...resampled.map(Math.abs))).toBeGreaterThan(1000);
  });

  it('reports unsupported when MediaRecorder is unavailable', () => {
    expect(ChunkSttFallback.isSupported()).toBe(false);
    const fallback = new ChunkSttFallback({
      stream: {} as MediaStream,
      onChunk: () => undefined,
    });
    expect(fallback.start()).toBe(false);
    expect(fallback.active).toBe(false);
  });
});
