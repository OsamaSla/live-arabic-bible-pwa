import { AUDIO_OUT_SAMPLE_RATE } from '@assembly/shared';
import type { TtsInput, TtsProvider, TtsResult } from '../types';
import { abortError } from '../http';

const NOTES_HZ = [293.66, 329.63, 369.99, 440.0, 493.88, 554.37, 659.25];
const AMPLITUDE = 0.13;

/**
 * Demo TTS: renders a soft pentatonic "chime" per word so listeners can verify
 * audio playback, the jitter buffer and reconnect behaviour without a TTS key.
 * It is intentionally obvious that this is NOT real speech.
 */
export class MockTtsProvider implements TtsProvider {
  readonly name = 'mock';
  readonly sampleRate = AUDIO_OUT_SAMPLE_RATE;

  synthesize(input: TtsInput): Promise<TtsResult> {
    if (input.signal?.aborted) return Promise.reject(abortError());
    const words = input.text.trim().split(/\s+/).filter(Boolean).slice(0, 80);
    const rate = this.sampleRate;
    const parts: Float32Array[] = [];

    words.forEach((word, index) => {
      const noteMs = 105 + (index % 3) * 22;
      const gapMs = 38;
      const note = Math.round((rate * noteMs) / 1000);
      const gap = Math.round((rate * gapMs) / 1000);
      const freq = NOTES_HZ[(hash(word) + index) % NOTES_HZ.length]!;
      const buf = new Float32Array(note + gap);
      const attack = Math.min(note / 2, Math.round(rate * 0.008));
      const release = Math.min(note / 2, Math.round(rate * 0.03));
      for (let i = 0; i < note; i++) {
        let env = 1;
        if (i < attack) env = i / attack;
        else if (i > note - release) env = Math.max(0, (note - i) / release);
        buf[i] = Math.sin((2 * Math.PI * freq * i) / rate) * AMPLITUDE * env;
      }
      parts.push(buf);
    });

    const total = parts.reduce((sum, p) => sum + p.length, 0);
    const pcm = new Int16Array(total);
    let offset = 0;
    for (const part of parts) {
      for (let i = 0; i < part.length; i++) {
        pcm[offset + i] = Math.max(-32768, Math.min(32767, Math.round(part[i]! * 32767)));
      }
      offset += part.length;
    }
    return Promise.resolve({ pcm, sampleRate: rate });
  }
}

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}
