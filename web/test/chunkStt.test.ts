import { describe, expect, it, vi } from 'vitest';
import {
  ChunkSttFallback,
  PcmSpeechSegmenter,
  isAudiblePcm,
  pcm16ToBase64,
  UTTERANCE_END_SILENCE_MS,
  UTTERANCE_SEGMENT_MS,
} from '../src/lib/chunkStt';

const SAMPLE_RATE = 16000;
const FRAME_MS = 20;
const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000;

function tone(ms: number, amplitude = 4000): Int16Array {
  const samples = Math.round((SAMPLE_RATE * ms) / 1000);
  const out = new Int16Array(samples);
  for (let i = 0; i < samples; i += 1) {
    out[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE) * amplitude);
  }
  return out;
}

function silence(ms: number): Int16Array {
  return new Int16Array(Math.round((SAMPLE_RATE * ms) / 1000));
}

function concat(...parts: Int16Array[]): Int16Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Int16Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('utterance chunk STT fallback', () => {
  it('encodes PCM16 little-endian samples as base64 bytes', () => {
    const pcm = new Int16Array([1, -1, 256]);
    const bytes = Buffer.from(pcm16ToBase64(pcm), 'base64');
    expect(bytes.readInt16LE(0)).toBe(1);
    expect(bytes.readInt16LE(2)).toBe(-1);
    expect(bytes.readInt16LE(4)).toBe(256);
  });

  it('skips silent audio and accepts audible speech', () => {
    expect(isAudiblePcm(new Int16Array(0))).toBe(false);
    expect(isAudiblePcm(new Int16Array(640))).toBe(false);
    expect(isAudiblePcm(tone(200))).toBe(true);
  });

  it('waits for a 15 s max cap and end-of-thought silence by default', () => {
    expect(UTTERANCE_SEGMENT_MS).toBe(15_000);
    expect(UTTERANCE_END_SILENCE_MS).toBe(1400);
  });

  it('cuts a complete utterance when silence follows speech and keeps a short tail', () => {
    const segmenter = new PcmSpeechSegmenter();
    const frames: Int16Array[] = [];
    // Feed 40 ms frames (like MicCapture) to exercise residual frame buffering.
    const feed = (pcm: Int16Array) => {
      for (let offset = 0; offset < pcm.length; offset += FRAME_SAMPLES * 2) {
        frames.push(...segmenter.feed(pcm.slice(offset, offset + FRAME_SAMPLES * 2)));
      }
    };
    feed(silence(120));
    feed(tone(600));
    // 1000 ms silence is not enough to finalize an end-of-thought segment.
    feed(silence(1000));
    expect(frames).toHaveLength(0);
    // Crossing the 1400 ms silence threshold emits the speech segment.
    feed(silence(460));
    expect(frames).toHaveLength(1);
    const segment = frames[0]!;
    // Trimmed to last speech frame + 150 ms tail (not the full 960 ms silence).
    const durationMs = (segment.length / SAMPLE_RATE) * 1000;
    expect(durationMs).toBeGreaterThanOrEqual(600);
    expect(durationMs).toBeLessThanOrEqual(1200);
    expect(isAudiblePcm(segment)).toBe(true);
  });

  it('ignores short noise blips below the minimum speech duration', () => {
    const segmenter = new PcmSpeechSegmenter();
    expect(segmenter.feed(tone(80))).toHaveLength(0);
    expect(segmenter.feed(silence(1000))).toHaveLength(0);
  });

  it('hard-caps very long continuous speech at the configured maximum', () => {
    const segmenter = new PcmSpeechSegmenter({
      maxSegmentMs: 400,
      endSilenceMs: 2000,
      smartCutSearchMs: 100,
    });
    const segments: Int16Array[] = [];
    for (let offset = 0; offset < tone(600).length; offset += FRAME_SAMPLES * 2) {
      segments.push(...segmenter.feed(tone(600).slice(offset, offset + FRAME_SAMPLES * 2)));
    }
    expect(segments.length).toBeGreaterThanOrEqual(1);
    const firstMs = (segments[0]!.length / SAMPLE_RATE) * 1000;
    expect(firstMs).toBeGreaterThan(0);
    expect(firstMs).toBeLessThanOrEqual(400);
  });

  it('flushes a pending utterance manually and reports speech state', async () => {
    const chunks: Int16Array[] = [];
    const diagnostics: string[] = [];
    const speechStates: boolean[] = [];
    const fallback = new ChunkSttFallback({
      onChunk: (pcm) => {
        chunks.push(pcm);
      },
      onDiagnostic: (event) => diagnostics.push(event.type),
      onSpeechChange: (speaking) => speechStates.push(speaking),
      segmenter: { endSilenceMs: 5000, maxSegmentMs: 15_000 },
    });
    expect(fallback.start()).toBe(true);
    fallback.pushFrame(tone(240));
    expect(fallback.flush()).toBe(true);
    expect(fallback.flush()).toBe(false);
    await flushMicrotasks();
    expect(chunks).toHaveLength(1);
    expect(chunks[0]!.length / SAMPLE_RATE).toBeGreaterThanOrEqual(0.2);
    expect(speechStates).toEqual([true, false]);
    expect(diagnostics).toContain('chunk-segment');
    fallback.stop();
  });

  it('manual flush sends even a very short utterance right after speech begins', async () => {
    const onChunk = vi.fn();
    const fallback = new ChunkSttFallback({
      onChunk,
      segmenter: { endSilenceMs: 900, maxSegmentMs: 15_000, minSpeechMs: 220 },
    });
    fallback.start();
    // Only one 20 ms speech frame: auto-endpoint would ignore it, manual flush must not.
    fallback.pushFrame(tone(20));
    expect(fallback.flush()).toBe(true);
    await flushMicrotasks();
    expect(onChunk).toHaveBeenCalledTimes(1);
    fallback.stop();
  });

  it('reports pending state synchronously on manual flush until upload completes', async () => {
    let release: (() => void) | null = null;
    const pendingStates: number[] = [];
    const fallback = new ChunkSttFallback({
      onChunk: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      onPendingChange: (pending) => pendingStates.push(pending),
      segmenter: { endSilenceMs: 5000, maxSegmentMs: 15_000 },
    });
    fallback.start();
    fallback.pushFrame(tone(240));
    expect(fallback.flush()).toBe(true);
    // Translating indicator must flip before the upload promise resolves.
    expect(pendingStates[pendingStates.length - 1]).toBe(1);
    await flushMicrotasks();
    expect(release).not.toBeNull();
    release!();
    await flushMicrotasks();
    expect(pendingStates[pendingStates.length - 1]).toBe(0);
    fallback.stop();
  });

  it('flushes pending speech when paused and does not emit on stop', async () => {
    const onChunk = vi.fn();
    const diagnostics: string[] = [];
    const fallback = new ChunkSttFallback({
      onChunk,
      onDiagnostic: (event) => diagnostics.push(event.type),
      segmenter: { endSilenceMs: 5000, maxSegmentMs: 15_000 },
    });
    fallback.start();
    fallback.pushFrame(concat(silence(40), tone(240)));
    fallback.setPaused(true);
    await flushMicrotasks();
    expect(onChunk).toHaveBeenCalledTimes(1);
    expect(diagnostics).toContain('chunk-paused');

    // While paused, frames are ignored; stop discards the buffered speech.
    fallback.pushFrame(tone(300));
    fallback.setPaused(false);
    fallback.pushFrame(tone(100));
    fallback.stop();
    await flushMicrotasks();
    expect(onChunk).toHaveBeenCalledTimes(1);
  });
});
