import WebSocket from 'ws';
import type { SttProvider, SttStream, SttStreamOptions } from '../types';
import { toError } from '../http';

export interface DeepgramSttConfig {
  apiKey: string;
  model: string;
  /** Seconds of silence before Deepgram finalises a transcript. */
  endpointingMs?: number;
}

interface DeepgramResult {
  type?: string;
  is_final?: boolean;
  channel?: {
    detected_language?: string;
    language?: string;
    alternatives?: Array<{ transcript?: string; languages?: string[] }>;
  };
}

/**
 * Deepgram streaming STT (raw PCM16 over WebSocket). True streaming: interim
 * results are ignored, finalised segments are forwarded as they arrive, so
 * latency is roughly endpointing time (~300 ms) rather than an upload round-trip.
 */
export class DeepgramSttProvider implements SttProvider {
  readonly name = 'deepgram';
  readonly streaming = true;

  constructor(private readonly cfg: DeepgramSttConfig) {}

  async openStream(options: SttStreamOptions): Promise<SttStream> {
    const url = new URL('wss://api.deepgram.com/v1/listen');
    url.searchParams.set('encoding', 'linear16');
    url.searchParams.set('sample_rate', String(options.sampleRate));
    url.searchParams.set('channels', '1');
    url.searchParams.set('model', this.cfg.model);
    url.searchParams.set('interim_results', 'true');
    url.searchParams.set('smart_format', 'true');
    url.searchParams.set('punctuate', 'true');
    url.searchParams.set('vad_events', 'true');
    url.searchParams.set('endpointing', String(this.cfg.endpointingMs ?? 450));
    if (options.language && options.language !== 'auto') {
      url.searchParams.set('language', options.language);
    } else {
      url.searchParams.set('detect_language', 'true');
    }

    const ws = new WebSocket(url, { headers: { Authorization: `Token ${this.cfg.apiKey}` } });
    let ended = false;
    let opened = false;
    let closeNotified = false;

    const notifyError = (err: Error) => {
      if (!ended) options.onError(err);
    };

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Deepgram connection timed out'));
        ws.terminate();
      }, 10_000);
      timer.unref?.();

      ws.once('open', () => {
        clearTimeout(timer);
        opened = true;
        resolve();
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        if (!opened) reject(toError(err));
        else notifyError(toError(err));
      });
    });

    const keepAlive = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'KeepAlive' }));
    }, 8000);
    keepAlive.unref?.();

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as DeepgramResult;
        if (msg.type === 'Results' && msg.is_final) {
          const alt = msg.channel?.alternatives?.[0];
          const text = (alt?.transcript ?? '').trim();
          if (!text) return;
          const detected =
            msg.channel?.detected_language ?? msg.channel?.language ?? alt?.languages?.[0];
          options.onFinal({
            text,
            language:
              options.language !== 'auto'
                ? options.language
                : detected
                  ? String(detected).toLowerCase()
                  : undefined,
          });
        } else if (msg.type === 'Error') {
          notifyError(new Error('Deepgram reported a stream error'));
        }
      } catch (err) {
        notifyError(toError(err));
      }
    });

    ws.on('close', (code, reasonBuf) => {
      clearInterval(keepAlive);
      if (!ended && !closeNotified) {
        closeNotified = true;
        notifyError(
          new Error(`Deepgram stream closed unexpectedly (${code} ${reasonBuf.toString()})`),
        );
      }
    });

    return {
      pushAudio: (pcm: Int16Array) => {
        if (ended || ws.readyState !== WebSocket.OPEN) return;
        ws.send(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength), { binary: true });
      },
      end: async () => {
        if (ended) return;
        ended = true;
        clearInterval(keepAlive);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'CloseStream' }));
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              ws.terminate();
              resolve();
            }, 1500);
            timer.unref?.();
            ws.once('close', () => {
              clearTimeout(timer);
              resolve();
            });
          });
        } else {
          ws.terminate();
        }
      },
    };
  }
}
