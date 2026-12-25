import { AppError } from '../errors';
import { pcm16ToFloat } from './pcm';

export interface PcmPlayerStats {
  /** Total audio chunks scheduled since creation. */
  scheduled: number;
  /** Times a chunk arrived after the schedule had run dry. */
  underruns: number;
  /** Seconds of audio currently scheduled ahead of the playhead. */
  bufferedSeconds: number;
}

/** Max schedule lead before we stop trusting nextTime and resync near "now". */
const RESYNC_AFTER_SECONDS = 4;

/**
 * Jitter-buffered PCM16 player.
 *
 * Incoming chunks are wrapped in AudioBuffers tagged with their true sample
 * rate (24 kHz from TTS) so the browser resamples to the device rate. The
 * first chunk (and any chunk after an underrun) starts after a small prebuffer
 * (~120 ms) to absorb network jitter; subsequent chunks are scheduled back to
 * back on the AudioContext clock for gapless playback.
 */
export class PcmPlayer {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private readonly sources = new Set<AudioBufferSourceNode>();
  private nextTime = 0;
  private underruns = 0;
  private total = 0;

  constructor(private readonly prebufferMs = 120) {}

  /** Creates the AudioContext if needed and tries to resume it. Call from a user gesture. */
  async resume(): Promise<void> {
    try {
      const ctx = this.ensureContext();
      if (ctx.state !== 'running') await ctx.resume();
    } catch {
      // Autoplay policy may still block until the next tap; enqueue() retries.
    }
  }

  /** True once the audio context exists and is running. */
  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  /** Decodes one PCM16 chunk at `sampleRate` Hz and schedules it. */
  enqueue(pcm: Int16Array, sampleRate = 24000): void {
    if (pcm.length === 0) return;
    let ctx: AudioContext;
    try {
      ctx = this.ensureContext();
    } catch {
      return;
    }
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);

    const buffer = ctx.createBuffer(1, pcm.length, sampleRate);
    pcm16ToFloat(pcm, buffer.getChannelData(0));

    const now = ctx.currentTime;
    let when: number;
    if (this.nextTime > now + 0.012 && this.nextTime - now <= RESYNC_AFTER_SECONDS) {
      when = this.nextTime;
    } else {
      if (this.nextTime > 0 && this.nextTime < now - 0.05) this.underruns += 1;
      when = now + this.prebufferMs / 1000;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (this.gain) source.connect(this.gain);
    else source.connect(ctx.destination);
    source.onended = () => {
      this.sources.delete(source);
      try {
        source.disconnect();
      } catch {
        // already disconnected
      }
    };
    source.start(when);
    this.nextTime = when + buffer.duration;
    this.total += 1;
    this.sources.add(source);
  }

  /** Stops everything already scheduled and resets the jitter buffer (reconnect / mute). */
  clear(): void {
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // not started yet / already stopped
      }
      try {
        source.disconnect();
      } catch {
        // ignore
      }
    }
    this.sources.clear();
    this.nextTime = 0;
  }

  dispose(): void {
    this.clear();
    const ctx = this.ctx;
    this.ctx = null;
    this.gain = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }

  get stats(): PcmPlayerStats {
    const ctx = this.ctx;
    const lead = ctx && this.nextTime > ctx.currentTime ? this.nextTime - ctx.currentTime : 0;
    return { scheduled: this.total, underruns: this.underruns, bufferedSeconds: lead };
  }

  private ensureContext(): AudioContext {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') throw new AppError('الصوت غير مدعوم في هذه البيئة.', 'audio_unsupported');
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new AppError('متصفحك لا يدعم تشغيل الصوت.', 'audio_unsupported');
    const ctx = new Ctor({ latencyHint: 'interactive' });
    const gain = ctx.createGain();
    gain.gain.value = 0.95;
    gain.connect(ctx.destination);
    this.gain = gain;
    this.ctx = ctx;
    return ctx;
  }
}
