import { AUDIO_OUT_SAMPLE_RATE } from '@assembly/shared';
import { bytesToInt16 } from '../../audio/pcm';
import type { TtsInput, TtsProvider, TtsResult } from '../types';
import { assertOk, fetchWithTimeout, toError } from '../http';

export interface ElevenLabsTtsConfig {
  apiKey: string;
  voiceId: string;
  model: string;
  timeoutMs: number;
  maxChars: number;
}

/**
 * ElevenLabs TTS requesting `output_format=pcm_24000` (raw 24 kHz mono PCM16).
 * Flash models keep latency low for live broadcast.
 */
export class ElevenLabsTtsProvider implements TtsProvider {
  readonly name = 'elevenlabs';
  readonly sampleRate = AUDIO_OUT_SAMPLE_RATE;

  constructor(private readonly cfg: ElevenLabsTtsConfig) {}

  async synthesize(input: TtsInput): Promise<TtsResult> {
    const text = input.text.trim().slice(0, this.cfg.maxChars);
    if (!text) throw new Error('Cannot synthesize empty text');

    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
      this.cfg.voiceId,
    )}?output_format=pcm_24000`;
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'xi-api-key': this.cfg.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text,
          model_id: this.cfg.model,
          voice_settings: { stability: 0.5, similarity_boost: 0.75 },
        }),
      },
      this.cfg.timeoutMs,
      input.signal,
    );
    await assertOk(res, 'ElevenLabs TTS');
    let bytes: ArrayBuffer;
    try {
      bytes = await res.arrayBuffer();
    } catch (err) {
      throw new Error(`ElevenLabs TTS body could not be read: ${toError(err).message}`);
    }
    if (bytes.byteLength === 0) throw new Error('ElevenLabs TTS returned empty audio');
    return { pcm: bytesToInt16(bytes), sampleRate: this.sampleRate };
  }
}
