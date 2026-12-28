import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { selectProviders } from '../src/providers/select';

function baseEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    NODE_ENV: 'test',
    PROVIDER_MODE: 'auto',
    STT_PROVIDER: 'browser',
    MT_PROVIDER: 'mock',
    TTS_PROVIDER: 'browser',
    ...overrides,
  };
}

describe('fallback STT provider selection', () => {
  it('defaults to Gemini when no Deepgram key is present', () => {
    const cfg = loadConfig(baseEnv({ GEMINI_API_KEY: 'gemini-key' }));
    expect(selectProviders(cfg).fallbackStt?.name).toBe('gemini');
  });

  it('prefers Deepgram Nova when DEEPGRAM_API_KEY is present', () => {
    const cfg = loadConfig(baseEnv({ GEMINI_API_KEY: 'gemini-key', DEEPGRAM_API_KEY: 'dg-key' }));
    const fallback = selectProviders(cfg).fallbackStt;
    expect(fallback?.name).toBe('deepgram');
    expect(cfg.DEEPGRAM_STT_MODEL).toBe('nova-3-general');
    expect(cfg.DEEPGRAM_ENDPOINTING_MS).toBe(650);
  });

  it('selects Coarena free Model API for MT/context classification when COARENA_API_KEY is set', () => {
    const cfg = loadConfig(baseEnv({ MT_PROVIDER: 'auto', COARENA_API_KEY: 'coa_test' }));
    const mt = selectProviders(cfg).mt as unknown as {
      name: string;
      cfg: { apiKey: string; baseUrl: string; model: string };
    };
    expect(mt.name).toBe('coarena');
    expect(mt.cfg).toMatchObject({
      apiKey: 'coa_test',
      baseUrl: 'https://coarena.ai/api/v1',
      model: 'gpt-6-1-sol',
    });
  });

  it('respects explicit FALLBACK_STT_PROVIDER and mock mode', () => {
    const forced = loadConfig(
      baseEnv({ GEMINI_API_KEY: 'gemini-key', FALLBACK_STT_PROVIDER: 'gemini' }),
    );
    expect(selectProviders(forced).fallbackStt?.name).toBe('gemini');
    const mock = loadConfig(baseEnv({ PROVIDER_MODE: 'mock', DEEPGRAM_API_KEY: 'dg-key' }));
    expect(selectProviders(mock).fallbackStt).toBeNull();
  });
});
