import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { DeepgramSttProvider } from '../src/providers/stt/deepgram';

function tone(ms: number): Int16Array {
  const samples = Math.round((16000 * ms) / 1000);
  const out = new Int16Array(samples);
  for (let i = 0; i < samples; i += 1) {
    out[i] = Math.round(4000 * Math.sin((2 * Math.PI * 220 * i) / 16000));
  }
  return out;
}

function deepgramJson(text: string, language = 'ar'): Response {
  return new Response(
    JSON.stringify({
      results: {
        channels: [
          {
            detected_language: language,
            alternatives: [{ transcript: text }],
          },
        ],
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DeepgramSttProvider.transcribeAudio', () => {
  it('posts WAV to /v1/listen with language, smart format and Nova-3 keyterms', async () => {
    const mockFetch = vi.fn(async () => deepgramJson('قَاوِمُوا إِبْلِيسَ'));
    vi.stubGlobal('fetch', mockFetch);

    const provider = new DeepgramSttProvider({
      apiKey: 'test-deepgram-key',
      model: 'nova-3-general',
      timeoutMs: 5000,
    });
    const result = await provider.transcribeAudio(tone(100), {
      language: 'ar',
      sampleRate: 16000,
      keyterms: ['إبليس', 'يعقوب', 'Pastor   John'],
    });
    expect(result).toEqual({ text: 'قَاوِمُوا إِبْلِيسَ', language: 'ar' });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://api.deepgram.com/v1/listen');
    expect(parsed.searchParams.get('model')).toBe('nova-3-general');
    expect(parsed.searchParams.get('language')).toBe('ar');
    expect(parsed.searchParams.get('encoding')).toBe('linear16');
    expect(parsed.searchParams.get('sample_rate')).toBe('16000');
    expect(parsed.searchParams.get('smart_format')).toBe('true');
    expect(parsed.searchParams.getAll('keyterm')).toEqual(['إبليس', 'يعقوب', 'Pastor John']);
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Token test-deepgram-key');
    expect(headers['Content-Type']).toBe('audio/wav');
    const wav = Buffer.from(init.body as Uint8Array);
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(16000);
  });

  it('uses detect_language in auto mode and returns null for empty transcripts', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(deepgramJson('Hello there', 'en'))
      .mockResolvedValueOnce(deepgramJson('   ', 'en'));
    vi.stubGlobal('fetch', mockFetch);
    const provider = new DeepgramSttProvider({ apiKey: 'k', model: 'nova-3-general' });

    expect(await provider.transcribeAudio(tone(50), { language: 'auto', sampleRate: 16000 })).toEqual({
      text: 'Hello there',
      language: 'en',
    });
    expect(await provider.transcribeAudio(tone(50), { language: 'auto', sampleRate: 16000 })).toBeNull();
    const url = new URL(String(mockFetch.mock.calls[0]?.[0]));
    expect(url.searchParams.get('detect_language')).toBe('true');
    expect(url.searchParams.has('language')).toBe(false);
  });

  it('preserves HTTP status on provider errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('busy', { status: 429 })));
    const provider = new DeepgramSttProvider({ apiKey: 'k', model: 'nova-3-general' });
    await expect(provider.transcribeAudio(tone(50), { language: 'ar', sampleRate: 16000 })).rejects.toMatchObject({
      name: 'ProviderHttpError',
      status: 429,
    });
  });
});

describe('DeepgramSttProvider.openStream', () => {
  it('uses the longer endpointing default and sends Nova-3 keyterms on the stream URL', async () => {
    const wss = new WebSocketServer({ port: 0 });
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()));
    const address = wss.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const streamUrl = new Promise<URL>((resolve) => {
      wss.once('connection', (socket, req) => {
        resolve(new URL(req.url ?? '/', `http://127.0.0.1:${port}`));
        socket.on('message', () => undefined);
      });
    });
    try {
      const provider = new DeepgramSttProvider({
        apiKey: 'test-deepgram-key',
        model: 'nova-3-general',
        baseUrl: `http://127.0.0.1:${port}`,
      });
      const stream = await provider.openStream({
        language: 'ar',
        sampleRate: 16000,
        keyterms: ['إبليس', 'الأمواج   المُزبدة'],
        onFinal: () => undefined,
        onError: () => undefined,
      });
      const url = await streamUrl;
      expect(url.pathname).toBe('/v1/listen');
      expect(url.searchParams.get('model')).toBe('nova-3-general');
      expect(url.searchParams.get('language')).toBe('ar');
      expect(url.searchParams.get('endpointing')).toBe('1400');
      expect(url.searchParams.getAll('keyterm')).toEqual(['إبليس', 'الأمواج المُزبدة']);
      await stream.end();
    } finally {
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  });
});
