import type { GlossaryEntry, SessionContext, TargetDialect, TargetLang } from '@assembly/shared';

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
  /** Optional terms to boost recognition (Deepgram Nova-3 keyterm; ignored elsewhere). */
  keyterms?: string[];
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
  /** Optional terms to boost recognition (Deepgram Nova-3 keyterm; ignored elsewhere). */
  keyterms?: string[];
  signal?: AbortSignal;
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
  /** Host's custom terms/names with preferred Arabic renderings (injected into every request). */
  glossary?: GlossaryEntry[];
  /** Previous source→translation pairs for terminology/pronoun consistency (last 3). */
  context: TranslationContextPair[];
  /** Background-detected biblical topic/passage/key terms for this session. */
  sessionContext?: SessionContext;
  /** Rolling last 3 translated sentences (same target bucket), most recent last. */
  recentTranslations?: string[];
  signal?: AbortSignal;
}

export interface TranslateResult {
  /** Translated text in the requested target language. */
  text: string;
}

/** Input for the lightweight background topic/passage classifier. */
export interface SessionContextInput {
  /** Recent finalized source utterances, oldest first (bounded by the pipeline). */
  utterances: string[];
  /** Known source language code, when not auto. */
  language?: string;
  glossary: GlossaryEntry[];
  /** Previously detected context, so updates can refine rather than restart. */
  previous?: SessionContext | null;
  signal?: AbortSignal;
}

export interface TranslatorProvider {
  readonly name: string;
  translate(input: TranslateInput): Promise<TranslateResult>;
  /**
   * Optional lightweight background classification of the active biblical
   * subject, likely passage and core vocabulary. Must not be awaited by the
   * live caption path.
   */
  classifySessionContext?(input: SessionContextInput): Promise<SessionContext | null>;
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
