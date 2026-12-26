import type { GlossaryEntry, TargetDialect, TargetLang } from '@assembly/shared';

/** ---------- STT ---------- */

export interface SttSegment {
  text: string;
  /** Detected or configured language code, if known. */
  language?: string;
}

export interface SttStreamOptions {
  /** 'auto' or a language code from SOURCE_LANGS. */
  language: string;
  /** Always 16000 for the relay pipeline. */
  sampleRate: number;
  onFinal: (segment: SttSegment) => void;
  onError: (error: Error) => void;
}

export interface SttStream {
  /** Push mono PCM16 at the rate given in SttStreamOptions. Never throws. */
  pushAudio(pcm: Int16Array): void;
  /** Flush and release upstream resources. Safe to call once. */
  end(): Promise<void>;
}

export interface SttTranscribeOptions {
  /** 'auto' or a language code from SOURCE_LANGS. */
  language: string;
  sampleRate: number;
}

export interface SttProvider {
  readonly name: string;
  /** True when pushAudio streams to a persistent upstream session. */
  readonly streaming: boolean;
  openStream(options: SttStreamOptions): Promise<SttStream>;
  /**
   * Optional one-shot transcription of an already-complete utterance segment
   * (no extra endpointing), used by the chunked REST fallback.
   */
  transcribeAudio?(pcm: Int16Array, options: SttTranscribeOptions): Promise<SttSegment | null>;
}

/** ---------- Machine translation ---------- */

export interface TranslationContextPair {
  source: string;
  /** Translation of `source` into the same target language. */
  translation: string;
}

export interface TranslateInput {
  text: string;
  /** Source language code, when known. Undefined means auto-detect. */
  language?: string;
  /** Target language for the translation (default 'ar'). */
  targetLang?: TargetLang;
  dialect: TargetDialect;
  /** Host's custom terms/names with preferred Arabic renderings (Arabic target only). */
  glossary?: GlossaryEntry[];
  /** Previous source→translation pairs for terminology/pronoun consistency. */
  context: TranslationContextPair[];
  signal?: AbortSignal;
}

export interface TranslateResult {
  /** Translated text in the requested target language. */
  text: string;
}

export interface TranslatorProvider {
  readonly name: string;
  translate(input: TranslateInput): Promise<TranslateResult>;
}

/** ---------- TTS ---------- */

export interface TtsInput {
  text: string;
  dialect: TargetDialect;
  signal?: AbortSignal;
}

export interface TtsResult {
  /** Mono PCM16 little-endian. */
  pcm: Int16Array;
  /** Sample rate of `pcm`; listeners are told via the audio-format field. */
  sampleRate: number;
}

export interface TtsProvider {
  readonly name: string;
  readonly sampleRate: number;
  synthesize(input: TtsInput): Promise<TtsResult>;
}

export interface Providers {
  stt: SttProvider;
  mt: TranslatorProvider;
  tts: TtsProvider;
}
