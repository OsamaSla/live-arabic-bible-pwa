import {
  AUDIO_IN_SAMPLE_RATE,
  type CaptionEvent,
  type GlossaryEntry,
  type SessionSettings,
  type TargetLang,
} from '@assembly/shared';
import type {
  Providers,
  SttStream,
  TranslationContextPair,
} from '../providers/types';
import { toError } from '../providers/http';
import type { Logger } from '../logger';

export interface PipelineCallbacks {
  onCaption(caption: CaptionEvent): void;
  onAudio(pcm: Int16Array, sampleRate: number): void;
  onError(error: Error, stage: 'stt' | 'mt' | 'tts'): void;
  /** Called when a caption's TTS was skipped to protect real-time latency. */
  onDropped?(reason: 'backlog', text: string): void;
}

export interface PipelineDeps {
  providers: Providers;
  settings: SessionSettings;
  /** Host's custom glossary applied to each translation. */
  glossary?: GlossaryEntry[];
  /** If more captions than this are waiting for TTS, TTS is skipped to stay live. */
  maxBacklog: number;
  callbacks: PipelineCallbacks;
  now?: () => number;
  logger?: Logger;
  /** Target languages requested by connected listeners. Arabic is always produced. */
  listenerLangs?: () => readonly TargetLang[];
}

export interface PipelineStats {
  segmentsIn: number;
  captionsOut: number;
  audioOut: number;
  audioSkipped: number;
  queueOverflowDropped: number;
  errors: number;
  queueLength: number;
}

const MAX_QUEUED_SEGMENTS = 50;

/**
 * Per-room translation pipeline:
 *   STT stream -> ordered segment queue -> MT -> caption fan-out -> TTS -> audio fan-out.
 *
 * Segments are processed strictly in order so captions and speech stay
 * synchronised. Latency guard: when more than `maxBacklog` segments are
 * waiting, the current one is still translated (caption) but its TTS is
 * skipped — a live assembly cares more about "now" than replaying a backlog.
 */
export class TranslationPipeline {
  private settings: SessionSettings;
  private glossary: GlossaryEntry[];
  private readonly now: () => number;
  private readonly logger?: Logger;
  private readonly abort = new AbortController();
  /** True when STT runs in the host browser (Web Speech API); no server STT stream. */
  private readonly clientSTT: boolean;
  /** True when TTS runs in the listener browser (Web Speech Synthesis); no server TTS. */
  private readonly clientTTS: boolean;
  private readonly stt: Providers['stt'];

  private queue: Array<{ text: string; language?: string }> = [];
  private draining = false;
  private closed = false;

  private stream: SttStream | null = null;
  private streamGeneration = 0;
  private restartChain: Promise<void> = Promise.resolve();

  private readonly contexts = new Map<TargetLang, TranslationContextPair[]>();
  private nextCaptionId = 0;

  private readonly stats = {
    segmentsIn: 0,
    captionsOut: 0,
    audioOut: 0,
    audioSkipped: 0,
    queueOverflowDropped: 0,
    errors: 0,
  };

  constructor(private readonly deps: PipelineDeps) {
    this.settings = { ...deps.settings };
    this.glossary = (deps.glossary ?? []).map((entry) => ({ ...entry }));
    this.now = deps.now ?? Date.now;
    this.logger = deps.logger;
    this.abort = new AbortController();
    /** True when STT runs in the host browser (Web Speech API); no server STT stream. */
    this.clientSTT = deps.providers.stt.name === 'browser';
    /** True when TTS runs in the listener browser (Web Speech Synthesis); no server TTS. */
    this.clientTTS = deps.providers.tts.name === 'browser';
    this.stt = deps.providers.stt;
  }

  async start(): Promise<void> {
    if (this.closed) throw new Error('Pipeline is closed');
    if (this.clientSTT) {
      this.stream = null;
      return;
    }
    await this.openStream();
  }

  private async openStream(): Promise<void> {
    if (this.clientSTT) {
      this.stream = null;
      return;
    }
    const generation = ++this.streamGeneration;
    const stream = await this.deps.providers.stt.openStream({
      language: this.settings.sourceLang,
      sampleRate: AUDIO_IN_SAMPLE_RATE,
      onFinal: (segment) => this.handleFinal(segment.text, segment.language),
      onError: (error) => {
        if (!this.closed && generation === this.streamGeneration) {
          this.fail('stt', error);
        }
      },
    });
    if (this.closed || generation !== this.streamGeneration) {
      await stream.end().catch(() => undefined);
      return;
    }
    this.stream = stream;
  }

  /** Feed host microphone audio (mono PCM16 @ 16 kHz). Drops audio while (re)starting. */
  pushAudio(pcm: Int16Array): void {
    if (this.closed || pcm.length === 0) return;
    this.stream?.pushAudio(pcm);
  }

  /**
   * Applies new settings. A dialect change affects the next translation;
   * a source-language change reopens the STT stream.
   */
  setSettings(next: SessionSettings): Promise<void> {
    const previous = this.settings;
    this.settings = { ...next };
    if (previous.sourceLang === next.sourceLang) return Promise.resolve();
    this.restartChain = this.restartChain
      .then(() => this.restartStream())
      .catch((err) => this.fail('stt', err));
    return this.restartChain;
  }

  /** Replaces the glossary for the next translations; in-flight ones keep their copy. */
  setGlossary(next: GlossaryEntry[]): void {
    this.glossary = next.map((entry) => ({ ...entry }));
  }

