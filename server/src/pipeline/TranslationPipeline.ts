import {
  AUDIO_IN_SAMPLE_RATE,
  SESSION_CONTEXT_LIMITS,
  type CaptionEvent,
  type GlossaryEntry,
  type SessionContext,
  type SessionSettings,
  type TargetDialect,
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
  /** Called when the background classifier detects/updates the session context. */
  onSessionContext?(context: SessionContext): void;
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
  /** Target language + Arabic dialect preferences of connected listeners. */
  listenerPrefs?: () => ReadonlyArray<{ lang: TargetLang; dialect: TargetDialect }>;
}

interface TranslationTask {
  /** Context bucket key: language, or "ar:<dialect>" for Arabic dialect variants. */
  ctxKey: string;
  targetLang: TargetLang;
  dialect: TargetDialect;
  variant: boolean;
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

  private readonly contexts = new Map<string, TranslationContextPair[]>();
  private nextCaptionId = 0;

  /** Per-session background-detected biblical context (not persisted). */
  private sessionContext: SessionContext | null = null;
  private readonly recentUtterances: string[] = [];
  private utteranceCount = 0;
  private nextContextAt: number = SESSION_CONTEXT_LIMITS.initialAfterUtterances;
  private classifyingContext = false;
  private contextToken = 0;
  private contextResetGeneration = 0;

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

  /** Current detected context (tests / callers). */
  getSessionContext(): SessionContext | null {
    return this.sessionContext
      ? { ...this.sessionContext, keyTerms: [...this.sessionContext.keyTerms] }
      : null;
  }

