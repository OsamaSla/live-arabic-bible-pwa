import { AUDIO_IN_SAMPLE_RATE } from '@assembly/shared';
import { AppError } from '../errors';
import { floatToPcm16, rmsDb } from './pcm';
import { StreamingResampler } from './resampler';

export type MicErrorCode =
  | 'mic_denied'
  | 'mic_missing'
  | 'mic_busy'
  | 'mic_failed'
  | 'insecure_context'
  | 'audio_unsupported';

const MIC_MESSAGES: Record<MicErrorCode, string> = {
  mic_denied: 'تم رفض إذن الميكروفون. اسمح للمتصفح باستخدام الميكروفون من إعدادات الموقع ثم أعد المحاولة.',
  mic_missing: 'لم نعثر على ميكروفون متصل بهذا الجهاز.',
  mic_busy: 'الميكروفون مستخدم من تطبيق آخر. أغلق التطبيقات التي تستخدمه ثم أعد المحاولة.',
  mic_failed: 'تعذّر الوصول إلى الميكروفون. تحقّق من إذن الميكروفون ثم أعد المحاولة.',
  insecure_context: 'تشغيل الميكروفون يتطلب اتصالًا آمنًا (HTTPS). افتح الموقع عبر HTTPS ثم أعد المحاولة.',
  audio_unsupported: 'متصفحك لا يدعم معالجة الصوت المطلوبة لهذا التطبيق.',
};

export class MicError extends AppError {
  constructor(readonly micCode: MicErrorCode) {
    super(MIC_MESSAGES[micCode], micCode);
    this.name = 'MicError';
  }
}

function mapGetUserMediaError(err: unknown): MicError {
  const name = (err as { name?: string } | null | undefined)?.name ?? '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return new MicError('mic_denied');
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return new MicError('mic_missing');
    case 'NotReadableError':
    case 'TrackStartError':
      return new MicError('mic_busy');
    default:
      return new MicError('mic_failed');
  }
}

export interface MicCaptureOptions {
  /** Frame size sent to the relay (default 40 ms). */
  frameMs?: number;
  targetSampleRate?: number;
  /** Called with mono PCM16 frames at targetSampleRate. */
  onFrame: (pcm: Int16Array) => void;
  /** Microphone loudness in dBFS per ~40 ms chunk (-Infinity while paused). */
  onLevel?: (db: number) => void;
  onError?: (err: Error) => void;
}

/**
 * Microphone capture for the host:
 *  - getUserMedia with echo cancellation, noise suppression and auto gain;
 *  - AudioWorklet batching (ScriptProcessor fallback for older browsers);
 *  - resampling to the relay's 16 kHz and Float32 -> PCM16 encoding;
 *  - pause by disconnecting the source (nothing is processed or sent).
 */
