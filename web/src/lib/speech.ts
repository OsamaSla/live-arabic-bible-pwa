import type { SourceLang, TargetDialect, TargetLang } from '@assembly/shared';

/** ---------- Language mapping helpers ---------- */

const RECOGNITION_LANG: Record<Exclude<SourceLang, 'auto'>, string> = {
  ar: 'ar-SA',
  en: 'en-US',
  de: 'de-DE',
  he: 'he-IL',
  fr: 'fr-FR',
};

/**
 * Mobile browsers can expose Web Speech yet stay silent or monopolise the
 * microphone so that getUserMedia frames stop. When relay transcription is
 * available, use it directly on mobile instead of racing Web Speech.
 */
export function shouldUseServerSttFirst(
  userAgent: string = typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
    ? navigator.userAgent
    : '',
): boolean {
  return /\bAndroid\b|\biPhone\b|\biPad\b|\biPod\b/i.test(userAgent);
}

/** Browser Web Speech locale for Arabic speech, following the host's dialect picker. */
const ARABIC_RECOGNITION_LANG: Record<TargetDialect, string> = {
  msa: 'ar-SA',
  gulf: 'ar-SA',
  egyptian: 'ar-EG',
  levantine: 'ar-LB',
  maghrebi: 'ar-MA',
};

const SUPPORTED_PREFIXES: Record<string, Exclude<SourceLang, 'auto'>> = {
  ar: 'ar',
  en: 'en',
  de: 'de',
  he: 'he',
  fr: 'fr',
};

export function recognitionLangForSource(
  sourceLang: SourceLang,
  dialect: TargetDialect = 'msa',
): string {
  if (sourceLang === 'ar') return ARABIC_RECOGNITION_LANG[dialect] ?? 'ar-SA';
  if (sourceLang !== 'auto') return RECOGNITION_LANG[sourceLang];
  const nav =
    typeof navigator !== 'undefined' && typeof navigator.language === 'string'
      ? navigator.language.replace('_', '-')
      : '';
  const [head, ...rest] = nav.split('-');
  const code = head ? SUPPORTED_PREFIXES[head.toLowerCase()] : undefined;
  if (!code) return RECOGNITION_LANG.en;
  // Edge returns a "network" error for region-less tags such as "he" or "en",
  // so always send a region-qualified tag (e.g. "he-IL") to SpeechRecognition.
  return rest.length > 0 && rest[0] ? nav : RECOGNITION_LANG[code];
}

/** Maps a BCP-47 recognition language (en-US, ar-EG…) to a supported source code. */
export function languageCodeForRecognition(lang: string): string | undefined {
  const prefix = lang.split('-')[0]?.toLowerCase();
  return prefix === 'ar' || prefix === 'en' || prefix === 'de' || prefix === 'he' || prefix === 'fr'
    ? prefix
    : undefined;
}

const TTS_LANG: Record<TargetDialect, string> = {
  msa: 'ar-SA',
  gulf: 'ar-SA',
  egyptian: 'ar-EG',
  levantine: 'ar-LB',
  maghrebi: 'ar-MA',
};

export function ttsLangForDialect(dialect: TargetDialect): string {
  return TTS_LANG[dialect] ?? 'ar-SA';
}

const TARGET_TTS_LANG: Record<Exclude<TargetLang, 'ar'>, string> = {
  en: 'en-US',
  de: 'de-DE',
  he: 'he-IL',
};

/** SpeechSynthesis BCP-47 tag for a listener's chosen target language. */
export function ttsLangForTarget(targetLang: TargetLang, dialect: TargetDialect): string {
  if (targetLang === 'ar') return ttsLangForDialect(dialect);
  return TARGET_TTS_LANG[targetLang] ?? 'en-US';
}

/** Picks the closest available voice for an exact BCP-47 tag (e.g. "de-DE"), then any same-language voice. */
export function pickVoiceForLang(
  voices: readonly SpeechSynthesisVoice[],
  lang: string,
): SpeechSynthesisVoice | null {
  const target = lang.toLowerCase().replace('_', '-');
  const normalized = (voice: SpeechSynthesisVoice): string => voice.lang.toLowerCase().replace('_', '-');
  return (
    voices.find((voice) => normalized(voice) === target) ??
    voices.find((voice) => normalized(voice).startsWith(`${target.split('-')[0]}-`)) ??
    voices.find((voice) => normalized(voice) === target.split('-')[0]) ??
    null
  );
}

