import { UtteranceEndpointer } from '../../audio/vad';
import { encodeWavPcm16 } from '../../audio/pcm';
import type { SttProvider, SttStream, SttStreamOptions } from '../types';
import { assertOk, fetchWithTimeout, joinUrl, toError } from '../http';

export interface OpenAiSttConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  /** Optional override for the per-language Bible vocabulary hint sent with known languages. */
  prompt?: string;
}

/**
 * Vocabulary hints sent as Whisper's `prompt` so Bible book names and terms are
 * transcribed with the expected spelling. Only attached when the language is
 * known explicitly — with auto-detect, a prompt could bias language detection.
 */
export const BIBLE_STT_PROMPTS: Record<string, string> = {
  ar: 'تعليم من الكتاب المقدس. مصطلحات وأسماء: يسوع، المسيح، النعمة، التوبة، الإيمان، الخلاص، الإنجيل، الروح القدس، الرب، التكوين، المزامير، إشعياء، متى، مرقس، لوقا، يوحنا، أعمال الرسل، رومية، كورنثوس، أفسس، العبرانيين، الرؤيا.',
  en: 'A Bible teaching sermon. Scripture references and terms: Genesis, Psalms, Isaiah, Matthew, Mark, Luke, John, Acts, Romans, Corinthians, Ephesians, Hebrews, Revelation; grace, salvation, repentance, faith, the Gospel, the Lord Jesus Christ, the Holy Spirit.',
  de: 'Eine Bibelpredigt. Begriffe: Gnade, Erlösung, Buße, Glaube, das Evangelium, der Herr Jesus Christus, der Heilige Geist, Psalmen, Johannes, Römer, Epheser, Hebräer.',
  he: 'דרשת תנ"ך ובשורה. מונחים: ישוע, המשיח, החסד, האמונה, התשובה, הישועה, רוח הקודש, הבשורה, תהלים, ישעיהו, יוחנן, הרומים, האפסים, העברים.',
  fr: 'Une prédication biblique. Termes : la grâce, le salut, la repentance, la foi, l’Évangile, le Seigneur Jésus-Christ, le Saint-Esprit, Psaumes, Jean, Romains, Éphésiens, Hébreux.',
};

/**
 * OpenAI Whisper-compatible STT. The API is not streaming, so an energy
 * endpointer cuts utterances (≤ 8 s) and each utterance is uploaded as a WAV.
 * Expect ~1–2.5 s latency plus upload time; use Deepgram when lower latency
 * matters more than keeping a single vendor.
 */
export class OpenAiSttProvider implements SttProvider {
  readonly name = 'openai';
  readonly streaming = false;

  constructor(private readonly cfg: OpenAiSttConfig) {}

  async openStream(options: SttStreamOptions): Promise<SttStream> {
    const endpointer = new UtteranceEndpointer({ sampleRate: options.sampleRate });
    const inflight = new Set<Promise<void>>();
    let ended = false;

    const transcribe = async (pcm: Int16Array): Promise<void> => {
      try {
        const wav = encodeWavPcm16(pcm, options.sampleRate);
        const form = new FormData();
        form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'utterance.wav');
        form.set('model', this.cfg.model);
        form.set('response_format', 'json');
        const language = options.language;
        if (language && language !== 'auto') {
          form.set('language', language);
          const prompt = this.cfg.prompt ?? BIBLE_STT_PROMPTS[language];
          if (prompt) form.set('prompt', prompt);
        }

        const res = await fetchWithTimeout(
          joinUrl(this.cfg.baseUrl, 'audio/transcriptions'),
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${this.cfg.apiKey}` },
            body: form,
          },
          this.cfg.timeoutMs,
        );
        await assertOk(res, 'OpenAI STT');
        const body = (await res.json()) as { text?: unknown };
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (text && !ended) {
          options.onFinal({
            text,
            language: language && language !== 'auto' ? language : undefined,
          });
        }
      } catch (err) {
        options.onError(toError(err));
      }
    };

    const track = (p: Promise<void>): void => {
      inflight.add(p);
      void p.finally(() => inflight.delete(p));
    };

    return {
      pushAudio: (pcm: Int16Array) => {
        if (ended) return;
        for (const utterance of endpointer.feed(pcm)) track(transcribe(utterance));
      },
      end: async () => {
        if (ended) return;
        ended = true;
        const tail = endpointer.flush();
        if (tail) track(transcribe(tail));
        await Promise.allSettled([...inflight]);
      },
    };
  }
}
