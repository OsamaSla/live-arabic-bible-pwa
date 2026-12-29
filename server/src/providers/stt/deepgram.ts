import WebSocket from 'ws';
import { encodeWavPcm16 } from '../../audio/pcm';
import { assertOk, fetchWithTimeout, joinUrl, toError } from '../http';
import { cleanModelOutput } from '../mt/prompt';
import { inferLanguageFromScript } from './language';
import type {
  SttProvider,
  SttSegment,
  SttStream,
  SttStreamOptions,
  SttTranscribeOptions,
} from '../types';

export interface DeepgramSttConfig {
  apiKey: string;
  model: string;
  /** Seconds of silence (ms) before Deepgram finalises a transcript. */
  endpointingMs?: number;
  /** Override the API base (useful for tests); defaults to https://api.deepgram.com. */
  baseUrl?: string;
  timeoutMs?: number;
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

interface DeepgramPreRecordedResponse {
  results?: {
    channels?: Array<{
      detected_language?: string;
      language?: string;
      alternatives?: Array<{ transcript?: string }>;
    }>;
  };
}

/** Nova-3 accepts up to 40 pre-recorded or streaming `keyterm` query parameters. */
function appendKeyterms(url: URL, model: string, keyterms?: string[]): void {
  if (!model.startsWith('nova-3')) return;
  for (const term of (keyterms ?? []).slice(0, 40)) {
    const clean = term.replace(/\s+/g, ' ').trim().slice(0, 60);
    if (clean) url.searchParams.append('keyterm', clean);
  }
}

/**
 * Deepgram Nova STT: WebSocket streaming for the streaming fallback, plus
 * one-shot REST `POST /v1/listen` for complete utterance segments uploaded to
 * `/api/sessions/:code/transcribe`. Nova-3 supports Arabic and major dialects
 * plus `keyterm` boosting from the host glossary / detected session context.
 */
export class DeepgramSttProvider implements SttProvider {
  readonly name = 'deepgram';
  readonly streaming = true;

  constructor(private readonly cfg: DeepgramSttConfig) {}

  private httpBase(): string {
    return (this.cfg.baseUrl || 'https://api.deepgram.com').replace(/\/+$/, '');
  }

  private wsBase(): string {
    return this.httpBase().replace(/^http/, 'ws');
  }

  async transcribeAudio(
    pcm: Int16Array,
    options: SttTranscribeOptions,
  ): Promise<SttSegment | null> {
    if (pcm.length === 0) return null;
    const url = new URL(joinUrl(this.httpBase(), '/v1/listen'));
    url.searchParams.set('model', this.cfg.model);
    url.searchParams.set('encoding', 'linear16');
    url.searchParams.set('sample_rate', String(options.sampleRate));
    url.searchParams.set('channels', '1');
    url.searchParams.set('smart_format', 'true');
    if (options.language && options.language !== 'auto') {
      url.searchParams.set('language', options.language);
    } else {
      url.searchParams.set('detect_language', 'true');
    }
    appendKeyterms(url, this.cfg.model, options.keyterms);

    const wav = encodeWavPcm16(pcm, options.sampleRate);
    const res = await fetchWithTimeout(
      url.toString(),
      {
        method: 'POST',
        headers: {
          Authorization: `Token ${this.cfg.apiKey}`,
          'Content-Type': 'audio/wav',
        },
        body: new Uint8Array(wav),
      },
      this.cfg.timeoutMs ?? 20_000,
      options.signal,
    );
    await assertOk(res, 'Deepgram STT');
    let body: DeepgramPreRecordedResponse;
    try {
      body = (await res.json()) as DeepgramPreRecordedResponse;
    } catch (err) {
      throw new Error(`Deepgram STT returned invalid JSON: ${toError(err).message}`);
    }
    const channel = body.results?.channels?.[0];
    const text = cleanModelOutput(channel?.alternatives?.[0]?.transcript ?? '');
    if (!text) return null;
    const detected =
      (options.language && options.language !== 'auto' ? options.language : undefined) ??
      channel?.detected_language ??
      channel?.language ??
      inferLanguageFromScript(text);
    return { text, ...(detected ? { language: String(detected).toLowerCase() } : {}) };
  }

  async openStream(options: SttStreamOptions): Promise<SttStream> {
    const url = new URL(joinUrl(this.wsBase(), '/v1/listen'));
    url.searchParams.set('encoding', 'linear16');
    url.searchParams.set('sample_rate', String(options.sampleRate));
    url.searchParams.set('channels', '1');
    url.searchParams.set('model', this.cfg.model);
    url.searchParams.set('interim_results', 'true');
    url.searchParams.set('smart_format', 'true');
    url.searchParams.set('vad_events', 'true');
    url.searchParams.set('endpointing', String(this.cfg.endpointingMs ?? 1400));
    if (options.language && options.language !== 'auto') {
      url.searchParams.set('language', options.language);
    } else {
      // Deepgram language detection is pre-recorded only; streaming uses the
      // multilingual model (`language=multi`) when the source language is auto.
      url.searchParams.set('language', 'multi');
    }
    appendKeyterms(url, this.cfg.model, options.keyterms);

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
