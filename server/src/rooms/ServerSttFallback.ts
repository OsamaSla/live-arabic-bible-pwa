import { AUDIO_IN_SAMPLE_RATE } from '@assembly/shared';
import { rmsDb } from '../audio/pcm';
import type { Logger } from '../logger';
import { toError } from '../providers/http';
import type { SttProvider, SttStream } from '../providers/types';

export interface ServerSttFallbackOptions {
  provider: SttProvider;
  /** Initial source language from session settings ('auto' or a language code). */
  language: string;
  /** Milliseconds of speech without a browser transcript before taking over. */
  timeoutMs: number;
  logger?: Logger;
  onFinal: (text: string, language?: string) => void;
  onError?: (error: Error) => void;
  onActivate?: (reason: 'timeout' | 'error') => void;
}

/** dBFS above which incoming host audio arms the fallback timer. */
const SPEECH_THRESHOLD_DB = -42;
/** Keep a rolling window of pre-activation audio so the first words are not lost. */
const MAX_BUFFER_SECONDS = 10;

function copyPcm(pcm: Int16Array): Int16Array {
  const out = new Int16Array(pcm.length);
  out.set(pcm);
  return out;
}

/**
 * Relay-side fallback for browser STT mode.
 *
 * Web Speech stays the fast, first-choice path: browser transcripts are pushed
 * directly. While browser transcripts arrive, this coordinator just keeps a
 * short rolling buffer of host audio. If speech is present and no browser
 * transcript arrives within `timeoutMs` (or the host reports a recognition
 * error), it opens the configured server STT provider and feeds it the buffered
 * audio plus all live frames from then on. Once active it stays active for the
 * room so late browser results can never duplicate captions.
 */
export class ServerSttFallback {
  private readonly provider: SttProvider;
  private readonly timeoutMs: number;
  private readonly logger?: Logger;
  private readonly onFinal: (text: string, language?: string) => void;
  private readonly onError?: (error: Error) => void;
  private readonly onActivate?: (reason: 'timeout' | 'error') => void;
  private readonly maxBufferedSamples: number;

  private language: string;
  private active = false;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private buffer: Int16Array[] = [];
  private bufferedSamples = 0;
  private stream: SttStream | null = null;
  private initialFeed: Int16Array[] = [];
  private pendingAudio: Int16Array[] = [];
  private generation = 0;

  constructor(opts: ServerSttFallbackOptions) {
    this.provider = opts.provider;
    this.language = opts.language;
    this.timeoutMs = opts.timeoutMs;
    this.logger = opts.logger;
    this.onFinal = opts.onFinal;
    this.onError = opts.onError;
    this.onActivate = opts.onActivate;
    this.maxBufferedSamples = AUDIO_IN_SAMPLE_RATE * MAX_BUFFER_SECONDS;
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Host microphone audio (PCM16 @ 16 kHz) from the current host socket. */
  pushAudio(pcm: Int16Array): void {
    if (this.closed || pcm.length === 0) return;
    if (this.active) {
      const copy = copyPcm(pcm);
      if (this.stream) this.stream.pushAudio(copy);
      else this.pendingAudio.push(copy);
      return;
    }

    this.buffer.push(copyPcm(pcm));
    this.bufferedSamples += pcm.length;
    while (this.bufferedSamples > this.maxBufferedSamples && this.buffer.length > 0) {
      const dropped = this.buffer.shift()!;
      this.bufferedSamples -= dropped.length;
    }

    if (this.timer === null && rmsDb(pcm) >= SPEECH_THRESHOLD_DB) {
      this.timer = setTimeout(() => {
        this.timer = null;
        if (!this.closed && !this.active) this.activate('timeout');
      }, this.timeoutMs);
      this.timer.unref?.();
    }
  }

  /** The browser produced a transcript, so Web Speech is healthy: reset the timer/buffer. */
  recordBrowserTranscript(): void {
    if (this.active || this.closed) return;
    this.clearTimer();
    this.buffer = [];
    this.bufferedSamples = 0;
  }

  /**
   * The browser produced an interim result: recognition is alive, so reset the
   * timeout but keep the audio buffer for the in-progress utterance.
   */
  recordBrowserActivity(): void {
    if (this.active || this.closed) return;
    this.clearTimer();
  }

  /** The browser reported a recognition error; switch to server transcription now. */
  activateFromError(): void {
    if (this.closed || this.active) return;
    this.activate('error');
  }

  /** Updates the source language; restarts an active stream so prompts match. */
  setLanguage(language: string): void {
    if (language === this.language) return;
    this.language = language;
    if (!this.active || this.closed) return;
    const previous = this.stream;
    this.stream = null;
    this.generation += 1;
    if (previous) void previous.end().catch(() => undefined);
    this.initialFeed = [];
    this.openActiveStream();
  }

  async stop(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.active = false;
    this.clearTimer();
    this.generation += 1;
    this.buffer = [];
    this.bufferedSamples = 0;
    this.initialFeed = [];
    this.pendingAudio = [];
    const stream = this.stream;
    this.stream = null;
    if (stream) await stream.end().catch(() => undefined);
  }

  private activate(reason: 'timeout' | 'error'): void {
    if (this.active || this.closed) return;
    this.clearTimer();
    this.active = true;
    this.initialFeed = this.buffer;
    this.buffer = [];
    this.bufferedSamples = 0;
    this.logger?.info('Server STT fallback activated', {
      reason,
      provider: this.provider.name,
      bufferedMs: Math.round(
        (this.initialFeed.reduce((sum, chunk) => sum + chunk.length, 0) / AUDIO_IN_SAMPLE_RATE) * 1000,
      ),
    });
    this.onActivate?.(reason);
    this.openActiveStream();
  }

  private openActiveStream(): void {
    if (this.closed || !this.active) return;
    const gen = ++this.generation;
    let opening: Promise<SttStream>;
    try {
      opening = this.provider.openStream({
        language: this.language,
        sampleRate: AUDIO_IN_SAMPLE_RATE,
        onFinal: (segment) => {
          if (this.closed || gen !== this.generation) return;
          this.onFinal(segment.text, segment.language);
        },
        onError: (error) => {
          if (this.closed || gen !== this.generation) return;
          this.onError?.(error);
        },
      });
    } catch (err) {
      this.failActivation(toError(err));
      return;
    }

    opening
      .then((stream) => {
        if (this.closed || gen !== this.generation) {
          void stream.end().catch(() => undefined);
          return;
        }
        this.stream = stream;
        const feed = this.initialFeed;
        this.initialFeed = [];
        const pending = this.pendingAudio;
        this.pendingAudio = [];
        for (const chunk of feed) stream.pushAudio(chunk);
        for (const chunk of pending) stream.pushAudio(chunk);
      })
      .catch((err: unknown) => {
        if (this.closed || gen !== this.generation) return;
        this.failActivation(toError(err));
      });
  }

  private failActivation(error: Error): void {
    this.onError?.(error);
    // Allow a later speech burst to retry the fallback stream with fresh audio.
    this.active = false;
    this.stream = null;
    this.initialFeed = [];
    this.pendingAudio = [];
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
