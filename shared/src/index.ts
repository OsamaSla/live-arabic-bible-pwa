/**
 * Shared wire protocol, domain constants and REST contracts.
 * Kept dependency-free so both the browser bundle and Node server can import it
 * (source-first workspace package; bundled by Vite / tsup).
 */

export const PROTOCOL_VERSION = 1;

/** Host microphone audio sent to the relay: mono, 16 kHz, PCM signed 16-bit LE. */
export const AUDIO_IN_SAMPLE_RATE = 16000;
/** TTS audio fanned out to listeners: mono, 24 kHz, PCM signed 16-bit LE. */
export const AUDIO_OUT_SAMPLE_RATE = 24000;

export const ROOM_CODE_LENGTH = 6;
/** No 0/O, 1/I/L to keep codes easy to read aloud. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_REGEX = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

/** WebSocket close codes (application range 4000-4999). */
export const WS_CLOSE = {
  REPLACED: 4001,
  BAD_REQUEST: 4002,
  ROOM_FULL: 4003,
  ROOM_NOT_FOUND: 4004,
  HOST_AUTH_FAILED: 4005,
  ACCESS_DENIED: 4006,
  RATE_LIMITED: 4008,
  ROOM_ENDED: 4010,
} as const;

export interface LanguageOption {
  readonly code: string;
  readonly labelAr: string;
  readonly labelEn: string;
}

/** Languages a speaker can deliver the message in (plus automatic detection). */
export const SOURCE_LANGS = [
  { code: 'auto', labelAr: 'اكتشاف تلقائي', labelEn: 'Auto-detect' },
  { code: 'ar', labelAr: 'العربية', labelEn: 'Arabic' },
  { code: 'en', labelAr: 'الإنجليزية', labelEn: 'English' },
  { code: 'de', labelAr: 'الألمانية', labelEn: 'German' },
  { code: 'he', labelAr: 'العبرية', labelEn: 'Hebrew' },
  { code: 'fr', labelAr: 'الفرنسية', labelEn: 'French' },
] as const satisfies readonly LanguageOption[];

export type SourceLang = (typeof SOURCE_LANGS)[number]['code'];
export const SOURCE_LANG_CODES: readonly SourceLang[] = SOURCE_LANGS.map((l) => l.code);

/** Languages a listener can read/hear translations in. Arabic stays the default. */
export interface TargetLangOption {
  readonly id: string;
  /** Endonym shown in the language switcher (العربية / English / Deutsch / עברית). */
  readonly nativeLabel: string;
  readonly labelAr: string;
  readonly labelEn: string;
  readonly dir: 'rtl' | 'ltr';
  /** BCP-47 tag used by SpeechSynthesis for this target. */
  readonly speechLang: string;
}

export const TARGET_LANGS = [
  { id: 'ar', nativeLabel: 'العربية', labelAr: 'العربية', labelEn: 'Arabic', dir: 'rtl', speechLang: 'ar-SA' },
  { id: 'en', nativeLabel: 'English', labelAr: 'الإنجليزية', labelEn: 'English', dir: 'ltr', speechLang: 'en-US' },
  { id: 'de', nativeLabel: 'Deutsch', labelAr: 'الألمانية', labelEn: 'German', dir: 'ltr', speechLang: 'de-DE' },
  { id: 'he', nativeLabel: 'עברית', labelAr: 'العبرية', labelEn: 'Hebrew', dir: 'rtl', speechLang: 'he-IL' },
] as const satisfies readonly TargetLangOption[];

export type TargetLang = (typeof TARGET_LANGS)[number]['id'];
export const TARGET_LANG_IDS: readonly TargetLang[] = TARGET_LANGS.map((l) => l.id);
export const DEFAULT_TARGET_LANG: TargetLang = 'ar';

export function targetLangOption(id: string): TargetLangOption | undefined {
  return TARGET_LANGS.find((lang) => lang.id === id);
}

export function targetLangDir(id: string): 'rtl' | 'ltr' {
  return targetLangOption(id)?.dir ?? 'rtl';
}

export interface DialectOption {
  readonly id: string;
  readonly labelAr: string;
  readonly labelEn: string;
  readonly hintAr: string;
}

export const TARGET_DIALECTS = [
  {
    id: 'msa',
    labelAr: 'الفصحى (قياسي)',
    labelEn: 'Modern Standard Arabic',
    hintAr: 'الأوضح للجميع — الافتراضي',
  },
  {
    id: 'gulf',
    labelAr: 'خليجية',
    labelEn: 'Gulf dialect',
    hintAr: 'لمسات خليجية مع الحفاظ على الوضوح',
  },
  {
    id: 'egyptian',
    labelAr: 'مصرية',
    labelEn: 'Egyptian dialect',
    hintAr: 'لهجة مصرية مفهومة',
  },
  {
    id: 'levantine',
    labelAr: 'شامية',
    labelEn: 'Levantine dialect',
    hintAr: 'لهجة شامية طبيعية',
  },
  {
    id: 'maghrebi',
    labelAr: 'مغاربية',
    labelEn: 'Maghrebi dialect',
    hintAr: 'لهجة مغاربية مبسّطة',
  },
] as const satisfies readonly DialectOption[];

