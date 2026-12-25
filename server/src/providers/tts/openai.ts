import { AUDIO_OUT_SAMPLE_RATE } from '@assembly/shared';
import { bytesToInt16 } from '../../audio/pcm';
import type { TtsInput, TtsProvider, TtsResult } from '../types';
import { assertOk, fetchWithTimeout, joinUrl } from '../http';

export interface OpenAiTtsConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  voice: string;
  timeoutMs: number;
  maxChars: number;
}

/**
 * OpenAI speech synthesis requesting `response_format: 'pcm'`, which returns raw
 * 24 kHz mono PCM16 little-endian — exactly what the relay fans out, so no
 * server-side audio decoding is needed.
 */
export class OpenAiTtsProvider implements TtsProvider {
  readonly name = 'openai';
  readonly sampleRate = AUDIO_OUT_SAMPLE_RATE;

  constructor(private readonly cfg: OpenAiTtsConfig) {}

  async synthesize(input: TtsInput): Promise<TtsResult> {
    const text = input.text.trim().slice(0, this.cfg.maxChars);
    if (!text) throw new Error('Cannot synthesize empty text');

    const res = await fetchWithTimeout(
      joinUrl(this.cfg.baseUrl, 'audio/speech'),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.cfg.model,
          voice: this.cfg.voice,
          input: text,
          response_format: 'pcm',
        }),
      },
      this.cfg.timeoutMs,
      input.signal,
    );
    await assertOk(res, 'OpenAI TTS');
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength === 0) throw new Error('OpenAI TTS returned empty audio');
    return { pcm: bytesToInt16(bytes), sampleRate: this.sampleRate };
  }
}
