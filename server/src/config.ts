import { z } from 'zod';
import { SOURCE_LANG_CODES, TARGET_DIALECT_IDS } from '@assembly/shared';

/** Thrown when environment configuration is invalid. Message is safe to show to operators. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const emptyToUndefined = (v: unknown): unknown =>
  typeof v === 'string' && v.trim() === '' ? undefined : v;

const optionalKey = z.preprocess(emptyToUndefined, z.string().min(1).optional());
const optionalStr = z.preprocess(emptyToUndefined, z.string().min(1).optional());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(8080),
  HOST: z.string().min(1).default('0.0.0.0'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  /** Comma-separated browser origins allowed to call the API and open WebSockets. Use * to allow any. */
  ALLOWED_ORIGINS: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),

  /** auto = use a real provider when its key exists, otherwise the demo mock. mock = force demo. live = require real keys. */
  PROVIDER_MODE: z.enum(['auto', 'mock', 'live']).default('auto'),
  STT_PROVIDER: z.enum(['auto', 'browser', 'mock', 'openai', 'deepgram']).default('auto'),
  /** STT used on the relay when host browser speech is silent/errors (/transcribe + streaming fallback). */
  FALLBACK_STT_PROVIDER: z.enum(['auto', 'gemini', 'deepgram', 'openai']).default('auto'),
  MT_PROVIDER: z.enum(['auto', 'gemini', 'openai', 'mock']).default('auto'),
  TTS_PROVIDER: z.enum(['auto', 'browser', 'mock', 'openai', 'elevenlabs']).default('auto'),

  OPENAI_API_KEY: optionalKey,
  GEMINI_API_KEY: optionalKey,
  OPENAI_BASE_URL: z.preprocess(emptyToUndefined, z.string().url().default('https://api.openai.com/v1')),
  GEMINI_BASE_URL: z.preprocess(emptyToUndefined, z.string().default('https://generativelanguage.googleapis.com/v1beta')),
  OPENAI_STT_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).default('whisper-1')),
  /** Optional custom Whisper prompt; when unset, per-language Bible vocabulary hints are used. */
  OPENAI_STT_PROMPT: optionalStr,
  /** JSON file with additional Van Dyke verses ({ verses: [{ book, chapter, verse, text }] }). */
  VAN_DYKE_DATA_PATH: optionalStr,
  OPENAI_MT_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).default('gpt-4o-mini')),
  OPENAI_TTS_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).default('gpt-4o-mini-tts')),
  OPENAI_TTS_VOICE: z.preprocess(emptyToUndefined, z.string().min(1).default('alloy')),
  /** Max characters sent to TTS per caption (guards against runaway cost). */
  TTS_MAX_CHARS: z.coerce.number().int().min(50).max(5000).default(600),

  DEEPGRAM_API_KEY: optionalKey,
  /** Nova-3 general supports Arabic + dialects and auto language detection; override for regional models. */
  DEEPGRAM_STT_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).default('nova-3-general')),
  /** Streaming endpointing for Deepgram in ms (silence before finalising a segment). */
  DEEPGRAM_ENDPOINTING_MS: z.coerce.number().int().min(100).max(5000).default(1400),

  ELEVENLABS_API_KEY: optionalKey,
  ELEVENLABS_VOICE_ID: optionalStr,
  ELEVENLABS_TTS_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).default('eleven_flash_v2_5')),

  /** When set, hosts must present a Firebase ID token when creating a session. */
  FIREBASE_PROJECT_ID: optionalStr,

  /**
   * Speaker access code required to create sessions, join as host, transcribe,
   * and email reports. Listeners join with the room code alone. Unset = open
   * relay (local dev/tests).
   */
  ACCESS_CODE: optionalStr,
  /** Max access-code verification attempts per IP per minute. */
  ACCESS_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(30),

  /** Owner/editor code for /api/admin/* (editing the speaker code and this editor code). Unset disables the editor API. */
  ADMIN_CODE: optionalStr,
  ADMIN_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(20),
  /** GCP project + secret names used to persist runtime-edited codes; unset GCP_PROJECT_ID = memory only. */
  GCP_PROJECT_ID: optionalStr,
  ACCESS_CODE_SECRET_NAME: z.preprocess(emptyToUndefined, z.string().min(1).max(255).default('assembly-access-code')),
  ADMIN_CODE_SECRET_NAME: z.preprocess(emptyToUndefined, z.string().min(1).max(255).default('assembly-admin-code')),

  /** Edge TTS voice name (optional, used when TTS_PROVIDER=edge). */
  EDGE_VOICE_NAME: optionalStr,

  /** Session report emailing via Resend (https://resend.com). Disabled unless BOTH are set. */
  RESEND_API_KEY: optionalKey,
  REPORT_TO_EMAIL: z.preprocess(emptyToUndefined, z.string().email().optional()),
  REPORT_FROM_EMAIL: z.preprocess(
    emptyToUndefined,
    z.string().min(3).default('ترجمة مباشرة <onboarding@resend.dev>'),
  ),
  /** Overridable for tests (point at a local mock mail endpoint). */
  RESEND_API_URL: z.preprocess(emptyToUndefined, z.string().url().default('https://api.resend.com/emails')),
  /** Max JSON body for session report uploads (audio base64 + transcript). Cloud Run caps requests at 32 MiB. */
  MAX_REPORT_BYTES: z.coerce.number().int().min(1024).max(31 * 1024 * 1024).default(28 * 1024 * 1024),
  REPORT_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(10),

  /** Gemini REST generateContent model used for machine translation. */
  GEMINI_MT_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).default('gemini-2.5-flash')),
  /** Gemini REST generateContent model used for relay-side STT fallback when browser STT is silent. */
  GEMINI_STT_MODEL: z.preprocess(emptyToUndefined, z.string().min(1).default('gemini-2.5-flash')),
  /** How long browser STT may produce no transcript while speech is present before the relay takes over. */
  STT_FALLBACK_TIMEOUT_MS: z.coerce.number().int().min(250).max(15_000).default(3000),

  MAX_ROOMS: z.coerce.number().int().min(1).max(100_000).default(200),
  MAX_LISTENERS_PER_ROOM: z.coerce.number().int().min(1).max(100_000).default(500),
  ROOM_TTL_MINUTES: z.coerce.number().int().min(5).max(720).default(180),
  HOST_GRACE_SECONDS: z.coerce.number().int().min(5).max(300).default(45),
  /** If more captions than this are waiting for TTS, new segments skip TTS to stay live. */
  PIPELINE_MAX_BACKLOG: z.coerce.number().int().min(0).max(20).default(3),
  MAX_WS_PAYLOAD_BYTES: z.coerce.number().int().min(1024).max(1024 * 1024).default(64 * 1024),
  MAX_JSON_BYTES: z.coerce.number().int().min(256).max(256 * 1024).default(16 * 1024),
  SESSION_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(12),
  /** Upstream LLM/TTS request timeout in milliseconds. */
  PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
});

export type Config = z.infer<typeof envSchema> & {
  allowedOrigins: string[];
  /** Parsed list of source languages; validated so typos fail fast. */
  sourceLangCodes: readonly string[];
  dialectIds: readonly string[];
};

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new ConfigError(`Invalid environment configuration:\n${details}`);
  }
  const cfg = parsed.data;
  return {
    ...cfg,
    allowedOrigins: cfg.ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean),
    sourceLangCodes: SOURCE_LANG_CODES,
    dialectIds: TARGET_DIALECT_IDS,
  };
}