/** Picks the closest available Arabic voice for the requested dialect. */
export function pickArabicVoice(
  voices: readonly SpeechSynthesisVoice[],
  dialect: TargetDialect,
): SpeechSynthesisVoice | null {
  const target = ttsLangForDialect(dialect).toLowerCase();
  const normalized = (voice: SpeechSynthesisVoice): string => voice.lang.toLowerCase().replace('_', '-');
  return (
    voices.find((voice) => normalized(voice) === target) ??
    voices.find((voice) => normalized(voice).startsWith(`${target.split('-')[0]}-`)) ??
    voices.find((voice) => normalized(voice).startsWith('ar')) ??
    null
  );
}

/** ---------- Browser SpeechRecognition (host STT) ---------- */

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionResultListLike {
  readonly length: number;
  [index: number]: SpeechRecognitionResultLike;
}

export interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechDiagnosticEvent {
  /** Recognition lifecycle/state transition, or a coded error. */
  type:
    | 'spawn'
    | 'start'
    | 'audiostart'
    | 'audioend'
    | 'soundstart'
    | 'soundend'
    | 'speechstart'
    | 'speechend'
    | 'result'
    | 'nomatch'
    | 'error'
    | 'end'
    | 'restart'
    | 'start-failed'
    | 'stop';
  /** Exact SpeechRecognition error code (e.g. audio-capture, network, no-speech). */
  code?: string;
  /** Safe context: language tag, delay, result kind. Never transcript text. */
  detail?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onaudiostart?: (() => void) | null;
  onaudioend?: (() => void) | null;
  onsoundstart?: (() => void) | null;
  onsoundend?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
  onnomatch?: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export type BrowserSttErrorCode =
  | 'not-allowed'
  | 'service-not-allowed'
  | 'audio-capture'
  | 'language-not-supported'
  | 'network'
  | 'start-failed';

export interface BrowserSttHandlers {
  /** Called with each final utterance; language is exposed via `stt.lang`. */
  onFinal: (text: string) => void;
  /** Called with the current interim preview text (host-only preview; never broadcast). */
  onInterim?: (text: string) => void;
  /** Called when interim (not yet final) results arrive, proving recognition is alive. */
  onActivity?: () => void;
  onError?: (message: string, code?: BrowserSttErrorCode) => void;
  /** Diagnostics stream: state transitions and exact error codes, never text. */
  onDiagnostic?: (event: SpeechDiagnosticEvent) => void;
}

function normalizeSpeechText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:،؛؟"'«»()…\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STT_RESTART_DELAY_MS = 300;
const MAX_START_FAILURES = 4;

/**
 * Host-side speech recognition using the browser Web Speech API.
 * Keeps listening across Chrome's automatic session timeouts by restarting on end.
 */
export class BrowserStt {
  private recognition: SpeechRecognitionLike | null = null;
  private running = false;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private startFailures = 0;
  private lastFinalText = '';
  private lastFinalAt = 0;
  private readonly ctor: SpeechRecognitionCtor | null;
  private currentLang: string;

  constructor(language: string, private readonly handlers: BrowserSttHandlers) {
    this.currentLang = language;
    this.ctor = getSpeechRecognitionCtor();
  }

  static isSupported(): boolean {
    return getSpeechRecognitionCtor() !== null;
  }

  get active(): boolean {
    return this.running;
  }

  get lang(): string {
    return this.currentLang;
  }

  private emit(event: SpeechDiagnosticEvent): void {
    try {
      this.handlers.onDiagnostic?.(event);
    } catch {
      // Diagnostics must never break recognition.
    }
  }

  start(): void {
    if (this.running) return;
    if (!this.ctor) {
      this.emit({ type: 'start-failed', code: 'unsupported' });
      this.handlers.onError?.('متصفحك لا يدعم التعرّف على الكلام. استخدم Chrome أو Edge أو Safari.');
      return;
    }
    this.running = true;
    this.startFailures = 0;
    this.lastFinalText = '';
    this.lastFinalAt = 0;
    this.spawn();
  }

  stop(): void {
    const wasRunning = this.running;
    this.running = false;
    this.startFailures = 0;
    this.clearTimer();
    const rec = this.recognition;
    this.recognition = null;
    this.detach(rec);
    if (wasRunning) this.emit({ type: 'stop' });
  }

  setLanguage(language: string): void {
    if (language === this.currentLang) return;
    this.currentLang = language;
    this.lastFinalText = '';
    this.lastFinalAt = 0;
    if (!this.running) return;
    this.detachCurrent();
    this.spawn();
  }

  private clearTimer(): void {
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private detach(rec: SpeechRecognitionLike | null): void {
    if (!rec) return;
    rec.onstart = null;
    rec.onaudiostart = null;
    rec.onaudioend = null;
    rec.onsoundstart = null;
    rec.onsoundend = null;
    rec.onspeechstart = null;
    rec.onspeechend = null;
    rec.onnomatch = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try {
      rec.abort();
    } catch {
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }
  }

  private detachCurrent(): void {
    this.clearTimer();
    const rec = this.recognition;
    this.recognition = null;
    this.detach(rec);
  }

  private scheduleRestart(delay: number): void {
    this.clearTimer();
    this.emit({ type: 'restart', detail: `${delay}ms` });
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.running) this.spawn();
    }, delay);
  }

  private spawn(): void {
    if (!this.running || !this.ctor) return;
    const rec = new this.ctor();
    rec.lang = this.currentLang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    this.emit({ type: 'spawn', detail: this.currentLang });

    rec.onstart = () => {
      this.startFailures = 0;
      this.emit({ type: 'start' });
    };
    rec.onaudiostart = () => this.emit({ type: 'audiostart' });
    rec.onaudioend = () => this.emit({ type: 'audioend' });
    rec.onsoundstart = () => this.emit({ type: 'soundstart' });
    rec.onsoundend = () => this.emit({ type: 'soundend' });
    rec.onspeechstart = () => this.emit({ type: 'speechstart' });
    rec.onspeechend = () => this.emit({ type: 'speechend' });
    rec.onnomatch = () => this.emit({ type: 'nomatch' });

    rec.onresult = (event) => {
      let sawResult = false;
      let sawFinal = false;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (!result) continue;
        sawResult = true;
        const text = (result[0]?.transcript ?? '').trim();
        if (!result.isFinal) {
          if (text) interim = interim ? `${interim} ${text}` : text;
          continue;
        }
        sawFinal = true;
        if (!text) continue;
        // Some mobile browsers re-emit the previous final result after an
        // automatic restart; suppress the identical immediate repeat.
        const normalized = normalizeSpeechText(text);
        const now = Date.now();
        if (
          normalized &&
          normalized === this.lastFinalText &&
          now - this.lastFinalAt < 2500 &&
          (normalized.length >= 6 || normalized.includes(' '))
        ) {
          continue;
        }
        this.lastFinalText = normalized;
        this.lastFinalAt = now;
        this.handlers.onFinal(text);
      }
      if (interim) this.handlers.onInterim?.(interim);
      if (sawResult) {
        this.emit({ type: 'result', detail: sawFinal ? 'final' : 'interim' });
      }
      if (sawResult && !sawFinal) this.handlers.onActivity?.();
    };

    rec.onerror = (event) => {
      if (!this.running) return;
      const code = event.error;
      // Surface every exact browser error code, even benign ones like no-speech.
      this.emit({ type: 'error', code });
      if (code === 'no-speech' || code === 'aborted') return;
      if (code === 'not-allowed') {
        this.running = false;
        this.handlers.onError?.(
          'مُنع الوصول إلى خدمة التعرّف على الكلام. اسمح بالميكروفون للتعرّف الصوتي ثم أعد المحاولة.',
          'not-allowed',
        );
        return;
      }
      if (code === 'service-not-allowed') {
        this.running = false;
        this.handlers.onError?.(
          'خدمة التعرّف على الكلام غير متاحة في هذا المتصفح. استخدم Chrome على أندرويد أو Safari على آيفون.',
          'service-not-allowed',
        );
        return;
      }
      if (code === 'audio-capture') {
        this.running = false;
        this.handlers.onError?.(
          'تعذّر الوصول إلى الميكروفون للتعرّف على الكلام. أغلق التطبيقات التي تستخدمه ثم أعد المحاولة.',
          'audio-capture',
        );
        return;
      }
      if (code === 'language-not-supported') {
        this.running = false;
        this.handlers.onError?.(
          'لغة التعرّف على الكلام غير مدعومة في هذا المتصفح. اختر لغة أخرى أو استخدم Chrome على أندرويد.',
          'language-not-supported',
        );
        return;
      }
      if (code === 'network') {
        this.handlers.onError?.(
          'تعذّر الاتصال بخدمة التعرّف على الكلام. تحقّق من الإنترنت وسيُعاد الاستماع تلقائيًا.',
          'network',
        );
      }
    };

    rec.onend = () => {
      if (this.recognition === rec) this.recognition = null;
      this.emit({ type: 'end' });
      if (!this.running) return;
      this.scheduleRestart(STT_RESTART_DELAY_MS);
    };

    this.recognition = rec;
    try {
      rec.start();
    } catch (err) {
      this.recognition = null;
      const name = (err as { name?: string } | null | undefined)?.name ?? '';
      this.emit({ type: 'start-failed', code: name || 'exception' });
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
        this.running = false;
        this.handlers.onError?.(
          'مُنع الوصول إلى خدمة التعرّف على الكلام. اسمح بالميكروفون للتعرّف الصوتي ثم أعد المحاولة.',
          'not-allowed',
        );
        return;
      }
      this.startFailures += 1;
      if (this.startFailures >= MAX_START_FAILURES) {
        this.running = false;
        this.handlers.onError?.(
          'تعذّر بدء التعرّف على الكلام في هذا المتصفح. استخدم Chrome على أندرويد أو Safari على آيفون، وتأكّد من السماح بالميكروفون.',
          'start-failed',
        );
        return;
      }
      if (this.running) this.scheduleRestart(500);
    }
  }
}

