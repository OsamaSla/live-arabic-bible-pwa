import type { SttProvider, SttStream, SttStreamOptions } from '../types';

/**
 * Server-side descriptor for browser-side Web Speech API recognition.
 *
 * SpeechRecognition runs in the host's browser (Chrome/Edge/Safari), not on
 * this Node server. This provider tells the relay that STT is client-side, so
 * the pipeline skips opening an upstream STT stream and instead accepts final
 * transcripts through the host WS `transcript` command routed to
 * TranslationPipeline.pushTranscript().
 *
 * openStream() exists only to satisfy the SttProvider interface; it must never
 * be called because browser mode bypasses it entirely.
 */
export class BrowserSttProvider implements SttProvider {
  readonly name = 'browser';
  /** No persistent upstream STT session lives on the relay in browser mode. */
  readonly streaming = false;

  async openStream(_options: SttStreamOptions): Promise<SttStream> {
    throw new Error(
      'Browser STT provider does not open an upstream stream; transcripts arrive via the host WebSocket transcript command.',
    );
  }
}