export type TargetDialect = (typeof TARGET_DIALECTS)[number]['id'];
export const TARGET_DIALECT_IDS: readonly TargetDialect[] = TARGET_DIALECTS.map((d) => d.id);

export interface ListenerModeOption {
  readonly id: string;
  readonly labelAr: string;
  readonly descAr: string;
}

export const LISTENER_MODES = [
  {
    id: 'audio_captions',
    labelAr: 'صوت + ترجمة نصية',
    descAr: 'استمع للترجمة العربية وتابع النص في الوقت نفسه',
  },
  {
    id: 'audio_only',
    labelAr: 'صوت فقط',
    descAr: 'استمع دون عرض النص — أوفر للبطارية والبيانات',
  },
  {
    id: 'captions_only',
    labelAr: 'نص فقط',
    descAr: 'ترجمة مكتوبة فورية دون صوت — مناسب للأماكن الهادئة',
  },
] as const satisfies readonly ListenerModeOption[];

export type ListenerMode = (typeof LISTENER_MODES)[number]['id'];
export const LISTENER_MODE_IDS: readonly ListenerMode[] = LISTENER_MODES.map((m) => m.id);

export type Role = 'host' | 'listener';

/** A recurring speaker term or name and its preferred Arabic rendering. */
export interface GlossaryEntry {
  /** Term as spoken in the source language (e.g. "Pastor John", "Berean"). */
  term: string;
  /** Preferred Arabic rendering (e.g. "القس يوحنا", "البيريّة"). */
  arabic: string;
}

/** Limits for the host's custom glossary (enforced by the server and the UI). */
export const GLOSSARY_LIMITS = {
  maxEntries: 30,
  maxTermLength: 60,
  maxArabicLength: 80,
} as const;

/** Session settings shared by REST, WS and Firestore. */
export interface SessionSettings {
  sourceLang: SourceLang;
  dialect: TargetDialect;
  /**
   * Arabic dialect the speaker actually speaks (only meaningful when the
   * speaker language is Arabic). Drives browser speech-recognition locale and
   * tells the pipeline when Arabic speech can be echoed as-is vs restyled into
   * the listener's requested Arabic dialect.
   */
  speakerDialect?: TargetDialect;
}

export const DEFAULT_SETTINGS: SessionSettings = { sourceLang: 'auto', dialect: 'msa' };

/** Firestore document `sessions/{code}`. Metadata only — never audio or transcripts. */
export interface SessionDoc {
  code: string;
  hostUid: string;
  hostName: string | null;
  status: 'live' | 'ended';
  sourceLang: SourceLang;
  dialect: TargetDialect;
  /** Firestore serverTimestamp() on create. */
  createdAt: unknown;
  /** Firestore Timestamp; upper bound for the session lifetime. */
  expiresAt: unknown;
  endedAt?: unknown;
  listenerCount?: number;
}

/** ---------- REST contracts ---------- */

export interface CreateSessionRequest {
  settings: SessionSettings;
  hostName?: string;
  /** Optional custom terms/names for consistent Arabic rendering. */
  glossary?: GlossaryEntry[];
}

export interface CreateSessionResponse {
  code: string;
  /** Secret authorising the host WebSocket. Never persisted in Firestore or logs. */
  hostToken: string;
  createdAt: number;
  expiresAt: number;
  joinPath: string;
}

export type SessionStatus = 'live' | 'ended' | 'not_found';

export interface SessionInfo {
  code: string;
  status: SessionStatus;
  settings?: SessionSettings;
  hostName?: string | null;
  listeners?: number;
  createdAt?: number;
  expiresAt?: number;
  glossary?: GlossaryEntry[];
}

/** Limits for saving/emailing a finished session (transcript + optional recording). */
export const REPORT_LIMITS = {
  maxCaptions: 2000,
  maxCaptionSourceChars: 2000,
  maxCaptionArabicChars: 4000,
  maxHostNameChars: 60,
  /** Max raw audio attached to a session email (before base64). Cloud Run caps requests at 32 MiB. */
  maxAudioBytes: 20 * 1024 * 1024,
} as const;