export class MicCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private worklet: AudioWorkletNode | null = null;
  private script: ScriptProcessorNode | null = null;
  private sink: GainNode | null = null;
  private resampler: StreamingResampler | null = null;
  private pending: Float32Array = new Float32Array(0);
  private readonly targetRate: number;
  private readonly frameSamples: number;
  private paused = false;
  private active = false;
  private inputConnected = false;

  constructor(private readonly opts: MicCaptureOptions) {
    this.targetRate = opts.targetSampleRate ?? AUDIO_IN_SAMPLE_RATE;
    this.frameSamples = Math.max(1, Math.round((this.targetRate * (opts.frameMs ?? 40)) / 1000));
  }

  get isActive(): boolean {
    return this.active;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** Live microphone stream (used by the optional local session recorder). */
  getMediaStream(): MediaStream | null {
    return this.stream;
  }

  /**
   * Resumes the AudioContext after mobile browsers suspend it while the tab is
   * hidden. Safe to call on every visibilitychange; no-op when paused/stopped.
   */
  async resumeContext(): Promise<void> {
    if (!this.active) return;
    const ctx = this.ctx;
    if (ctx && ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // ignore
      }
    }
    if (!this.paused && !this.inputConnected) {
      this.connectInput();
    }
  }

  /** Requests the microphone and starts processing. Call directly from a tap (audio unlock). */
  async start(): Promise<void> {
    if (this.active) return;
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      throw new MicError('insecure_context');
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new MicError('mic_failed');
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: { ideal: 1 },
        },
        video: false,
      });
    } catch (err) {
      throw mapGetUserMediaError(err);
    }
    this.stream = stream;

    try {
      await this.buildGraph(stream);
    } catch (err) {
      await this.teardown();
      if (err instanceof AppError) throw err;
      throw new MicError('mic_failed');
    }
    this.active = true;
    this.paused = false;
  }

  /**
   * Pauses/resumes capture. While paused the microphone source is disconnected
   * from the processing graph so nothing new is encoded or sent.
   */
  setPaused(paused: boolean): void {
    if (!this.active || this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.disconnectInput();
      this.pending = new Float32Array(0);
      this.resampler?.reset();
      this.opts.onLevel?.(-Infinity);
      // Ask the worklet to drop its partial frame so resume starts cleanly.
      try {
        this.worklet?.port.postMessage({ type: 'reset' });
      } catch {
        // ignore
      }
    } else {
      this.pending = new Float32Array(0);
      this.resampler?.reset();
      this.connectInput();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
    }
  }

  async stop(): Promise<void> {
    this.active = false;
    await this.teardown();
  }

  // ------------------------------------------------------------- internals

  private async buildGraph(stream: MediaStream): Promise<void> {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new MicError('audio_unsupported');

    let ctx: AudioContext;
    try {
      ctx = new Ctor({ sampleRate: this.targetRate, latencyHint: 'interactive' });
    } catch {
      ctx = new Ctor();
    }
    this.ctx = ctx;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Will be retried on resume / first frame.
      }
    }
    if (ctx.sampleRate !== this.targetRate) {
      this.resampler = new StreamingResampler(ctx.sampleRate, this.targetRate);
    }

    const source = ctx.createMediaStreamSource(stream);
    this.source = source;
    const sink = ctx.createGain();
    sink.gain.value = 0; // keep the graph pulled without playing the mic back
    sink.connect(ctx.destination);
    this.sink = sink;

    let workletReady = false;
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const base = import.meta.env.BASE_URL || '/';
        const moduleUrl = `${base.endsWith('/') ? base : `${base}/`}audio-worklet/pcm-capture.js`;
        await ctx.audioWorklet.addModule(moduleUrl);
        const node = new AudioWorkletNode(ctx, 'pcm-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
          channelCount: 1,
          channelCountMode: 'explicit',
          processorOptions: { chunkSamples: Math.max(128, Math.round(ctx.sampleRate * 0.04)) },
        });
        node.port.onmessage = (event: MessageEvent) => {
          const data = event.data as Float32Array | null;
          if (data && typeof data.length === 'number') this.handleInput(data);
        };
        node.onprocessorerror = () => {
          this.opts.onError?.(new Error('Audio worklet processor error'));
        };
        node.connect(sink);
        this.worklet = node;
        workletReady = true;
      } catch {
        workletReady = false;
      }
    }

    if (!workletReady) {
      // Fallback for browsers without AudioWorklet support.
      const script = ctx.createScriptProcessor(4096, 1, 1);
      script.onaudioprocess = (event: AudioProcessingEvent) => {
        this.handleInput(event.inputBuffer.getChannelData(0));
      };
      script.connect(sink);
      this.script = script;
    }

    this.inputConnected = false;
    this.connectInput();
  }

  private connectInput(): void {
    const source = this.source;
    const target: AudioNode | null = this.worklet ?? this.script;
    if (!source || !target || this.inputConnected) return;
    try {
      source.connect(target);
      this.inputConnected = true;
    } catch {
      // ignore
    }
  }

  private disconnectInput(): void {
    try {
      this.source?.disconnect();
    } catch {
      // not connected
    }
    this.inputConnected = false;
  }

  private handleInput(input: Float32Array): void {
    if (!this.active || this.paused || input.length === 0) return;
    this.opts.onLevel?.(rmsDb(input));

    const resampled = this.resampler ? this.resampler.process(input) : input;
    if (resampled.length === 0) return;

    let offset = 0;
    if (this.pending.length > 0) {
      const need = this.frameSamples - this.pending.length;
      const take = Math.min(need, resampled.length);
      const merged = new Float32Array(this.pending.length + take);
      merged.set(this.pending, 0);
      merged.set(resampled.subarray(0, take), this.pending.length);
      offset = take;
      if (merged.length === this.frameSamples) {
        this.pending = new Float32Array(0);
        this.emitFrame(merged);
      } else {
        this.pending = merged;
        return;
      }
    }

    while (offset + this.frameSamples <= resampled.length) {
      this.emitFrame(resampled.subarray(offset, offset + this.frameSamples));
      offset += this.frameSamples;
    }
    if (offset < resampled.length) {
      this.pending = resampled.slice(offset);
    }
  }

  private emitFrame(frame: Float32Array): void {
    try {
      this.opts.onFrame(floatToPcm16(frame));
    } catch (err) {
      this.opts.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private async teardown(): Promise<void> {
    this.disconnectInput();
    const worklet = this.worklet;
    this.worklet = null;
    if (worklet) {
      try {
        worklet.port.postMessage({ type: 'stop' });
        worklet.port.onmessage = null;
      } catch {
        // ignore
      }
      try {
        worklet.disconnect();
      } catch {
        // ignore
      }
    }
    const script = this.script;
    this.script = null;
    if (script) {
      script.onaudioprocess = null;
      try {
        script.disconnect();
      } catch {
        // ignore
      }
    }
    try {
      this.source?.disconnect();
    } catch {
      // ignore
    }
    this.source = null;
    try {
      this.sink?.disconnect();
    } catch {
      // ignore
    }
    this.sink = null;

    const stream = this.stream;
    this.stream = null;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
    }
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        // ignore
      }
    }
    this.resampler = null;
    this.pending = new Float32Array(0);
    this.paused = false;
  }
}
