import type { Config } from '../config';
import { ConfigError } from '../config';
import { loadScriptureCorpus } from '../scripture/vanDyke';
import type { Providers, SttProvider } from './types';
import { BrowserSttProvider } from './stt/browser';
import { BrowserTtsProvider } from './tts/browser';
import { MockSttProvider } from './stt/mock';
import { OpenAiSttProvider } from './stt/openai';
import { DeepgramSttProvider } from './stt/deepgram';
import { GeminiSttProvider } from './stt/gemini';
import { MockTranslator } from './mt/mock';
import { OpenAiTranslator } from './mt/openai';
import { GeminiTranslator } from './mt/gemini';
import { CoarenaTranslator } from './mt/coarena';

import { MockTtsProvider } from './tts/mock';
import { OpenAiTtsProvider } from './tts/openai';
import { ElevenLabsTtsProvider } from './tts/elevenlabs';

export interface SelectedProviders extends Providers {
  /** True when at least one stage runs on the demo mock instead of a real provider. */
  demoMode: boolean;
  /** Relay-side transcription used only when browser STT is configured but silent. */
  fallbackStt: SttProvider | null;
}

/**
 * Chooses provider adapters from configuration.
 *
 * PROVIDER_MODE:
 *  - auto (default): use a real provider when its credentials exist, else the demo mock. Missing keys never block startup; only 'live' mode requires them.
 *  - mock: force mocks everywhere (useful for local development and CI).
 *  - live: every stage must be real; missing credentials fail startup.
 *
 * Free-first stack (no API keys required):
 *   STT: Browser Web Speech API (SpeechRecognition) as default free option,
 *          deepgram → openai → mock.
 *   MT: Gemini REST generateContent (free tier) or OpenAI via env var,
 *        openai → mock if no key.
 *   TTS: Listener-side Web Speech Synthesis (ar-SA / ar-EG) as default free option,
 *         elevenlabs → openai → mock.
 *
 * When OPENAI_API_KEY is absent, startup still works for all modes except 'live'.
 */
