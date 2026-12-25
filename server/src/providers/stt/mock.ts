import type { SttProvider, SttStream, SttStreamOptions } from '../types';
import { DEMO_PHRASES } from '../mock-data';

/**
 * Demo STT: ignores audio content and emits one canned phrase per interval of
 * received audio, driven purely by the host's microphone stream. The script
 * rotates through English, German, Hebrew and French lines.
 */
export class MockSttProvider implements SttProvider {
  readonly name = 'mock';
  readonly streaming = false;

  constructor(private readonly phraseIntervalSeconds = 3.2) {}

  openStream(options: SttStreamOptions): Promise<SttStream> {
    const samplesPerPhrase = Math.max(1, Math.round(options.sampleRate * this.phraseIntervalSeconds));
    let samples = 0;
    let nextIndex = 0;
    let ended = false;

    return Promise.resolve({
      pushAudio: (pcm: Int16Array) => {
        if (ended) return;
        samples += pcm.length;
        while (samples >= samplesPerPhrase) {
          samples -= samplesPerPhrase;
          const phrase = DEMO_PHRASES[nextIndex % DEMO_PHRASES.length]!;
          nextIndex += 1;
          // Emit asynchronously like a real STT stream would.
          queueMicrotask(() => {
            if (!ended) options.onFinal({ text: phrase.text, language: phrase.language });
          });
        }
      },
      end: () => {
        ended = true;
        return Promise.resolve();
      },
    });
  }
}
