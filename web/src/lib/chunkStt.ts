import { AUDIO_IN_SAMPLE_RATE } from '@assembly/shared';

/** dBFS above which a frame is treated as speech for segmentation / watchdog. */
const SPEECH_THRESHOLD_DB = -40;
/** Skip near-silent audio so the relay STT endpoint is only called for speech. */
const MIN_AUDIBLE_RMS_DB = SPEECH_THRESHOLD_DB;

export interface ChunkSttDiagnostic {
  type:
    | 'chunk-recording'
    | 'chunk-segment'
    | 'chunk-silent'
    | 'chunk-paused'
    | 'chunk-resumed'
    | 'chunk-stopped'
    | 'chunk-error';
  detail?: string;
}

export interface ChunkSttFallbackOptions {
  /** Receives 16 kHz mono PCM16 for each complete speech segment; must resolve when uploaded. */
  onChunk: (pcm: Int16Array) => Promise<void> | void;
  onDiagnostic?: (event: ChunkSttDiagnostic) => void;
  onError?: (error: Error) => void;
  /** True while speech is being captured for the pending utterance. */
  onSpeechChange?: (speaking: boolean) => void;
  /** Number of segments queued or currently uploading (drives Translating state). */
  onPendingChange?: (pending: number) => void;
  /** Segmenter tuning (tests / callers may override). */
  segmenter?: PcmSpeechSegmenterOptions;
}