export function selectProviders(cfg: Config): SelectedProviders {
  const timeoutMs = cfg.PROVIDER_TIMEOUT_MS;
  const openaiKey = cfg.OPENAI_API_KEY;
  const coarenaKey = cfg.COARENA_API_KEY;
  const deepgramKey = cfg.DEEPGRAM_API_KEY;
  const elevenKey = cfg.ELEVENLABS_API_KEY;
  const elevenVoice = cfg.ELEVENLABS_VOICE_ID;
  // Always loaded so a broken VAN_DYKE_DATA_PATH fails fast at startup.
  const scripture = loadScriptureCorpus(cfg.VAN_DYKE_DATA_PATH);

  const forceMock = cfg.PROVIDER_MODE === 'mock';
  const forceLive = cfg.PROVIDER_MODE === 'live';

  // Never throws: missing keys simply leave the provider unset and a fallback is chosen.
  const requireKey = (name: string, key: string | undefined): string => {
    if (!key) {
      throw new ConfigError(
        `PROVIDER_MODE=live requires ${name} (or set PROVIDER_MODE=auto/mock).`,
      );
    }
    return key;
  };

  // ----- STT -----
  let stt: Providers['stt'];
  let fallbackStt: SttProvider | null = null;
  if (forceMock) {
    stt = new MockSttProvider();
  } else {
    const choice =
      cfg.STT_PROVIDER === 'auto'
        ? deepgramKey ? 'deepgram' : openaiKey ? 'openai' : 'browser'
        : cfg.STT_PROVIDER;
    switch (choice) {
      case 'deepgram':
        stt = new DeepgramSttProvider({
          apiKey: requireKey('DEEPGRAM_API_KEY', deepgramKey),
          model: cfg.DEEPGRAM_STT_MODEL,
          endpointingMs: cfg.DEEPGRAM_ENDPOINTING_MS,
          timeoutMs,
        });
        break;
      case 'openai':
        stt = new OpenAiSttProvider({
          apiKey: requireKey('OPENAI_API_KEY', openaiKey),
          baseUrl: cfg.OPENAI_BASE_URL,
          model: cfg.OPENAI_STT_MODEL,
          timeoutMs,
          ...(cfg.OPENAI_STT_PROMPT ? { prompt: cfg.OPENAI_STT_PROMPT } : {}),
        });
        break;
      case 'browser':
        stt = new BrowserSttProvider();
        break;
      case 'mock':
        if (forceLive) throw new ConfigError('PROVIDER_MODE=live cannot use the mock STT provider.');
        stt = new MockSttProvider();
        break;
    }
  }

  // ----- Relay-side fallback STT (chunked REST + streaming fallback) -----
  // Deepgram Nova-3 Arabic is preferred when a key is present; Gemini and
  // OpenAI remain zero-configuration fallbacks. This keeps STT_PROVIDER=browser
  // (host Web Speech fast path) while strengthening server transcription.
  if (!forceMock && stt.name === 'browser') {
    const choice =
      cfg.FALLBACK_STT_PROVIDER === 'auto'
        ? deepgramKey
          ? 'deepgram'
          : cfg.GEMINI_API_KEY
            ? 'gemini'
            : openaiKey
              ? 'openai'
              : null
        : cfg.FALLBACK_STT_PROVIDER;
    if (choice === 'deepgram') {
      fallbackStt = new DeepgramSttProvider({
        apiKey: requireKey('DEEPGRAM_API_KEY', deepgramKey),
        model: cfg.DEEPGRAM_STT_MODEL,
        endpointingMs: cfg.DEEPGRAM_ENDPOINTING_MS,
        timeoutMs,
      });
    } else if (choice === 'gemini') {
      fallbackStt = new GeminiSttProvider({
        apiKey: requireKey('GEMINI_API_KEY', cfg.GEMINI_API_KEY),
        ...(cfg.GEMINI_BASE_URL ? { baseUrl: cfg.GEMINI_BASE_URL } : {}),
        model: cfg.GEMINI_STT_MODEL,
        timeoutMs,
      });
    } else if (choice === 'openai') {
      fallbackStt = new OpenAiSttProvider({
        apiKey: requireKey('OPENAI_API_KEY', openaiKey),
        baseUrl: cfg.OPENAI_BASE_URL,
        model: cfg.OPENAI_STT_MODEL,
        timeoutMs,
        ...(cfg.OPENAI_STT_PROMPT ? { prompt: cfg.OPENAI_STT_PROMPT } : {}),
      });
    }
  }

  // ----- MT -----
  let mt: Providers['mt'];
  if (forceMock) {
    mt = new MockTranslator();
  } else {
    const choice =
      cfg.MT_PROVIDER === 'auto'
        ? coarenaKey
          ? 'coarena'
          : cfg.GEMINI_API_KEY
            ? 'gemini'
            : openaiKey
              ? 'openai'
              : 'mock'
        : cfg.MT_PROVIDER;
    switch (choice) {
      case 'coarena':
        // Coarena's free Model API speaks OpenAI chat/completions; reuse the
        // OpenAI-compatible adapter for MT + biblical context classification.
        mt = new CoarenaTranslator({
          apiKey: requireKey('COARENA_API_KEY', coarenaKey),
          baseUrl: cfg.COARENA_BASE_URL,
          model: cfg.COARENA_MT_MODEL,
          timeoutMs,
          scripture,
        });
        break;
      case 'openai':
        mt = new OpenAiTranslator({
          apiKey: requireKey('OPENAI_API_KEY', openaiKey),
          baseUrl: cfg.OPENAI_BASE_URL,
          model: cfg.OPENAI_MT_MODEL,
          timeoutMs,
          scripture,
        });
        break;
      case 'gemini':
        mt = new GeminiTranslator({
          apiKey: requireKey('GEMINI_API_KEY', cfg.GEMINI_API_KEY),
          baseUrl: cfg.GEMINI_BASE_URL,
          model: cfg.GEMINI_MT_MODEL,
          timeoutMs,
          scripture,
        });
        break;
      case 'mock':
        if (forceLive) throw new ConfigError('PROVIDER_MODE=live cannot use the mock translator.');
        mt = new MockTranslator();
        break;
    }
  }

  // ----- TTS -----
  let tts: Providers['tts'];
  if (forceMock) {
    tts = new MockTtsProvider();
  } else {
    const choice =
      cfg.TTS_PROVIDER === 'auto'
        ? elevenKey && elevenVoice ? 'elevenlabs' : openaiKey ? 'openai' : 'browser'
        : cfg.TTS_PROVIDER;
    switch (choice) {
      case 'elevenlabs':
        tts = new ElevenLabsTtsProvider({
          apiKey: requireKey('ELEVENLABS_API_KEY', elevenKey),
          voiceId: requireKey('ELEVENLABS_VOICE_ID', elevenVoice),
          model: cfg.ELEVENLABS_TTS_MODEL,
          timeoutMs,
          maxChars: cfg.TTS_MAX_CHARS,
        });
        break;
      case 'openai':
        tts = new OpenAiTtsProvider({
          apiKey: requireKey('OPENAI_API_KEY', openaiKey),
          baseUrl: cfg.OPENAI_BASE_URL,
          model: cfg.OPENAI_TTS_MODEL,
          voice: cfg.OPENAI_TTS_VOICE,
          timeoutMs,
          maxChars: cfg.TTS_MAX_CHARS,
        });
        break;
      case 'browser':
        tts = new BrowserTtsProvider();
        break;
      case 'mock':
        if (forceLive) throw new ConfigError('PROVIDER_MODE=live cannot use the mock TTS provider.');
        tts = new MockTtsProvider();
        break;
    }
  }

  const demoMode = stt.name === 'mock' || mt.name === 'mock' || tts.name === 'mock';
  return { stt, mt, tts, demoMode, fallbackStt };
}