  private async restartStream(): Promise<void> {
    if (this.closed) return;
    const old = this.stream;
    this.stream = null;
    await this.openStream();
    if (old) await old.end().catch(() => undefined);
  }

  getStats(): PipelineStats {
    return { ...this.stats, queueLength: this.queue.length };
  }

  async stop(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.streamGeneration += 1;
    this.abort.abort();
    this.queue = [];
    const stream = this.stream;
    this.stream = null;
    if (stream) await stream.end().catch(() => undefined);
    await this.restartChain.catch(() => undefined);
  }

  private handleFinal(rawText: string, language?: string): void {
    if (this.closed) return;
    // Browser STT mode: transcripts arrive via pushTranscript(), not via a stream.
    if (this.stt.name === 'browser') return;
    const text = rawText.trim();
    if (!text) return;
    this.stats.segmentsIn += 1;
    if (this.queue.length >= MAX_QUEUED_SEGMENTS) {
      this.queue.shift();
      this.stats.queueOverflowDropped += 1;
    }
    this.queue.push(language ? { text, language } : { text });
    void this.drain();
  }

  /**
   * Ingest a final transcript produced by the host browser's Web Speech API.
   * Mirrors handleFinal() for browser STT mode; transcripts are still ordered
   * and deduplicated like stream segments.
   */
  pushTranscript(text: string, language?: string): void {
    if (this.closed) return;
    const clean = text.trim();
    if (!clean) return;
    this.stats.segmentsIn += 1;
    if (this.queue.length >= MAX_QUEUED_SEGMENTS) {
      this.queue.shift();
      this.stats.queueOverflowDropped += 1;
    }
    this.queue.push(language ? { text: clean, language } : { text: clean });
    void this.drain();
  }

  /** Arabic is always produced; listener-selected languages are added on demand. */
  private targetLangs(): TargetLang[] {
    const langs = new Set<TargetLang>(['ar']);
    for (const lang of this.deps.listenerLangs?.() ?? []) langs.add(lang);
    return [...langs];
  }

  /**
   * Translates one segment into every requested target language in parallel.
   * Failures are reported per target; returns null only when every target failed.
   */
  private async translateSegment(
    text: string,
    language: string | undefined,
    dialect: SessionSettings['dialect'],
  ): Promise<Partial<Record<TargetLang, string>> | null> {
    const targets = this.targetLangs();
    const results = await Promise.all(
      targets.map(async (targetLang): Promise<[TargetLang, string]> => {
        try {
          // Already in the target language: echo the text without spending an MT call.
          if (language && language === targetLang) return [targetLang, text];
          const result = await this.deps.providers.mt.translate({
            text,
            ...(language ? { language } : {}),
            targetLang,
            dialect,
            ...(targetLang === 'ar' && this.glossary.length > 0
              ? { glossary: this.glossary.map((entry) => ({ ...entry })) }
              : {}),
            context: (this.contexts.get(targetLang) ?? []).slice(-4),
            signal: this.abort.signal,
          });
          const translated = result.text.trim();
          if (!translated) throw new Error('Translator returned empty text');
          return [targetLang, translated];
        } catch (err) {
          if (!this.closed) this.fail('mt', err);
          return [targetLang, ''];
        }
      }),
    );
    if (this.closed) return null;

    const translations: Partial<Record<TargetLang, string>> = {};
    for (const [targetLang, translated] of results) {
      if (!translated) continue;
      translations[targetLang] = translated;
      const list = this.contexts.get(targetLang) ?? [];
      list.push({ source: text, translation: translated });
      if (list.length > 8) list.shift();
      this.contexts.set(targetLang, list);
    }
    return Object.keys(translations).length > 0 ? translations : null;
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (!this.closed && this.queue.length > 0) {
        const item = this.queue.shift()!;
        const dialect = this.settings.dialect;
        const language =
          item.language ??
          (this.settings.sourceLang === 'auto' ? undefined : this.settings.sourceLang);

        const translations = await this.translateSegment(item.text, language, dialect);
        if (this.closed) break;
        if (!translations) continue;

        const arabic = translations.ar ?? '';
        const clientTts = this.clientTTS;
        const skipAudio = clientTts || !arabic || this.queue.length > this.deps.maxBacklog;
        const caption: CaptionEvent = {
          type: 'caption',
          id: ++this.nextCaptionId,
          source: item.text,
          arabic,
          translations,
          dialect,
          ...(language ? { sourceLang: language } : {}),
          ts: this.now(),
          audio: !skipAudio,
        };
        this.stats.captionsOut += 1;
        this.deps.callbacks.onCaption(caption);

        if (skipAudio) {
          this.stats.audioSkipped += 1;
          if (!this.clientTTS) this.deps.callbacks.onDropped?.('backlog', item.text);
          if (!this.clientTTS) this.logger?.warn('TTS skipped to keep latency low', { queued: this.queue.length });
          continue;
        }

        try {
          const tts = await this.deps.providers.tts.synthesize({
            text: arabic,
            dialect,
            signal: this.abort.signal,
          });
          if (this.closed) break;
          if (tts.pcm.length > 0) {
            this.stats.audioOut += 1;
            this.deps.callbacks.onAudio(tts.pcm, tts.sampleRate);
          }
        } catch (err) {
          if (!this.closed) this.fail('tts', err);
        }
      }
    } finally {
      this.draining = false;
    }
  }

  private fail(stage: 'stt' | 'mt' | 'tts', error: unknown): void {
    this.stats.errors += 1;
    const err = toError(error);
    this.logger?.warn(`Pipeline ${stage} error`, { message: err.message });
    this.deps.callbacks.onError(err, stage);
  }
}
