import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiTranslator } from '../src/providers/mt/gemini';

function gemini(overrides: Partial<ConstructorParameters<typeof GeminiTranslator>[0]> = {}) {
  return new GeminiTranslator({
    apiKey: 'test-key',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    timeoutMs: 5000,
    ...overrides,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GeminiTranslator', () => {
  it('calls the official generateContent endpoint with x-goog-api-key and parses candidates', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: ' «سلام عليكم» ' }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', mockFetch);

    const result = await gemini().translate({
      text: 'Peace be with you',
      language: 'en',
      dialect: 'msa',
      context: [{ source: 'Hello', translation: 'مرحبًا' }],
      glossary: [{ term: 'Peace', arabic: 'السلام' }],
    });

    expect(result.text).toBe('سلام عليكم');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
    );
    const headers = init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('test-key');
    expect(headers.Authorization).toBeUndefined();
    const body = JSON.parse(String(init.body)) as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
      generationConfig: Record<string, unknown>;
    };
    expect(body.systemInstruction.parts[0]?.text).toContain('Van Dyke');
    expect(body.systemInstruction.parts[0]?.text).toContain('Peace');
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Hello' }] },
      { role: 'model', parts: [{ text: 'مرحبًا' }] },
      { role: 'user', parts: [{ text: 'Peace be with you' }] },
    ]);
    expect(body.generationConfig).toMatchObject({ temperature: 0.2, maxOutputTokens: 512 });
  });

  it('prompts for non-Arabic targets without Van Dyke or glossary guidance', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: ' Good evening ' }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', mockFetch);

    const result = await gemini({ scripture: undefined }).translate({
      text: 'مساء الخير',
      language: 'ar',
      targetLang: 'en',
      dialect: 'gulf',
      context: [{ source: 'مرحبًا', translation: 'Hello' }],
      glossary: [{ term: 'Peace', arabic: 'السلام' }],
    });

    expect(result.text).toBe('Good evening');
    const [, init] = mockFetch.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
    };
    const system = body.systemInstruction.parts[0]?.text ?? '';
    expect(system).toContain('into English');
    expect(system).toContain('English');
    expect(system).not.toContain('Van Dyke');
    expect(system).not.toContain('Peace');
    expect(system).toContain('Translate from Arabic into English.');
    expect(body.contents[1]).toEqual({ role: 'model', parts: [{ text: 'Hello' }] });
  });

  it('throws when Gemini returns no usable text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(
      gemini().translate({ text: 'Hello', dialect: 'msa', context: [] }),
    ).rejects.toThrow(/empty response/i);
  });

  it('surfaces HTTP errors from Gemini', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('bad key', { status: 400 })),
    );

    await expect(
      gemini().translate({ text: 'Hello', dialect: 'msa', context: [] }),
    ).rejects.toThrow(/Gemini translation failed with HTTP 400/);
  });
});