export interface PublicConfig {
  demoMode: boolean;
  protocolVersion: number;
  providers: { stt: string; mt: string; tts: string };
  audio: { inSampleRate: number; outSampleRate: number };
  limits: { maxListenersPerRoom: number; roomTtlMinutes: number };
  auth: { required: boolean };
  /** True when the relay requires a shared access code on API/socket entry points. */
  accessCodeRequired?: boolean;
  /** Session saving features available on this relay. */
  reporting: { email: boolean };
  /**
   * True when browser STT mode has a relay-side fallback (e.g. Gemini audio
   * transcription) for mobile browsers whose Web Speech recognizer is silent.
   */
  sttFallback?: boolean;
}

/** One translated segment included in a saved session report. */
export interface ReportCaption {
  source: string;
  arabic: string;
  dialect: TargetDialect;
  ts: number;
  sourceLang?: string;
}

export interface ReportAudio {
  /** Base MIME type without codec parameters (audio/webm, audio/ogg, audio/mp4, audio/mpeg). */
  mimeType: string;
  /** Base64-encoded recording. */
  base64: string;
}

/** Host → POST /api/sessions/:code/report (authenticated with the host token). */
export interface SessionReportRequest {
  hostName?: string;
  settings: SessionSettings;
  startedAt: number;
  endedAt: number;
  listenerCount?: number;
  captions: ReportCaption[];
  audio?: ReportAudio;
}

export interface SessionReportResponse {
  ok: true;
  emailSent: boolean;
  /** Masked recipient address (e.g. "os***@gmail.com"). */
  emailedTo: string | null;
  audioAttached: boolean;
}

/** Limits for utterance audio segments uploaded to the relay STT endpoint (≤ 15 s). */
export const TRANSCRIBE_LIMITS = {
  sampleRate: AUDIO_IN_SAMPLE_RATE,
  maxChunkMs: 15_000,
  maxPcmBytes: AUDIO_IN_SAMPLE_RATE * 2 * 15,
  maxBase64Chars: Math.ceil((AUDIO_IN_SAMPLE_RATE * 2 * 15) / 3) * 4 + 64,
} as const;

/**
 * Host → POST /api/sessions/:code/transcribe (authenticated with the host token).
 * One complete utterance/segment of mono PCM16 LE at 16 kHz (≤ 15 s), so every
 * relay STT provider can consume it without container decoding.
 */
export interface TranscribeChunkRequest {
  audio: {
    encoding: 'pcm_s16le';
    sampleRate: number;
    base64: string;
  };
}

export interface TranscribeChunkResponse {
  ok: true;
  text: string;
  language?: string;
}

/** ---------- WebSocket protocol (JSON control frames) ---------- */

export interface ServerHello {
  type: 'hello';
  protocolVersion: number;
  connectionId: string;
}

export interface CaptionEvent {
  type: 'caption';
  /** Monotonic per room. Survives host reconnects; used to drop duplicates. */
  id: number;
  /** Original-language text as recognised by STT. */
  source: string;
  /** Arabic translation (RTL). Empty only if the Arabic translation failed. */
  arabic: string;
  /**
   * Translations by target language for this caption. Always includes `ar`
   * (Modern Standard Arabic / the session default dialect); other languages are
   * included when a listener requested them at the time the caption was produced.
   */
  translations: Partial<Record<TargetLang, string>>;
  /**
   * Optional Arabic renderings for a specific dialect chosen by a listener
   * (e.g. Egyptian/Gulf). The plain `ar`/`translations.ar` entry is always the
   * default dialect; listeners fall back to it when their dialect is absent.
   */
  arabicVariants?: Partial<Record<TargetDialect, string>>;
  dialect: TargetDialect;
  sourceLang?: string;
  ts: number;
  /** False when TTS was skipped to stay live (backlog guard); the caption is still valid. */
  audio: boolean;
}

/**
 * Background-detected biblical context for one live session. Derived from
 * finalized utterances only; never persisted to Firestore or logs.
 */
export interface SessionContext {
  topic: string;
  passage: string;
  keyTerms: string[];
  summary: string;
}

export const SESSION_CONTEXT_LIMITS = {
  topic: 80,
  passage: 80,
  summary: 240,
  keyTerms: 12,
  keyTermLength: 60,
  initialAfterUtterances: 3,
  refreshEveryUtterances: 9,
  recentUtterances: 6,
  rollingTranslatedSentences: 3,
  glossaryMaxTerms: 30,
} as const;