/** ---------- Browser speechSynthesis (listener TTS) ---------- */

const TTS_MAX_PENDING = 3;

/**
 * Listener-side speech synthesis in the listener's chosen target language with
 * a bounded queue so playback stays near live captions instead of building a
 * long backlog.
 */
export class BrowserTts {
  private readonly synth: SpeechSynthesis | null;
  private queue: Array<{ text: string; targetLang: TargetLang; dialect: TargetDialect }> = [];
  private speaking = false;
  private generation = 0;
  private watchdog: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
  }

  static isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  static hasArabicVoice(): boolean {
    if (!BrowserTts.isSupported()) return false;
    return window.speechSynthesis
      .getVoices()
      .some((voice) => voice.lang.toLowerCase().replace('_', '-').startsWith('ar'));
  }

  speak(text: string, opts: { targetLang: TargetLang; dialect: TargetDialect }): void {
    if (!this.synth) return;
    const clean = text.trim();
    if (!clean) return;
    if (this.queue.length >= TTS_MAX_PENDING) this.queue.shift();
    this.queue.push({ text: clean, targetLang: opts.targetLang, dialect: opts.dialect });
    if (!this.speaking) this.next(this.generation);
  }

  cancel(): void {
    this.generation += 1;
    this.queue = [];
    this.speaking = false;
    if (this.watchdog !== null) {
      clearTimeout(this.watchdog);
      this.watchdog = null;
    }
    try {
      this.synth?.cancel();
    } catch {
      // ignore
    }
  }

  private next(gen: number): void {
    if (gen !== this.generation) return;
    const item = this.queue.shift();
    if (!item || !this.synth) {
      this.speaking = false;
      return;
    }
    this.speaking = true;
    const utterance = new SpeechSynthesisUtterance(item.text);
    const lang = ttsLangForTarget(item.targetLang, item.dialect);
    utterance.lang = lang;
    const voices = this.synth.getVoices();
    const voice =
      item.targetLang === 'ar'
        ? pickArabicVoice(voices, item.dialect)
        : pickVoiceForLang(voices, lang);
    if (voice) utterance.voice = voice;
    utterance.rate = 1;

    let done = false;
    const finish = (): void => {
      if (done || gen !== this.generation) return;
      done = true;
      if (this.watchdog !== null) {
        clearTimeout(this.watchdog);
        this.watchdog = null;
      }
      this.speaking = false;
      this.next(gen);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    // Safety net for browsers that occasionally drop onend.
    this.watchdog = setTimeout(finish, Math.min(30000, 1500 + item.text.length * 90));
    try {
      this.synth.speak(utterance);
    } catch {
      finish();
    }
  }
}
