import { describe, expect, it } from 'vitest';
import { UtteranceEndpointer } from '../src/audio/vad';
import { bufferToInt16, bytesToInt16, encodeWavPcm16, rmsDb } from '../src/audio/pcm';

const SAMPLE_RATE = 16000;
const FRAME = 320; // 20 ms

function tone(frames: number, amplitude = 4000): Int16Array {
  const out = new Int16Array(frames * FRAME);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE) * amplitude);
  }
  return out;
}

function silence(frames: number): Int16Array {
  return new Int16Array(frames * FRAME);
}

function concat(...parts: Int16Array[]): Int16Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Int16Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

describe('UtteranceEndpointer', () => {
  it('cuts an utterance after trailing silence and includes pre-roll', () => {
    const ep = new UtteranceEndpointer();
    // 5 silent frames (100 ms) then 50 speech frames (1000 ms) then 40 silent frames (800 ms).
    const result = ep.feed(concat(silence(5), tone(50), silence(40)));
    expect(result).toHaveLength(1);
    // pre-roll (5) + speech (50) + silence until endSilenceMs (38 frames) = 93 frames
    expect(result[0]?.length).toBe(93 * FRAME);
  });

  it('emits nothing for silence or a tiny click below minSpeechMs', () => {
    const ep = new UtteranceEndpointer();
    expect(ep.feed(silence(200))).toEqual([]);
    // 4 speech frames = 80 ms of speech, then silence: below 300 ms minimum.
    expect(ep.feed(concat(tone(4), silence(80)))).toEqual([]);
  });

  it('caps long continuous speech at maxSegmentMs and handles arbitrary chunk sizes', () => {
    const ep = new UtteranceEndpointer({ maxSegmentMs: 1000, minSpeechMs: 100 });
    // Feed 2.5 s of continuous speech in odd-sized chunks.
    const speech = tone(125);
    const out: Int16Array[] = [];
    for (let offset = 0; offset < speech.length; offset += 777) {
      out.push(...ep.feed(speech.slice(offset, offset + 777)));
    }
    expect(out.length).toBeGreaterThanOrEqual(2);
    for (const utt of out) expect(utt.length).toBeLessThanOrEqual(1000 * (SAMPLE_RATE / 1000) + FRAME);
    expect(out[0]?.length).toBe(50 * FRAME); // exactly 1000 ms
  });

  it('flushes in-progress speech on end of stream', () => {
    const ep = new UtteranceEndpointer();
    expect(ep.feed(tone(20))).toEqual([]); // still in speech, no trailing silence yet
    const tail = ep.flush();
    expect(tail).not.toBeNull();
    expect(tail!.length).toBe(20 * FRAME);
    expect(ep.flush()).toBeNull();
  });
});

describe('PCM helpers', () => {
  it('computes RMS in dBFS', () => {
    expect(rmsDb(new Int16Array(0))).toBe(-Infinity);
    expect(rmsDb(new Int16Array(320))).toBe(-Infinity);
    const full = new Int16Array(320).fill(32767);
    expect(rmsDb(full)).toBeCloseTo(0, 1);
    const half = new Int16Array(320).fill(16384);
    expect(rmsDb(half)).toBeCloseTo(-6, 0);
  });

  it('encodes a valid PCM16 WAV header', () => {
    const wav = encodeWavPcm16(Int16Array.from([1, -1, 256]), 16000);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(40)).toBe(6);
    expect(wav.length).toBe(50);
    expect(wav.readInt16LE(44)).toBe(1);
    expect(wav.readInt16LE(46)).toBe(-1);
    expect(wav.readInt16LE(48)).toBe(256);
  });

  it('round-trips PCM bytes including unaligned buffers', () => {
    const pcm = Int16Array.from([100, -200, 300, -400]);
    const raw = Buffer.from(pcm.buffer);
    expect([...bufferToInt16(raw)]).toEqual([...pcm]);

    // 1-byte offset forces the copy path.
    const shifted = Buffer.concat([Buffer.from([0]), raw]).subarray(1);
    expect([...bufferToInt16(shifted)]).toEqual([...pcm]);
    // Odd byte count drops the incomplete trailing sample.
    expect([...bufferToInt16(Buffer.from([1, 0, 2]))]).toEqual([1]);

    const bytes = new Uint8Array([1, 0, 255, 255]);
    expect([...bytesToInt16(bytes)]).toEqual([1, -1]);
  });
});
