import { concatInt16, rmsDb } from './pcm';

export interface EndpointerOptions {
  sampleRate?: number;
  frameMs?: number;
  /** dBFS above which a frame counts as speech. */
  speechThresholdDb?: number;
  /** Trailing silence needed to close an utterance. */
  endSilenceMs?: number;
  /** Utterances with less speech than this are discarded. */
  minSpeechMs?: number;
  /** Hard cap on utterance length so captions stay near-real-time. */
  maxSegmentMs?: number;
  /** Audio kept from before speech was detected. */
  preRollMs?: number;
}

/**
 * Energy-based utterance endpointer for chunked STT providers (e.g. OpenAI Whisper).
 * Streaming providers (Deepgram) do their own endpointing.
 */
export class UtteranceEndpointer {
  private readonly sampleRate: number;
  private readonly frameSamples: number;
  private readonly frameMs: number;
  private readonly opts: Required<EndpointerOptions>;

  private residual: Int16Array = new Int16Array(0);
  private preRoll: Int16Array[] = [];
  private frames: Int16Array[] = [];
  private inSpeech = false;
  private speechMs = 0;
  private silenceMs = 0;
  private durationMs = 0;
  private lastEmitAt = 0;

  constructor(options: EndpointerOptions = {}) {
    this.opts = {
      sampleRate: options.sampleRate ?? 16000,
      frameMs: options.frameMs ?? 20,
      speechThresholdDb: options.speechThresholdDb ?? -42,
      endSilenceMs: options.endSilenceMs ?? 750,
      minSpeechMs: options.minSpeechMs ?? 300,
      maxSegmentMs: options.maxSegmentMs ?? 8000,
      preRollMs: options.preRollMs ?? 200,
    };
    this.sampleRate = this.opts.sampleRate;
    this.frameMs = this.opts.frameMs;
    this.frameSamples = Math.round((this.sampleRate * this.frameMs) / 1000);
  }

  /** Feeds arbitrary-sized PCM chunks; returns zero or more completed utterances. */
  feed(pcm: Int16Array): Int16Array[] {
    const out: Int16Array[] = [];
    if (pcm.length === 0) return out;

    let data: Int16Array;
    if (this.residual.length > 0) {
      data = concatInt16([this.residual, pcm]);
      this.residual = new Int16Array(0);
    } else {
      data = pcm;
    }

    let offset = 0;
    while (offset + this.frameSamples <= data.length) {
      const frame = data.slice(offset, offset + this.frameSamples);
      offset += this.frameSamples;
      const done = this.processFrame(frame);
      if (done) out.push(done);
    }
    if (offset < data.length) this.residual = data.slice(offset);
    return out;
  }

  /** Flushes any in-progress speech at end of stream. */
  flush(): Int16Array | null {
    const tailFrames: Int16Array[] = [];
    if (this.residual.length > 0) {
      tailFrames.push(this.residual);
      this.residual = new Int16Array(0);
    }
    let result: Int16Array | null = null;
    if (this.inSpeech) {
      const tail = concatInt16([...this.frames, ...tailFrames]);
      if (this.speechMs >= Math.min(this.opts.minSpeechMs, 120) || this.speechMs > 0) {
        result = tail;
      }
    }
    this.resetUtterance();
    this.preRoll = [];
    return result;
  }

  private processFrame(frame: Int16Array): Int16Array | null {
    const db = rmsDb(frame);
    const isSpeech = db >= this.opts.speechThresholdDb;

    if (!this.inSpeech) {
      this.preRoll.push(frame);
      const maxPreRoll = Math.max(1, Math.ceil(this.opts.preRollMs / this.frameMs));
      if (this.preRoll.length > maxPreRoll) this.preRoll.shift();
      if (isSpeech) {
        this.inSpeech = true;
        this.frames = [...this.preRoll];
        this.preRoll = [];
        this.speechMs = this.frameMs;
        this.silenceMs = 0;
        this.durationMs = this.frames.length * this.frameMs;
      }
      return null;
    }

    this.frames.push(frame);
    this.durationMs += this.frameMs;
    if (isSpeech) {
      this.speechMs += this.frameMs;
      this.silenceMs = 0;
    } else {
      this.silenceMs += this.frameMs;
    }

    const tooLong = this.durationMs >= this.opts.maxSegmentMs;
    const silenceEnd = this.silenceMs >= this.opts.endSilenceMs;
    if ((tooLong || silenceEnd) && this.speechMs >= this.opts.minSpeechMs) {
      return this.cut();
    }
    if (tooLong && this.speechMs < this.opts.minSpeechMs) {
      this.resetUtterance();
    }
    return null;
  }

  private cut(): Int16Array {
    const utt = concatInt16(this.frames);
    this.lastEmitAt = Date.now();
    this.resetUtterance();
    this.preRoll = [];
    return utt;
  }

  private resetUtterance(): void {
    this.frames = [];
    this.inSpeech = false;
    this.speechMs = 0;
    this.silenceMs = 0;
    this.durationMs = 0;
  }

  /** Exposed for tests/diagnostics. */
  get lastEmittedAt(): number {
    return this.lastEmitAt;
  }
}