export interface RoomStateEvent {
  type: 'room-state';
  code: string;
  role: Role;
  settings: SessionSettings;
  status: 'live' | 'host-disconnected';
  listeners: number;
  startedAt: number;
  expiresAt: number;
  audio: { sampleRate: number; channels: 1; encoding: 'pcm_s16le' };
  /** Most recent captions, oldest first, for late joiners / reconnects. */
  history: CaptionEvent[];
  /** Host's custom glossary currently applied to translation. */
  glossary: GlossaryEntry[];
  demoMode: boolean;
  /** True when the host's speech is recognised in the browser (Web Speech API), not on the relay. */
  clientStt: boolean;
  /** True when the host browser's speech recognition failed over to relay transcription. */
  sttFallbackActive?: boolean;
  /** True when the relay has a server-side transcription fallback configured. */
  sttFallbackAvailable?: boolean;
  /** True when listeners synthesize Arabic speech locally (Web Speech Synthesis); no server audio is sent. */
  clientTts: boolean;
  hostName?: string | null;
  /** Current background-detected biblical context (host reconnect), or null before detection. */
  sessionContext?: SessionContext | null;
}

/** Sent to the host when the background topic/passage detection updates or is reset. */
export interface SessionContextEvent {
  type: 'session-context';
  context: SessionContext | null;
  /** True when the host cleared the context to restart detection after a topic switch. */
  cleared?: boolean;
}

/** Broadcast whenever the host changes the custom glossary. */
export interface GlossaryEvent {
  type: 'glossary';
  glossary: GlossaryEntry[];
}

export interface StatusEvent {
  type: 'status';
  status: 'live' | 'host-disconnected';
  graceSeconds?: number;
}

export interface SettingsEvent {
  type: 'settings';
  settings: SessionSettings;
}

export interface ListenerCountEvent {
  type: 'listener-count';
  listeners: number;
}

export interface ModeAckEvent {
  type: 'mode-ack';
  mode: ListenerMode;
}

export interface LangAckEvent {
  type: 'lang-ack';
  lang: TargetLang;
}

export interface DialectAckEvent {
  type: 'dialect-ack';
  dialect: TargetDialect;
}

export interface RoomEndedEvent {
  type: 'room-ended';
  reason: 'host-ended' | 'host-timeout' | 'expired' | 'server-shutdown';
}

export interface ErrorEvent {
  type: 'error';
  code: string;
  message: string;
}

/** Sent to the host when the relay takes over speech recognition. */
export interface SttFallbackEvent {
  type: 'stt-fallback';
  reason: 'timeout' | 'error';
}

export type ServerEvent =
  | ServerHello
  | CaptionEvent
  | RoomStateEvent
  | StatusEvent
  | SettingsEvent
  | GlossaryEvent
  | ListenerCountEvent
  | ModeAckEvent
  | LangAckEvent
  | DialectAckEvent
  | RoomEndedEvent
  | ErrorEvent
  | SttFallbackEvent
  | SessionContextEvent;

/** Host → server control messages. Binary frames are raw PCM16 @ 16 kHz. */
export type HostCommand =
  | { type: 'update-settings'; settings: SessionSettings }
  | { type: 'update-glossary'; glossary: GlossaryEntry[] }
  /**
   * Final transcript segment produced by the host browser's Web Speech API
   * (used when the relay's STT stage is `browser`). Ignored by other STT modes.
   */
  | { type: 'transcript'; text: string; language?: string }
  /**
   * Browser speech recognition reported an error (or is unsupported). The relay
   * immediately activates its server-side transcription fallback when available.
   */
  | { type: 'browser-stt-error'; code?: string }
  /**
   * Browser speech recognition produced an interim result; keeps the relay's
   * fallback timer armed only while Web Speech is actually emitting results.
   */
  | { type: 'browser-stt-activity' }
  /** Clear the detected biblical context and re-detect from the next utterances. */
  | { type: 'reset-session-context' }
  | { type: 'end-session' };

/** Listener → server control messages. */
export type ListenerCommand =
  | { type: 'set-mode'; mode: ListenerMode }
  | { type: 'set-lang'; lang: TargetLang }
  | { type: 'set-dialect'; dialect: TargetDialect }
  | { type: 'leave' };

/** ---------- Helpers ---------- */

/**
 * Normalises user input for a room code: trims, upper-cases and strips spaces,
 * dashes and common separators. Returns null when the result is not a valid code.
 */
export function normalizeRoomCode(input: string): string | null {
  const cleaned = input.toUpperCase().replace(/[\s\-_]/g, '');
  return ROOM_CODE_REGEX.test(cleaned) ? cleaned : null;
}

export function wsUrlFromApiBase(apiBase: string, loc: { protocol: string; host: string }): string {
  if (!apiBase) {
    const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${loc.host}/ws`;
  }
  const url = new URL(apiBase);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = '/ws';
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function apiBaseUrl(apiBase: string, loc: { origin: string }): string {
  return apiBase ? apiBase.replace(/\/+$/, '') : loc.origin;
}
