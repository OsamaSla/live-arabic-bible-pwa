import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiSttProvider } from '../src/providers/stt/gemini';

const SAMPLE_RATE = 16000;
const FRAME = 320; // 20 ms

function tone(frames: number, amplitude = 4000): Int16Array {
  const out = new Int16Array(frames * FRAME);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / SAMPLE_RATE) * amplitude);
  }
  return out;
}

function silence(frames: number): Int16Array {
  return new Int16Array(frames * FRAME);
}

function concat(...parts: Int16Array[]): Int16Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Int16Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function gemini(overrides: Partial<ConstructorParameters<typeof GeminiSttProvider>[0]> = {}) {
  return new GeminiSttProvider({
    apiKey: 'test-key',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    timeoutMs: 5000,
    ...overrides,
  });
}

function geminiJson(text: string): Response {
  return new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GeminiSttProvider', () => {
  it('cuts utterances with the endpointer and sends inline WAV audio to generateContent', async () => {
    const mockFetch = vi.fn(async () => geminiJson(' «God is love» '));
    vi.stubGlobal('fetch', mockFetch);

    const onFinal = vi.fn();
    const onError = vi.fn();
    const stream = await gemini().openStream({
      language: 'en',
      sampleRate: SAMPLE_RATE,
      onFinal,
      onError,
    });

    // 600 ms of speech (above 300 ms minSpeechMs) then 900 ms trailing silence
    // (above the 750 ms endSilenceMs) closes one utterance immediately.
    stream.pushAudio(concat(tone(30), silence(45)));
    await stream.end();

    expect(onError).not.toHaveBeenCalled();
    expect(onFinal).toHaveBeenCalledTimes(1);
    expect(onFinal).toHaveBeenCalledWith({ text: 'God is love', language: 'en' });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const [url, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    );
    const headers = init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('test-key');
    expect(headers['Content-Type']).toBe('application/json');

    const body = JSON.parse(String(init.body)) as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{
        role: string;
        parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }>;
      }>;
      generationConfig: Record<string, unknown>;
    };
    expect(body.systemInstruction.parts[0]?.text).toContain('verbatim');
    expect(body.systemInstruction.parts[0]?.text).toContain('empty string');
    expect(body.systemInstruction.parts[0]?.text).toContain('Never repeat');
    expect(body.generationConfig).toMatchObject({ temperature: 0, maxOutputTokens: 256 });
    expect(body.contents).toHaveLength(1);
    expect(body.contents[0]?.role).toBe('user');
    const [audioPart, textPart] = body.contents[0]?.parts ?? [];
    expect(audioPart?.inlineData?.mimeType).toBe('audio/wav');
    const wav = Buffer.from(audioPart?.inlineData?.data ?? '', 'base64');
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.toString('ascii', 8, 12)).toBe('WAVE');
    expect(wav.readUInt32LE(24)).toBe(SAMPLE_RATE);
    expect(textPart?.text).toContain('English');
    // No long vocabulary prompt that could bias short/silent chunks.
    expect(textPart?.text).not.toContain('Genesis');
  });

  it('transcribes a complete utterance segment in one request without extra endpointing', async () => {
    const mockFetch = vi.fn(async () => geminiJson('Complete thought transcribed'));
    vi.stubGlobal('fetch', mockFetch);

    const provider = gemini();
    // Speech, a 1 s internal pause, and more speech: transcribeAudio must not
    // split this into two upstream calls or drop the second sentence.
    const segment = await provider.transcribeAudio(concat(tone(30), silence(50), tone(30)), {
      language: 'en',
      sampleRate: SAMPLE_RATE,
    });
    expect(segment).toEqual({ text: 'Complete thought transcribed', language: 'en' });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    mockFetch.mockResolvedValueOnce(geminiJson('   '));
    const empty = await provider.transcribeAudio(tone(30), { language: 'auto', sampleRate: SAMPLE_RATE });
    expect(empty).toBeNull();
  });

  it('supports auto language mode and returns an empty transcript without failing', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(geminiJson('Peace be with you'))
      .mockResolvedValueOnce(geminiJson('   '));
    vi.stubGlobal('fetch', mockFetch);

    const onFinal = vi.fn();
    const onError = vi.fn();
    const stream = await gemini({ model: 'gemini-2.5-flash-lite' }).openStream({
      language: 'auto',
      sampleRate: SAMPLE_RATE,
      onFinal,
      onError,
    });

    stream.pushAudio(tone(30));
    await stream.end();
    expect(onFinal).toHaveBeenCalledWith({ text: 'Peace be with you' });
    expect(onError).not.toHaveBeenCalled();

    const [url, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/models/gemini-2.5-flash-lite:generateContent');
    const body = JSON.parse(String(init.body)) as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
    };
    expect(body.contents[0]?.parts[1]?.text).toContain('may vary');

    // A second stream returning only whitespace must not emit a caption or error.
    const emptyFinal = vi.fn();
    const emptyError = vi.fn();
    const quiet = await gemini().openStream({
      language: 'auto',
      sampleRate: SAMPLE_RATE,
      onFinal: emptyFinal,
      onError: emptyError,
    });
    quiet.pushAudio(tone(30));
    await quiet.end();
    expect(emptyFinal).not.toHaveBeenCalled();
    expect(emptyError).not.toHaveBeenCalled();
  });

  it('infers Arabic/Hebrew source language from the transcript in auto mode', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(geminiJson('وَلاَ أَنَا أَدِينُكِ'))
      .mockResolvedValueOnce(geminiJson('שלום עליכם'))
      .mockResolvedValueOnce(geminiJson('Peace be with you'));
    vi.stubGlobal('fetch', mockFetch);

    const provider = gemini();
    expect(
      await provider.transcribeAudio(tone(30), { language: 'auto', sampleRate: SAMPLE_RATE }),
    ).toEqual({ text: 'وَلاَ أَنَا أَدِينُكِ', language: 'ar' });
    expect(
      await provider.transcribeAudio(tone(30), { language: 'auto', sampleRate: SAMPLE_RATE }),
    ).toEqual({ text: 'שלום עליכם', language: 'he' });
    expect(
      await provider.transcribeAudio(tone(30), { language: 'auto', sampleRate: SAMPLE_RATE }),
    ).toEqual({ text: 'Peace be with you' });

    const body = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body)) as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
    };
    expect(body.contents[0]?.parts[1]?.text).toContain('usually Arabic or English');
  });

  it('surfaces upstream HTTP errors via onError without rejecting end()', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('bad key', { status: 401 })),
    );

    const onFinal = vi.fn();
    const onError = vi.fn();
    const stream = await gemini().openStream({
      language: 'en',
      sampleRate: SAMPLE_RATE,
      onFinal,
      onError,
    });

    stream.pushAudio(tone(30));
    await stream.end();

    expect(onFinal).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]?.[0]?.message).toMatch(/Gemini STT failed with HTTP 401/);
  });

  it('keeps utterance requests ordered when several segments are queued', async () => {
    const resolvers: Array<(res: Response) => void> = [];
    const mockFetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    vi.stubGlobal('fetch', mockFetch);

    const finals: string[] = [];
    const stream = await gemini().openStream({
      language: 'en',
      sampleRate: SAMPLE_RATE,
      onFinal: (segment) => finals.push(segment.text),
      onError: () => undefined,
    });

    stream.pushAudio(concat(tone(30), silence(45)));
    stream.pushAudio(concat(tone(30), silence(45)));
    await Promise.resolve();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    resolvers[0]!(geminiJson('First sentence'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(finals).toEqual(['First sentence']);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    resolvers[1]!(geminiJson('Second sentence'));
    await stream.end();

    expect(finals).toEqual(['First sentence', 'Second sentence']);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