  /**
   * Host reset: clears the detected context, rolling translation context and
   * recent utterances so the next 3 utterances trigger fresh classification.
   * Any in-flight classification result is ignored.
   */
  resetSessionContext(): void {
    this.sessionContext = null;
    this.recentUtterances.length = 0;
    this.utteranceCount = 0;
    this.nextContextAt = SESSION_CONTEXT_LIMITS.initialAfterUtterances;
    this.contexts.clear();
    this.contextResetGeneration += 1;
    this.contextToken += 1;
    this.classifyingContext = false;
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
    this.contextToken += 1;
    this.classifyingContext = false;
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

  /**
   * Base Arabic (session default dialect) is always produced for the host and
   * Arabic listeners. Listener-selected non-Arabic languages and Arabic dialect
   * variants (e.g. Egyptian/Gulf) are added on demand.
   */
  private targetTasks(): TranslationTask[] {
    const baseDialect = this.settings.dialect;
    const tasks = new Map<string, TranslationTask>();
    const add = (task: TranslationTask): void => {
      if (!tasks.has(task.ctxKey)) tasks.set(task.ctxKey, task);
    };
    add({ ctxKey: `ar:${baseDialect}`, targetLang: 'ar', dialect: baseDialect, variant: false });
    for (const pref of this.deps.listenerPrefs?.() ?? []) {
      if (pref.lang === 'ar') {
        if (pref.dialect !== baseDialect) {
          add({
            ctxKey: `ar:${pref.dialect}`,
            targetLang: 'ar',
            dialect: pref.dialect,
            variant: true,
          });
        }
      } else {
        add({ ctxKey: pref.lang, targetLang: pref.lang, dialect: baseDialect, variant: false });
      }
    }
    return [...tasks.values()];
  }

  /**
   * Translates one segment into every requested target language / Arabic dialect
   * in parallel. Failures are reported per target; returns null only when every
   * target failed.
   */
  private async translateSegment(
    text: string,
    language: string | undefined,
  ): Promise<{
    translations: Partial<Record<TargetLang, string>>;
    arabicVariants?: Partial<Record<TargetDialect, string>>;
  } | null> {
    const tasks = this.targetTasks();
    const speakerDialect: TargetDialect = this.settings.speakerDialect ?? 'msa';
    const contextGeneration = this.contextResetGeneration;
    const results = await Promise.all(
      tasks.map(async (task): Promise<TranslationTask & { text: string }> => {
        try {
          // Known source language == target: echo without spending an MT call,
          // except for Arabic when the speaker's dialect differs from the
          // requested Arabic dialect (then MT restyles it into that dialect).
          if (language && language === task.targetLang) {
            if (task.targetLang !== 'ar' || task.dialect === speakerDialect) {
              return { ...task, text };
            }
          }
          const recent = (this.contexts.get(task.ctxKey) ?? []).slice(
            -SESSION_CONTEXT_LIMITS.rollingTranslatedSentences,
          );
          const result = await this.deps.providers.mt.translate({
            text,
            ...(language ? { language } : {}),
            targetLang: task.targetLang,
            dialect: task.dialect,
            ...(this.glossary.length > 0
              ? { glossary: this.glossary.map((entry) => ({ ...entry })) }
              : {}),
            context: recent,
            ...(this.sessionContext
              ? {
                  sessionContext: {
                    ...this.sessionContext,
                    keyTerms: [...this.sessionContext.keyTerms],
                  },
                }
              : {}),
            ...(recent.length > 0
              ? { recentTranslations: recent.map((pair) => pair.translation) }
              : {}),
            signal: this.abort.signal,
          });
          const translated = result.text.trim();
          if (!translated) throw new Error('Translator returned empty text');
          return { ...task, text: translated };
        } catch (err) {
          if (!this.closed) this.fail('mt', err);
          return { ...task, text: '' };
        }
      }),
    );
    if (this.closed) return null;

    const translations: Partial<Record<TargetLang, string>> = {};
    const arabicVariants: Partial<Record<TargetDialect, string>> = {};
    let any = false;
    for (const result of results) {
      if (!result.text) continue;
      any = true;
      if (result.variant) arabicVariants[result.dialect] = result.text;
      else translations[result.targetLang] = result.text;
      // Do not repopulate rolling context if the host reset it mid-request.
      if (contextGeneration === this.contextResetGeneration) {
        const list = this.contexts.get(result.ctxKey) ?? [];
        list.push({ source: text, translation: result.text });
        if (list.length > 8) list.shift();
        this.contexts.set(result.ctxKey, list);
      }
    }
    if (!any) return null;
    return {
      translations,
      ...(Object.keys(arabicVariants).length > 0 ? { arabicVariants } : {}),
    };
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

        const translated = await this.translateSegment(item.text, language);
        if (this.closed) break;
        this.noteFinalizedUtterance(item.text);
        if (!translated) continue;

        const arabic = translated.translations.ar ?? '';
        const clientTts = this.clientTTS;
        const skipAudio = clientTts || !arabic || this.queue.length > this.deps.maxBacklog;
        const caption: CaptionEvent = {
          type: 'caption',
          id: ++this.nextCaptionId,
          source: item.text,
          arabic,
          translations: translated.translations,
          ...(translated.arabicVariants ? { arabicVariants: translated.arabicVariants } : {}),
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

  /** Records a finalized utterance and schedules background topic detection. */
  private noteFinalizedUtterance(text: string): void {
    const clean = text.trim();
    if (!clean || this.closed) return;
    const classifier = this.deps.providers.mt.classifySessionContext;
    if (!classifier) return;
    this.recentUtterances.push(clean);
    if (this.recentUtterances.length > SESSION_CONTEXT_LIMITS.recentUtterances) {
      this.recentUtterances.shift();
    }
    this.utteranceCount += 1;
    if (this.utteranceCount >= this.nextContextAt && !this.classifyingContext) {
      this.nextContextAt = this.utteranceCount + SESSION_CONTEXT_LIMITS.refreshEveryUtterances;
      void this.classifyContext();
    }
  }

  private async classifyContext(): Promise<void> {
    const mt = this.deps.providers.mt;
    const classifier = mt.classifySessionContext;
    if (!classifier || this.closed) return;
    const token = ++this.contextToken;
    this.classifyingContext = true;
    const language = this.settings.sourceLang !== 'auto' ? this.settings.sourceLang : undefined;
    try {
      const context = await classifier.call(mt, {
        utterances: [...this.recentUtterances],
        ...(language ? { language } : {}),
        glossary: this.glossary.map((entry) => ({ ...entry })),
        previous: this.sessionContext
          ? { ...this.sessionContext, keyTerms: [...this.sessionContext.keyTerms] }
          : null,
        signal: this.abort.signal,
      });
      if (this.closed || token !== this.contextToken || !context) return;
      this.sessionContext = context;
      this.deps.callbacks.onSessionContext?.(context);
      this.logger?.info('Session context updated', {
        hasTopic: context.topic.length > 0,
        hasPassage: context.passage.length > 0,
        keyTerms: context.keyTerms.length,
      });
    } catch (err) {
      if (!this.closed && token === this.contextToken) {
        this.logger?.debug('Session context classification failed', {
          message: toError(err).message.slice(0, 200),
        });
      }
    } finally {
      if (token === this.contextToken) this.classifyingContext = false;
    }
  }

  private fail(stage: 'stt' | 'mt' | 'tts', error: unknown): void {
    this.stats.errors += 1;
    const err = toError(error);
    this.logger?.warn(`Pipeline ${stage} error`, { message: err.message });
    this.deps.callbacks.onError(err, stage);
  }
}
