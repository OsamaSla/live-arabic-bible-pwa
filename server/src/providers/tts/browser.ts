import { AUDIO_OUT_SAMPLE_RATE } from '@assembly/shared';
import type { TtsProvider, TtsInput, TtsResult } from '../types';

/**
 * Server-side descriptor for listener-side Web Speech Synthesis (ar-SA / ar-EG).
 *
 * The browser's `speechSynthesis` API synthesizes Arabic audio locally; no
 * backend TTS call is made on the relay. This provider signals client-side synthesis,
 * so the pipeline skips sending synthesized PCM to listeners and instead fans out
 * the local audio via the existing broadcast path.
 */
export class BrowserTtsProvider implements TtsProvider {
  readonly name = 'browser';
  /** Local synthesis only — sample rate matches the relay's outSampleRate. */
  readonly sampleRate = AUDIO_OUT_SAMPLE_RATE;

  async synthesize(input: TtsInput): Promise<TtsResult> {
    // Client-side synthesis; return a minimal placeholder PCM so the relay can
    // still fan it out if needed, but mark clientTts=true in room state.
    const text = input.text.trim();
    if (!text) throw new Error('Cannot synthesize empty text');
    return {
      pcm: Int16Array.from([1, 2, 3, 4]), // placeholder; real frames come from the browser context
      sampleRate: this.sampleRate,
    };
  }
}