/** PCM16 LE samples -> base64 (no audio is persisted or logged). */
export function pcm16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < pcm.length; i += 1) {
    view.setInt16(i * 2, pcm[i] ?? 0, true);
  }
  let binary = '';
  const step = 0x4000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function pcmRmsDb(pcm: Int16Array): number {
  if (pcm.length === 0) return -Infinity;
  let sum = 0;
  for (let i = 0; i < pcm.length; i += 1) {
    const sample = (pcm[i] ?? 0) / 32768;
    sum += sample * sample;
  }
  const rms = Math.sqrt(sum / pcm.length);
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

/** True when a PCM16 chunk has enough energy to be worth transcribing. */
export function isAudiblePcm(pcm: Int16Array): boolean {
  return pcmRmsDb(pcm) >= MIN_AUDIBLE_RMS_DB;
}

export function concatPcm(chunks: readonly Int16Array[]): Int16Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Int16Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export interface PcmSpeechSegmenterOptions {
  sampleRate?: number;
  frameMs?: number;
  speechThresholdDb?: number;
  /** Silence needed after speech to finalize a segment. */
  endSilenceMs?: number;
  /** Segments with less actual speech are discarded as noise. */
  minSpeechMs?: number;
  /** Hard cap on segment length (15 s) so a long thought still gets captioned. */
  maxSegmentMs?: number;
  /** Audio kept from before speech was detected. */
  preRollMs?: number;
  /** Short silence tail kept after the last speech frame. */
  trailingSilenceMs?: number;
  /** When hitting the max length, cut at a quiet frame within this window. */
  smartCutSearchMs?: number;
  /** Notifies when speech capture starts/stops (for Listening indicators). */
  onSpeechChange?: (speaking: boolean) => void;
}

/**
 * End-of-thought silence + hard cap for complete utterance segments.
 * ~1.4 s keeps natural mid-sentence pauses together so STT gets enough audio
 * context (short 2-4 s slices misheard words and multiplied API calls/quotas).
 */
export const UTTERANCE_SEGMENT_MS = 15_000;
export const UTTERANCE_END_SILENCE_MS = 1400;

/**
 * Speech-aware PCM segmenter for the chunked STT fallback.
 *
 * Unlike fixed 3 s MediaRecorder slices, this cuts on natural pauses (or at a
 * low-energy point near the max length), so words are not split mid-utterance
 * and silence/noise is never uploaded. Pausing finalizes any pending speech.
 */
export class PcmSpeechSegmenter {
  private readonly sampleRate: number;
  private readonly frameMs: number;
  private readonly frameSamples: number;
  private readonly opts: Required<Omit<PcmSpeechSegmenterOptions, 'onSpeechChange'>>;
  private readonly onSpeechChange?: (speaking: boolean) => void;

  private residual: Int16Array = new Int16Array(0);
  private preRoll: Int16Array[] = [];
  private preRollDbs: number[] = [];
  private frames: Int16Array[] = [];
  private frameDbs: number[] = [];
  private speechFlags: boolean[] = [];
  private inSpeech = false;
  private speakingNotified = false;
  private trailingSilenceFrames = 0;

  constructor(options: PcmSpeechSegmenterOptions = {}) {
    this.opts = {
      sampleRate: options.sampleRate ?? AUDIO_IN_SAMPLE_RATE,
      frameMs: options.frameMs ?? 20,
      speechThresholdDb: options.speechThresholdDb ?? SPEECH_THRESHOLD_DB,
      endSilenceMs: options.endSilenceMs ?? UTTERANCE_END_SILENCE_MS,
      minSpeechMs: options.minSpeechMs ?? 220,
      maxSegmentMs: options.maxSegmentMs ?? UTTERANCE_SEGMENT_MS,
      preRollMs: options.preRollMs ?? 200,
      trailingSilenceMs: options.trailingSilenceMs ?? 150,
      smartCutSearchMs: options.smartCutSearchMs ?? 900,
    };
    this.onSpeechChange = options.onSpeechChange;
    this.sampleRate = this.opts.sampleRate;
    this.frameMs = this.opts.frameMs;
    this.frameSamples = Math.round((this.sampleRate * this.frameMs) / 1000);
  }

  reset(): void {
    this.residual = new Int16Array(0);
    this.preRoll = [];
    this.preRollDbs = [];
    this.frames = [];
    this.frameDbs = [];
    this.speechFlags = [];
    this.inSpeech = false;
    this.trailingSilenceFrames = 0;
    this.notifySpeech(false);
  }

  private notifySpeech(speaking: boolean): void {
    if (this.speakingNotified === speaking) return;
    this.speakingNotified = speaking;
    try {
      this.onSpeechChange?.(speaking);
    } catch {
      // UI/diagnostics callbacks must never break segmentation.
    }
  }

  /** Feeds arbitrary-sized PCM16 frames; returns zero or more completed speech segments. */
  feed(pcm: Int16Array): Int16Array[] {
    const out: Int16Array[] = [];
    if (pcm.length === 0) return out;
    const data =
      this.residual.length > 0 ? concatPcm([this.residual, pcm]) : pcm;
    this.residual = new Int16Array(0);
    let offset = 0;
    while (offset + this.frameSamples <= data.length) {
      const frame = data.slice(offset, offset + this.frameSamples);
      offset += this.frameSamples;
      const segment = this.processFrame(frame);
      if (segment) out.push(segment);
    }
    if (offset < data.length) this.residual = data.slice(offset);
    return out;
  }

  /** Finalizes an in-progress utterance (pause / manual flush). */
  flush(): Int16Array | null {
    let segment: Int16Array | null = null;
    if (this.inSpeech) {
      const segmentFrames = this.trimmedFrames();
      // Manual flush / pause sends whatever speech was captured, even a short
      // utterance that has not reached minSpeechMs yet.
      if (this.speechCount(this.speechFlags.slice(0, segmentFrames)) > 0) {
        segment = concatPcm(this.frames.slice(0, segmentFrames));
      }
    }
    this.reset();
    return segment;
  }

  private processFrame(frame: Int16Array): Int16Array | null {
    const db = pcmRmsDb(frame);
    const isSpeech = db >= this.opts.speechThresholdDb;

    if (!this.inSpeech) {
      if (!isSpeech) {
        this.preRoll.push(frame);
        this.preRollDbs.push(db);
        const maxPreRoll = Math.max(1, Math.ceil(this.opts.preRollMs / this.frameMs));
        while (this.preRoll.length > maxPreRoll) {
          this.preRoll.shift();
          this.preRollDbs.shift();
        }
        return null;
      }
      this.inSpeech = true;
      this.frames = [...this.preRoll, frame];
      this.frameDbs = [...this.preRollDbs, db];
      this.speechFlags = this.frameDbs.map((value) => value >= this.opts.speechThresholdDb);
      this.preRoll = [];
      this.preRollDbs = [];
      this.trailingSilenceFrames = 0;
      this.notifySpeech(true);
    } else {
      this.frames.push(frame);
      this.frameDbs.push(db);
      this.speechFlags.push(isSpeech);
      if (isSpeech) this.trailingSilenceFrames = 0;
      else this.trailingSilenceFrames += 1;
    }

    if (this.trailingSilenceFrames * this.frameMs >= this.opts.endSilenceMs) {
      const speechMs = this.speechCount(this.speechFlags) * this.frameMs;
      const segment = speechMs >= this.opts.minSpeechMs ? this.buildTrimmedSegment() : null;
      this.resetUtterance();
      this.notifySpeech(false);
      return segment;
    }

    const durationFrames = this.frames.length;
    if (durationFrames * this.frameMs >= this.opts.maxSegmentMs) {
      return this.cutAtMaxLength();
    }
    return null;
  }

  private cutAtMaxLength(): Int16Array | null {
    const total = this.frames.length;
    const searchFrames = Math.max(1, Math.round(this.opts.smartCutSearchMs / this.frameMs));
    const earliest = Math.max(
      1,
      Math.min(total, Math.round(this.opts.maxSegmentMs / this.frameMs) - searchFrames),
    );
    let cut = total;
    // Prefer cutting at a non-speech frame near the end (between words), then
    // fall back to the quietest frame in the search window.
    let quietestIndex = total - 1;
    let quietestDb = this.frameDbs[total - 1] ?? 0;
    for (let i = total - 2; i >= earliest - 1; i -= 1) {
      const db = this.frameDbs[i] ?? 0;
      if (db < quietestDb) {
        quietestDb = db;
        quietestIndex = i;
      }
    }
    for (let i = total - 1; i >= earliest - 1; i -= 1) {
      if ((this.speechFlags[i] ?? false) === false) {
        cut = i + 1;
        break;
      }
    }
    if (cut === total && quietestIndex >= earliest - 1 && quietestIndex < total - 1) {
      cut = quietestIndex + 1;
    }
    cut = Math.max(1, Math.min(total, cut));

    const headFlags = this.speechFlags.slice(0, cut);
    let segment: Int16Array | null = null;
    if (this.speechCount(headFlags) * this.frameMs >= this.opts.minSpeechMs) {
      const lastSpeech = this.lastSpeechIndex(headFlags);
      const trailingKeep = Math.max(1, Math.ceil(this.opts.trailingSilenceMs / this.frameMs));
      const headEnd = Math.min(cut, lastSpeech + 1 + trailingKeep);
      segment = concatPcm(this.frames.slice(0, headEnd));
    }

    const restFrames = this.frames.slice(cut);
    const restFlags = this.speechFlags.slice(cut);
    const restDbs = this.frameDbs.slice(cut);
    if (restFrames.length > 0 && restFlags.some(Boolean)) {
      this.frames = restFrames;
      this.speechFlags = restFlags;
      this.frameDbs = restDbs;
      this.inSpeech = true;
      const last = this.lastSpeechIndex(restFlags);
      this.trailingSilenceFrames = restFrames.length - 1 - last;
      this.notifySpeech(true);
    } else if (restFrames.length > 0) {
      this.frames = [];
      this.speechFlags = [];
      this.frameDbs = [];
      this.inSpeech = false;
      this.trailingSilenceFrames = 0;
      this.preRoll = restFrames;
      this.preRollDbs = restDbs;
      this.notifySpeech(false);
    } else {
      this.resetUtterance();
      this.notifySpeech(false);
    }
    return segment;
  }

  private trimmedFrames(): number {
    const lastSpeech = this.lastSpeechIndex(this.speechFlags);
    if (lastSpeech < 0) return 0;
    const trailingKeep = Math.max(1, Math.ceil(this.opts.trailingSilenceMs / this.frameMs));
    return Math.min(this.frames.length, lastSpeech + 1 + trailingKeep);
  }

  private buildTrimmedSegment(): Int16Array {
    const end = this.trimmedFrames();
    return concatPcm(this.frames.slice(0, end));
  }

  private speechCount(flags: readonly boolean[]): number {
    let count = 0;
    for (const flag of flags) if (flag) count += 1;
    return count;
  }

  private lastSpeechIndex(flags: readonly boolean[]): number {
    for (let i = flags.length - 1; i >= 0; i -= 1) {
      if (flags[i]) return i;
    }
    return -1;
  }

  private resetUtterance(): void {
    this.frames = [];
    this.frameDbs = [];
    this.speechFlags = [];
    this.inSpeech = false;
    this.trailingSilenceFrames = 0;
  }
}

/**
 * Automatic chunked-audio fallback for mobile / silent Web Speech.
 *
 * Consumes the PCM frames already produced by MicCapture (no MediaRecorder or
 * audio decoding), cuts speech at pauses, and uploads audible segments to the
 * relay transcription endpoint. The relay feeds transcripts into the same
 * pipeline used by the PC host.
 */
export class ChunkSttFallback {
  private readonly segmenter: PcmSpeechSegmenter;
  private readonly onChunk: (pcm: Int16Array) => Promise<void> | void;
  private readonly onDiagnostic?: (event: ChunkSttDiagnostic) => void;
  private readonly onError?: (error: Error) => void;
  private readonly onSpeechChange?: (speaking: boolean) => void;
  private readonly onPendingChange?: (pending: number) => void;
  private running = false;
  private paused = false;
  private pendingCount = 0;
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;

  constructor(opts: ChunkSttFallbackOptions) {
    this.onChunk = opts.onChunk;
    this.onDiagnostic = opts.onDiagnostic;
    this.onError = opts.onError;
    this.onSpeechChange = opts.onSpeechChange;
    this.onPendingChange = opts.onPendingChange;
    this.segmenter = new PcmSpeechSegmenter({
      ...opts.segmenter,
      onSpeechChange: (speaking) => {
        try {
          this.onSpeechChange?.(speaking);
        } catch {
          // ignore
        }
      },
    });
  }

  static isSupported(): boolean {
    return typeof Int16Array !== 'undefined';
  }

  get active(): boolean {
    return this.running;
  }

  start(): boolean {
    if (this.running) return true;
    if (!ChunkSttFallback.isSupported()) return false;
    this.running = true;
    this.paused = false;
    this.generation += 1;
    this.segmenter.reset();
    this.emit({ type: 'chunk-recording', detail: 'pcm' });
    return true;
  }

  /** Feeds one capture frame (16 kHz PCM16). Safe to call on every mic frame. */
  pushFrame(pcm: Int16Array): void {
    if (!this.running || this.paused || pcm.length === 0) return;
    for (const segment of this.segmenter.feed(pcm)) this.enqueue(segment);
  }

  /** Manual flush: immediately finalizes and uploads any in-progress speech. */
  flush(): boolean {
    if (!this.running || this.paused) return false;
    const pending = this.segmenter.flush();
    if (!pending) return false;
    this.enqueue(pending);
    return true;
  }

  setPaused(paused: boolean): void {
    if (!this.running || this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      const pending = this.segmenter.flush();
      if (pending) this.enqueue(pending);
      this.emit({ type: 'chunk-paused' });
    } else {
      this.segmenter.reset();
      this.emit({ type: 'chunk-resumed' });
    }
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.paused = false;
    this.generation += 1;
    this.segmenter.reset();
    this.setPending(0);
    this.queue = this.queue.catch(() => undefined);
    this.emit({ type: 'chunk-stopped' });
  }

  private setPending(next: number): void {
    const pending = Math.max(0, next);
    if (pending === this.pendingCount) return;
    this.pendingCount = pending;
    try {
      this.onPendingChange?.(pending);
    } catch {
      // UI callbacks must never break capture.
    }
  }

  private emit(event: ChunkSttDiagnostic): void {
    try {
      this.onDiagnostic?.(event);
    } catch {
      // Diagnostics must never break recording.
    }
  }

  private fail(error: Error): void {
    this.emit({ type: 'chunk-error', detail: error.message.slice(0, 140) });
    try {
      this.onError?.(error);
    } catch {
      // ignore
    }
  }

  private enqueue(segment: Int16Array): void {
    if (segment.length === 0) return;
    const gen = this.generation;
    this.emit({ type: 'chunk-segment', detail: `${Math.round(segment.length / 16)}ms` });
    // Mark pending synchronously so the Translating indicator reacts on tap.
    this.setPending(this.pendingCount + 1);
    this.queue = this.queue
      .then(async () => {
        // Generation changes on stop; pause still allows the final utterance to upload.
        if (!this.running || gen !== this.generation) return;
        if (!isAudiblePcm(segment)) {
          this.emit({ type: 'chunk-silent' });
          return;
        }
        await this.onChunk(segment);
      })
      .catch((err: unknown) => {
        if (!this.running || gen !== this.generation) return;
        this.fail(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        if (gen === this.generation) this.setPending(this.pendingCount - 1);
      });
  }
}
