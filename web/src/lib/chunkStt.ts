import { AUDIO_IN_SAMPLE_RATE } from '@assembly/shared';
import { floatToPcm16 } from './audio/pcm';
import { pickRecorderMimeType } from './audio/recorder';
import { StreamingResampler } from './audio/resampler';

/** Short standalone MediaRecorder chunks keep fallback latency around one chunk. */
const DEFAULT_CHUNK_MS = 3000;
/** Skip near-silent chunks so the relay STT endpoint is only called for speech. */
const MIN_AUDIBLE_RMS_DB = -45;

export interface ChunkSttDiagnostic {
  type:
    | 'chunk-recording'
    | 'chunk-recorded'
    | 'chunk-silent'
    | 'chunk-decoded'
    | 'chunk-paused'
    | 'chunk-resumed'
    | 'chunk-stopped'
    | 'chunk-error';
  detail?: string;
}

export interface ChunkSttFallbackOptions {
  stream: MediaStream;
  chunkMs?: number;
  /** Receives 16 kHz mono PCM16 for each audible chunk; must resolve when uploaded. */
  onChunk: (pcm: Int16Array) => Promise<void> | void;
  onDiagnostic?: (event: ChunkSttDiagnostic) => void;
  onError?: (error: Error) => void;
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

/** True when a PCM16 chunk has enough energy to be worth transcribing. */
export function isAudiblePcm(pcm: Int16Array): boolean {
  if (pcm.length === 0) return false;
  let sum = 0;
  for (let i = 0; i < pcm.length; i += 1) {
    const sample = (pcm[i] ?? 0) / 32768;
    sum += sample * sample;
  }
  const rms = Math.sqrt(sum / pcm.length);
  return rms > 0 && 20 * Math.log10(rms) >= MIN_AUDIBLE_RMS_DB;
}

export function resampleToPcm16(samples: Float32Array, inputRate: number): Int16Array {
  if (!(inputRate > 0) || inputRate === AUDIO_IN_SAMPLE_RATE) return floatToPcm16(samples);
  const resampler = new StreamingResampler(inputRate, AUDIO_IN_SAMPLE_RATE);
  return floatToPcm16(resampler.process(samples));
}

function mixToMono(buffer: AudioBuffer): Float32Array {
  const channels = buffer.numberOfChannels;
  const first = buffer.getChannelData(0);
  if (channels <= 1) return first;
  const mono = new Float32Array(first.length);
  for (let c = 0; c < channels; c += 1) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < mono.length; i += 1) {
      mono[i] = (mono[i] ?? 0) + (data[i] ?? 0) / channels;
    }
  }
  return mono;
}

function createDecodeContext(): BaseAudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    OfflineAudioContext?: typeof OfflineAudioContext;
    webkitOfflineAudioContext?: typeof OfflineAudioContext;
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Offline = w.OfflineAudioContext ?? w.webkitOfflineAudioContext;
  if (Offline) {
    try {
      return new Offline(1, 1, AUDIO_IN_SAMPLE_RATE);
    } catch {
      // fall through
    }
  }
  const Online = w.AudioContext ?? w.webkitAudioContext;
  if (Online) {
    try {
      return new Online();
    } catch {
      // fall through
    }
  }
  return null;
}

function decodeWithContext(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const ok = (buffer: AudioBuffer): void => {
      if (settled) return;
      settled = true;
      resolve(buffer);
    };
    const fail = (err: unknown): void => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error('تعذّر فك ترميز المقطع الصوتي.'));
    };
    try {
      const maybe = (
        ctx.decodeAudioData as unknown as (
          audioData: ArrayBuffer,
          success?: (buffer: AudioBuffer) => void,
          error?: (error: unknown) => void,
        ) => unknown
      )(data, ok, fail);
      if (maybe && typeof (maybe as Promise<AudioBuffer>).then === 'function') {
        (maybe as Promise<AudioBuffer>).then(ok, fail);
      }
    } catch (err) {
      fail(err);
    }
  });
}

/**
 * Automatic chunked-audio fallback for mobile / silent Web Speech.
 *
 * Records short standalone MediaRecorder chunks from the existing microphone
 * stream, decodes each to 16 kHz mono PCM16, and uploads audible chunks to the
 * relay transcription endpoint. The relay feeds transcripts into the same
 * pipeline used by the PC host.
 */
export class ChunkSttFallback {
  private readonly stream: MediaStream;
  private readonly chunkMs: number;
  private readonly onChunk: (pcm: Int16Array) => Promise<void> | void;
  private readonly onDiagnostic?: (event: ChunkSttDiagnostic) => void;
  private readonly onError?: (error: Error) => void;
  private readonly mimeType: string | null;
  private running = false;
  private paused = false;
  private recorder: MediaRecorder | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chunks: Blob[] = [];
  private queue: Promise<void> = Promise.resolve();
  private decodeContext: BaseAudioContext | null = null;
  private generation = 0;

  constructor(opts: ChunkSttFallbackOptions) {
    this.stream = opts.stream;
    this.chunkMs = opts.chunkMs ?? DEFAULT_CHUNK_MS;
    this.onChunk = opts.onChunk;
    this.onDiagnostic = opts.onDiagnostic;
    this.onError = opts.onError;
    this.mimeType = pickRecorderMimeType();
  }

  static isSupported(): boolean {
    return typeof MediaRecorder !== 'undefined' && typeof MediaStream !== 'undefined';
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
    if (!this.schedule()) {
      this.running = false;
      return false;
    }
    return true;
  }

  setPaused(paused: boolean): void {
    if (!this.running || this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.stopCurrentRecorder();
      this.emit({ type: 'chunk-paused' });
    } else {
      this.emit({ type: 'chunk-resumed' });
      this.schedule();
    }
  }

  stop(): void {
    if (!this.running && !this.recorder) return;
    this.running = false;
    this.paused = false;
    this.generation += 1;
    this.stopCurrentRecorder();
    this.queue = this.queue.catch(() => undefined);
    this.emit({ type: 'chunk-stopped' });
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

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private stopCurrentRecorder(): void {
    this.clearTimer();
    const rec = this.recorder;
    this.recorder = null;
    this.chunks = [];
    if (!rec) return;
    rec.ondataavailable = null;
    rec.onstop = null;
    rec.onerror = null;
    try {
      if (rec.state !== 'inactive') rec.stop();
    } catch {
      // ignore
    }
  }

  private schedule(): boolean {
    if (!this.running || this.paused || this.recorder) return true;
    const gen = this.generation;
    let rec: MediaRecorder;
    try {
      rec = this.mimeType
        ? new MediaRecorder(this.stream, { mimeType: this.mimeType, audioBitsPerSecond: 24_000 })
        : new MediaRecorder(this.stream);
    } catch {
      try {
        rec = new MediaRecorder(this.stream);
      } catch {
        this.fail(new Error('تعذّر بدء تسجيل المقاطع الصوتية.'));
        return false;
      }
    }

    const chunks: Blob[] = [];
    this.chunks = chunks;
    rec.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    rec.onerror = () => {
      this.fail(new Error('MediaRecorder error'));
    };
    rec.onstop = () => {
      if (this.recorder === rec) this.recorder = null;
      this.clearTimer();
      const type = this.mimeType ?? (rec.mimeType || 'audio/webm');
      const blob = new Blob(chunks, { type });
      if (this.chunks === chunks) this.chunks = [];
      if (this.running && !this.paused && this.generation === gen) {
        this.schedule();
        if (blob.size > 0) this.enqueue(blob, gen);
      }
    };

    this.recorder = rec;
    try {
      rec.start();
    } catch {
      this.recorder = null;
      this.fail(new Error('تعذّر بدء تسجيل المقطع الصوتي.'));
      return false;
    }
    this.emit({ type: 'chunk-recording', detail: `${this.chunkMs}ms` });
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.recorder !== rec) return;
      try {
        if (rec.state !== 'inactive') rec.stop();
      } catch {
        if (this.recorder === rec) this.recorder = null;
        if (this.running && !this.paused && this.generation === gen) this.schedule();
      }
    }, this.chunkMs);
    return true;
  }

  private enqueue(blob: Blob, gen: number): void {
    this.emit({ type: 'chunk-recorded', detail: `${blob.size}B` });
    this.queue = this.queue
      .then(async () => {
        if (!this.running || gen !== this.generation) return;
        const pcm = await this.decode(blob);
        if (!this.running || gen !== this.generation) return;
        if (!isAudiblePcm(pcm)) {
          this.emit({ type: 'chunk-silent' });
          return;
        }
        this.emit({ type: 'chunk-decoded', detail: `${Math.round(pcm.length / 16)}ms` });
        await this.onChunk(pcm);
      })
      .catch((err: unknown) => {
        if (!this.running || gen !== this.generation) return;
        this.fail(err instanceof Error ? err : new Error(String(err)));
      });
  }

  private async decode(blob: Blob): Promise<Int16Array> {
    if (!this.decodeContext) this.decodeContext = createDecodeContext();
    if (!this.decodeContext) throw new Error('متصفحك لا يدعم فك ترميز الصوت.');
    const data = await blob.arrayBuffer();
    const audio = await decodeWithContext(this.decodeContext, data);
    return resampleToPcm16(mixToMono(audio), audio.sampleRate);
  }
}
