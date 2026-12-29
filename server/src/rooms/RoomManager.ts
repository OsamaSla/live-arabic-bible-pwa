import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import WebSocket from 'ws';
import {
  AUDIO_IN_SAMPLE_RATE,
  AUDIO_OUT_SAMPLE_RATE,
  DEFAULT_TARGET_LANG,
  WS_CLOSE,
  type CaptionEvent,
  type CreateSessionResponse,
  type GlossaryEntry,
  type ListenerMode,
  type RoomEndedEvent,
  type RoomStateEvent,
  type ServerEvent,
  type SessionContext,
  type SessionInfo,
  type SessionSettings,
  type TargetDialect,
  type TargetLang,
} from '@assembly/shared';
import type { Logger } from '../logger';
import type { Providers, SttProvider } from '../providers/types';
import { ProviderHttpError, toError } from '../providers/http';
import { inferLanguageFromScript } from '../providers/stt/language';
import { TranslationPipeline } from '../pipeline/TranslationPipeline';
import { generateUniqueRoomCode } from './codes';
import { ServerSttFallback } from './ServerSttFallback';

export interface RoomManagerDeps {
  providers: Providers;
  demoMode: boolean;
  /** Relay-side STT used only when browser STT is silent/errors. */
  fallbackStt?: SttProvider | null;
  fallbackTimeoutMs?: number;
  maxRooms: number;
  maxListenersPerRoom: number;
  roomTtlMs: number;
  hostGraceMs: number;
  maxBacklog: number;
  logger: Logger;
}

interface ListenerEntry {
  id: string;
  ws: WebSocket;
  mode: ListenerMode;
  /** Target language this listener wants captions (and browser TTS) in. */
  lang: TargetLang;
  /** Arabic dialect preferred when `lang === 'ar'` (ignored for other targets). */
  dialect: TargetDialect;
  joinedAt: number;
}

interface Room {
  code: string;
  hostToken: string;
  createdAt: number;
  expiresAt: number;
  settings: SessionSettings;
  glossary: GlossaryEntry[];
  hostName: string | null;
  host: WebSocket | null;
  hostDisconnectedAt: number | null;
  hostTimer: NodeJS.Timeout | null;
  listeners: Map<string, ListenerEntry>;
  pipeline: TranslationPipeline | null;
  /** Present only in browser STT mode when a server fallback provider is configured. */
  sttFallback: ServerSttFallback | null;
  /** Whether any host microphone audio has reached the relay in this room. */
  hostAudioSeen: boolean;
  /** True once the host switches to chunked REST transcription (mobile / silent Web Speech). */
  chunkSttActive: boolean;
  /** Background-detected biblical context for this session (in-memory only). */
  sessionContext: SessionContext | null;
  /** Sticky detected source language for auto-detect sessions (STT hints). */
  lastSttLanguage: string | null;
  /** Last authoritative host/relay transcript for duplicate suppression. */
  lastHostTranscriptText: string;
  lastHostTranscriptAt: number;
  lastServerTranscriptText: string;
  lastServerTranscriptAt: number;
  history: CaptionEvent[];
  lastCaptionId: number;
}

function normalizeTranscriptText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.,!?;:،؛؟"'«»()…\-–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Drops an identical immediate repeat (Web Speech re-emitting a final result or
 * a server STT model repeating the previous utterance on trailing noise).
 * Short single words are kept because speakers often repeat them deliberately.
 */
function isRepeatedTranscript(
  previous: string,
  previousAt: number,
  next: string,
  windowMs: number,
  now: number,
): boolean {
  const normalized = normalizeTranscriptText(next);
  if (!normalized || normalized !== previous) return false;
  if (normalized.length < 6 && !normalized.includes(' ')) return false;
  return now - previousAt < windowMs;
}

interface EndedRoom {
  endedAt: number;
  info: SessionInfo;
}

interface ReportAuthEntry {
  hostToken: string;
  expiresAt: number;
}

export class RoomCapacityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoomCapacityError';
  }
}

const MAX_HISTORY = 30;
/** Raw PCM chunk size on the wire (~85 ms at 24 kHz). */
const AUDIO_CHUNK_BYTES = 4096;
/** If a listener's socket queue exceeds this, drop new audio instead of buffering without bound. */
const MAX_BUFFERED_BYTES = 256 * 1024;
const ENDED_TOMBSTONE_MS = 5 * 60_000;
const SWEEP_INTERVAL_MS = 30_000;
/** Host tokens stay valid for saving/emailing the finished session after the room is gone. */
const REPORT_AUTH_TTL_MS = 24 * 60 * 60_000;
const MAX_REPORT_AUTH_ENTRIES = 500;

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Owns live rooms and their lifecycle. All realtime audio flows through this
 * process' WebSockets — Firestore only ever sees session metadata.
 *
 * State is in-memory: run ONE Cloud Run instance per relay deployment
 * (max-instances=1) or move room state / audio fan-out to an SFU such as
 * LiveKit when you need horizontal scale. See README "Scaling".
 */
export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly ended = new Map<string, EndedRoom>();
  private readonly reportAuth = new Map<string, ReportAuthEntry>();
  private readonly now: () => number;
  private readonly sweepTimer: NodeJS.Timeout;

  private audioDroppedFrames = 0;

  constructor(private readonly deps: RoomManagerDeps) {
    this.now = Date.now;
    this.sweepTimer = setInterval(() => this.sweep(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref?.();
  }

  /** Creates a live room and returns its code plus the secret host token. */
  createRoom(settings: SessionSettings, hostName: string | null, glossary: GlossaryEntry[] = []): CreateSessionResponse {
    if (this.rooms.size >= this.deps.maxRooms) {
      throw new RoomCapacityError('The relay is at capacity; please try again shortly.');
    }
    const code = generateUniqueRoomCode(
      (c) => this.rooms.has(c) || this.ended.has(c) || this.reportAuth.has(c),
    );
    const createdAt = this.now();
    const expiresAt = createdAt + this.deps.roomTtlMs;
    const room: Room = {
      code,
      hostToken: randomBytes(32).toString('base64url'),
      createdAt,
      expiresAt,
      settings: { ...settings },
      glossary: glossary.map((entry) => ({ ...entry })),
      hostName,
      host: null,
      hostDisconnectedAt: null,
      hostTimer: null,
      listeners: new Map(),
      pipeline: null,
      sttFallback: null,
      hostAudioSeen: false,
      chunkSttActive: false,
      sessionContext: null,
      lastSttLanguage: null,
      lastHostTranscriptText: '',
      lastHostTranscriptAt: 0,
      lastServerTranscriptText: '',
      lastServerTranscriptAt: 0,
      history: [],
      lastCaptionId: 0,
    };
    this.rooms.set(code, room);
    room.sttFallback = this.createSttFallback(room);
    if (this.reportAuth.size >= MAX_REPORT_AUTH_ENTRIES) {
      const oldest = this.reportAuth.keys().next().value;
      if (oldest) this.reportAuth.delete(oldest);
    }
    this.reportAuth.set(code, { hostToken: room.hostToken, expiresAt: createdAt + REPORT_AUTH_TTL_MS });
    this.deps.logger.info('Room created', {
      code,
      sourceLang: settings.sourceLang,
      dialect: settings.dialect,
      glossaryEntries: room.glossary.length,
    });
    return {
      code,
      hostToken: room.hostToken,
      createdAt,
      expiresAt,
      joinPath: `/join?room=${code}`,
    };
  }

  getSessionInfo(code: string): SessionInfo {
    const room = this.rooms.get(code);
    if (room) {
      return {
        code: room.code,
        status: 'live',
        settings: { ...room.settings },
        glossary: room.glossary.map((entry) => ({ ...entry })),
        hostName: room.hostName,
        listeners: room.listeners.size,
        createdAt: room.createdAt,
        expiresAt: room.expiresAt,
      };
    }
    const ended = this.ended.get(code);
    if (ended) {
      return {
        ...ended.info,
        ...(ended.info.settings ? { settings: { ...ended.info.settings } } : {}),
        ...(ended.info.glossary
          ? { glossary: ended.info.glossary.map((entry) => ({ ...entry })) }
          : {}),
      };
    }
    return { code, status: 'not_found' };
  }

  activeRoomCount(): number {
    return this.rooms.size;
  }

  /**
   * True when `token` matches the host token issued for `code`. Tokens stay
   * valid for a day after creation so a host can email the session right after
   * ending it (even after the live room and its tombstone are gone).
   */
  authorizeReport(code: string, token: string): boolean {
    if (!token) return false;
    const entry = this.reportAuth.get(code);
    if (!entry) return false;
    if (entry.expiresAt <= this.now()) {
      this.reportAuth.delete(code);
      return false;
    }
    return safeEqual(token, entry.hostToken);
  }

  listenerCount(code: string): number {
    return this.rooms.get(code)?.listeners.size ?? 0;
  }

  // ------------------------------------------------------------------ host

  async joinHost(code: string, token: string, ws: WebSocket, connId: string): Promise<void> {
    const room = this.rooms.get(code);
    if (!room) {
      this.reject(ws, WS_CLOSE.ROOM_NOT_FOUND, 'room_not_found', 'Room not found.');
      return;
    }
    if (!token || !safeEqual(token, room.hostToken)) {
      this.reject(ws, WS_CLOSE.HOST_AUTH_FAILED, 'host_auth_failed', 'Invalid host token.');
      return;
    }

    if (room.host && room.host !== ws) {
      const previous = room.host;
      this.send(previous, {
        type: 'error',
        code: 'replaced',
        message: 'This session was opened on another host device.',
      });
      try {
        previous.close(WS_CLOSE.REPLACED, 'replaced');
      } catch {
        // socket already closing
      }
    }

    const hostWasAbsent = room.host === null;
    room.host = ws;
    if (room.hostTimer) {
      clearTimeout(room.hostTimer);
      room.hostTimer = null;
    }
    room.hostDisconnectedAt = null;

    try {
      if (!room.pipeline) {
        const pipeline = this.createPipeline(room);
        room.pipeline = pipeline;
        try {
          await pipeline.start();
        } catch (err) {
          room.pipeline = null;
          await pipeline.stop().catch(() => undefined);
          throw err;
        }
      }
    } catch (err) {
      this.deps.logger.error('Failed to start pipeline', { code, message: toError(err).message });
      this.send(ws, {
        type: 'error',
        code: 'pipeline_unavailable',
        message: 'Translation pipeline could not start. Check server provider configuration.',
      });
      return;
    }

    // The room may have ended while the stream was opening.
    if (this.rooms.get(code) !== room || room.host !== ws) return;

    this.send(ws, this.roomState(room, 'host'));
    this.send(ws, { type: 'listener-count', listeners: room.listeners.size });
    if (hostWasAbsent) {
      this.broadcast(room, { type: 'status', status: 'live' });
    }
    this.deps.logger.info('Host connected', { code, connId, resumed: !hostWasAbsent });
  }

  private createSttFallback(room: Room): ServerSttFallback | null {
    const provider = this.deps.fallbackStt;
    if (!provider || this.deps.providers.stt.name !== 'browser') return null;
    return new ServerSttFallback({
      provider,
      language: room.settings.sourceLang,
      timeoutMs: this.deps.fallbackTimeoutMs ?? 3000,
      logger: this.deps.logger,
      onFinal: (text, language) => {
        if (this.rooms.get(room.code) !== room) return;
        const resolved = language ?? inferLanguageFromScript(text) ?? room.lastSttLanguage ?? undefined;
        this.rememberSttLanguage(room, resolved);
        this.pushServerTranscript(room, text, resolved);
      },
      onError: (error) => {
        this.deps.logger.warn('Fallback STT error', { code: room.code, message: error.message });
        const status = error instanceof ProviderHttpError ? error.status : undefined;
        const code =
          status === 429
            ? 'stt_rate_limited'
            : status === 503 || (status !== undefined && status >= 500)
              ? 'stt_unavailable'
              : 'stt_error';
        this.send(room.host, {
          type: 'error',
          code,
          message: error.message.slice(0, 300),
        });
      },
      onActivate: (reason) => {
        this.deps.logger.info('Host switched to relay STT', { code: room.code, reason });
        this.send(room.host, { type: 'stt-fallback', reason });
      },
    });
  }

  private createPipeline(room: Room): TranslationPipeline {
    return new TranslationPipeline({
      providers: this.deps.providers,
      settings: room.settings,
      glossary: room.glossary,
      maxBacklog: this.deps.maxBacklog,
      logger: this.deps.logger,
      listenerPrefs: () => [...room.listeners.values()].map((entry) => ({ lang: entry.lang, dialect: entry.dialect })),
      callbacks: {
        onCaption: (caption) => {
          room.lastCaptionId = Math.max(room.lastCaptionId, caption.id);
          room.history.push(caption);
          if (room.history.length > MAX_HISTORY) room.history.shift();
          this.broadcast(room, caption);
        },
        onAudio: (pcm) => this.broadcastAudio(room, pcm),
        onError: (error, stage) => {
          const status = error instanceof ProviderHttpError ? error.status : undefined;
          const code =
            status === 429
              ? `${stage}_rate_limited`
              : status === 503 || (status !== undefined && status >= 500)
                ? `${stage}_unavailable`
                : `${stage}_error`;
          this.send(room.host, {
            type: 'error',
            code,
            message: error.message.slice(0, 300),
          });
        },
        onDropped: (reason, text) => {
          this.deps.logger.debug('TTS skipped', { code: room.code, reason, chars: text.length });
        },
        onSessionContext: (context) => {
          if (this.rooms.get(room.code) !== room) return;
          const cloned: SessionContext = { ...context, keyTerms: [...context.keyTerms] };
          room.sessionContext = cloned;
          // Host-only visibility; never persist or log the context text.
          this.send(room.host, { type: 'session-context', context: cloned });
          this.deps.logger.info('Session context updated', {
            code: room.code,
            hasTopic: cloned.topic.length > 0,
            hasPassage: cloned.passage.length > 0,
            keyTerms: cloned.keyTerms.length,
          });
        },
      },
    });
  }

  /** Returns true when the frame came from the room's current host socket. */
  pushHostAudio(code: string, ws: WebSocket, pcm: Int16Array): boolean {
    const room = this.rooms.get(code);
    if (!room || room.host !== ws || !room.pipeline) return false;
    if (!room.hostAudioSeen) {
      room.hostAudioSeen = true;
      this.deps.logger.info('Host audio streaming started', { code });
    }
    // Browser STT mode: buffer host audio so the relay can take over instantly
    // when Web Speech is silent; other modes stream straight into the pipeline.
    // Once chunked REST fallback owns transcription, ignore streamed frames so
    // the same utterance is never captioned by both paths.
    if (!room.chunkSttActive) room.sttFallback?.pushAudio(pcm);
    room.pipeline.pushAudio(pcm);
    return true;
  }

  /** Returns true when the text came from the room's current host connection. */
  pushHostTranscript(code: string, ws: WebSocket, text: string, language?: string): boolean {
    const room = this.rooms.get(code);
    if (!room || room.host !== ws || !room.pipeline) return false;
    if (room.sttFallback) {
      // Once server transcription is active, ignore late browser results so the
      // same utterance is never captioned twice.
      if (room.sttFallback.isActive || room.chunkSttActive) return true;
      room.sttFallback.recordBrowserTranscript();
    }
    const now = this.now();
    const normalized = normalizeTranscriptText(text);
    if (
      isRepeatedTranscript(
        room.lastHostTranscriptText,
        room.lastHostTranscriptAt,
        text,
        1800,
        now,
      )
    ) {
      return true;
    }
    room.lastHostTranscriptText = normalized;
    room.lastHostTranscriptAt = now;
    room.pipeline.pushTranscript(text, language);
    return true;
  }

  /**
   * In auto-detect sessions, remember the source language inferred from STT so
   * the next chunk/stream gets a language hint (prevents drift into unrelated
   * languages on short or accented Arabic audio).
   */
  private rememberSttLanguage(room: Room, language?: string): void {
    if (!language || room.settings.sourceLang !== 'auto') return;
    if (room.lastSttLanguage === language) return;
    room.lastSttLanguage = language;
    if (room.sttFallback && !room.sttFallback.isActive) {
      room.sttFallback.setLanguage(language);
    }
    this.deps.logger.info('Detected source language', { code: room.code, language });
  }

  /** Pushes a server-STT utterance result, suppressing immediate identical repeats. */
  private pushServerTranscript(room: Room, text: string, language?: string): void {
    const cleaned = text.trim();
    if (!cleaned) return;
    const now = this.now();
    const normalized = normalizeTranscriptText(cleaned);
    if (
      isRepeatedTranscript(
        room.lastServerTranscriptText,
        room.lastServerTranscriptAt,
        cleaned,
        6000,
        now,
      )
    ) {
      this.deps.logger.debug('Duplicate server transcript ignored', { code: room.code });
      return;
    }
    room.lastServerTranscriptText = normalized;
    room.lastServerTranscriptAt = now;
    room.pipeline?.pushTranscript(cleaned, language);
  }

  /** Browser Web Speech emitted a partial result; keep the fallback timer armed. */
  noteBrowserSttActivity(code: string, ws: WebSocket): boolean {
    const room = this.rooms.get(code);
    if (!room || room.host !== ws) return false;
    room.sttFallback?.recordBrowserActivity();
    return true;
  }

  /** Host reports that browser Web Speech failed; activate relay STT immediately. */
  notifyBrowserSttError(code: string, ws: WebSocket, reason?: string): boolean {
    const room = this.rooms.get(code);
    if (!room || room.host !== ws) return false;
    this.deps.logger.info('Host requested relay STT', {
      code,
      reason: reason ?? 'unknown',
      fallbackAvailable: room.sttFallback !== null,
      chunkActive: room.chunkSttActive,
    });
    if (!room.chunkSttActive) room.sttFallback?.activateFromError();
    return true;
  }

  /**
   * Transcribes one short host PCM chunk with the configured relay fallback
   * provider (Gemini/OpenAI) and pushes the result through the normal pipeline,
   * so chunked fallback captions are identical to browser/PC transcripts.
   * Returns null when the room no longer exists.
   */
  async transcribeHostChunk(
    code: string,
    pcm: Int16Array,
  ): Promise<{ text: string; language?: string } | null> {
    const room = this.rooms.get(code);
    if (!room) return null;
    const provider = this.deps.fallbackStt;
    if (!provider || this.deps.providers.stt.name !== 'browser') return null;
    if (!room.pipeline) throw new Error('Translation pipeline is not ready yet.');
    const wasStreamingFallback = room.sttFallback?.isActive ?? false;
    if (wasStreamingFallback) {
      // The relay's watchdog started a streaming fallback before Web Speech
      // produced activity. Once chunked segments arrive, shut that stream down
      // so both paths never caption the same utterance.
      await room.sttFallback!.stop();
      this.deps.logger.info('Relay streaming fallback replaced by chunked STT', {
        code,
        provider: provider.name,
      });
    }
    if (!room.chunkSttActive) {
      room.chunkSttActive = true;
      // Cancel any armed relay streaming fallback timer/buffer; chunked mode
      // now owns transcription for this room.
      room.sttFallback?.recordBrowserTranscript();
      this.deps.logger.info('Host switched to chunked relay STT', {
        code,
        provider: provider.name,
      });
    }

    const requestedLanguage =
      room.lastSttLanguage ?? (room.settings.sourceLang !== 'auto' ? room.settings.sourceLang : undefined);
    // Deepgram Nova-3 can boost host glossary + detected session key terms
    // (plain terms only) on both REST and streaming paths.
    const keyterms = [
      ...room.glossary.map((entry) => entry.term),
      ...(room.sessionContext?.keyTerms ?? []),
    ]
      .map((term) => term.replace(/\s+/g, ' ').trim().slice(0, 60))
      .filter(Boolean)
      .slice(0, 40);
    let text = '';
    let language: string | undefined;
    if (provider.transcribeAudio) {
      // One complete utterance segment -> one STT request (no double
      // endpointing, no dropped sentences, lower latency).
      const segment = await provider.transcribeAudio(pcm, {
        language: requestedLanguage ?? 'auto',
        sampleRate: AUDIO_IN_SAMPLE_RATE,
        keyterms,
      });
      text = segment?.text?.trim() ?? '';
      language =
        segment?.language ??
        inferLanguageFromScript(text) ??
        (room.settings.sourceLang !== 'auto' ? room.settings.sourceLang : undefined);
    } else {
      const parts: string[] = [];
      let detected: string | undefined;
      const failure: { error?: Error } = {};
      const stream = await provider.openStream({
        language: requestedLanguage ?? 'auto',
        sampleRate: AUDIO_IN_SAMPLE_RATE,
        keyterms,
        onFinal: (segment) => {
          const part = segment.text.trim();
          if (part) parts.push(part);
          if (!detected && segment.language) detected = segment.language;
        },
        onError: (error) => {
          if (!failure.error) failure.error = error;
        },
      });
      stream.pushAudio(pcm);
      await stream.end();
      if (failure.error) throw failure.error;
      text = parts.join(' ').trim();
      language =
        detected ??
        inferLanguageFromScript(text) ??
        (room.settings.sourceLang !== 'auto' ? room.settings.sourceLang : undefined);
    }
    this.rememberSttLanguage(
      room,
      language ?? inferLanguageFromScript(text) ?? undefined,
    );
    this.deps.logger.info('Host chunk transcribed', {
      code,
      provider: provider.name,
      pcmMs: Math.round((pcm.length / AUDIO_IN_SAMPLE_RATE) * 1000),
      hasText: text.length > 0,
    });
    if (room.sttFallback?.isActive) {
      // The streaming fallback activated while this chunk was in flight; it now
      // owns transcription, so drop the chunk result to avoid double captions.
      return { text: '' };
    }
    if (text && this.rooms.get(code) === room) {
      this.pushServerTranscript(room, text, language);
    }
    return { text, ...(language ? { language } : {}) };
  }

  updateSettings(code: string, ws: WebSocket, settings: SessionSettings): boolean {
    const room = this.rooms.get(code);
    if (!room || room.host !== ws) return false;
    room.settings = { ...settings };
    room.lastSttLanguage = settings.sourceLang === 'auto' ? null : settings.sourceLang;
    room.sttFallback?.setLanguage(settings.sourceLang);
    this.broadcast(room, { type: 'settings', settings: { ...settings } });
    if (room.pipeline) {
      void room.pipeline.setSettings(settings).catch((err) => {
        this.deps.logger.warn('Failed to apply settings to pipeline', {
          code,
          message: toError(err).message,
        });
      });
    }
    this.deps.logger.info('Room settings updated', { code, ...settings });
    return true;
  }

  updateGlossary(code: string, ws: WebSocket, glossary: GlossaryEntry[]): boolean {
    const room = this.rooms.get(code);
    if (!room || room.host !== ws) return false;
    room.glossary = glossary.map((entry) => ({ ...entry }));
    this.broadcast(room, { type: 'glossary', glossary: room.glossary.map((entry) => ({ ...entry })) });
    room.pipeline?.setGlossary(room.glossary);
    this.deps.logger.info('Room glossary updated', { code, entries: room.glossary.length });
    return true;
  }

  /** Host clears the detected biblical context; the next 3 utterances re-detect it. */
  resetSessionContext(code: string, ws: WebSocket): boolean {
    const room = this.rooms.get(code);
    if (!room || room.host !== ws) return false;
    room.sessionContext = null;
    room.pipeline?.resetSessionContext();
    this.send(room.host, { type: 'session-context', context: null, cleared: true });
    this.deps.logger.info('Session context reset', { code });
    return true;
  }

  // -------------------------------------------------------------- listeners

  joinListener(
    code: string,
    mode: ListenerMode,
    ws: WebSocket,
    connId: string,
    lang: TargetLang = DEFAULT_TARGET_LANG,
    dialect: TargetDialect = 'msa',
  ): boolean {
    const room = this.rooms.get(code);
    if (!room) {
      const ended = this.ended.get(code);
      if (ended) this.reject(ws, WS_CLOSE.ROOM_ENDED, 'room_ended', 'This session has ended.');
      else this.reject(ws, WS_CLOSE.ROOM_NOT_FOUND, 'room_not_found', 'Room not found.');
      return false;
    }
    if (room.listeners.size >= this.deps.maxListenersPerRoom) {
      this.reject(ws, WS_CLOSE.ROOM_FULL, 'room_full', 'This session is full.');
      return false;
    }
    room.listeners.set(connId, { id: connId, ws, mode, lang, dialect, joinedAt: this.now() });
    this.send(ws, this.roomState(room, 'listener'));
    this.notifyListenerCount(room);
    this.deps.logger.info('Listener joined', { code, connId, mode, lang, dialect });
    return true;
  }

  /** Returns the connection id if the socket still belongs to this room. */
  listenerIdFor(code: string, ws: WebSocket): string | null {
    const room = this.rooms.get(code);
    if (!room) return null;
    for (const entry of room.listeners.values()) {
      if (entry.ws === ws) return entry.id;
    }
    return null;
  }

  setListenerMode(code: string, ws: WebSocket, mode: ListenerMode): boolean {
    const room = this.rooms.get(code);
    if (!room) return false;
    for (const entry of room.listeners.values()) {
      if (entry.ws === ws) {
        entry.mode = mode;
        this.send(ws, { type: 'mode-ack', mode });
        return true;
      }
    }
    return false;
  }

  setListenerLang(code: string, ws: WebSocket, lang: TargetLang): boolean {
    const room = this.rooms.get(code);
    if (!room) return false;
    for (const entry of room.listeners.values()) {
      if (entry.ws === ws) {
        entry.lang = lang;
        this.send(ws, { type: 'lang-ack', lang });
        return true;
      }
    }
    return false;
  }

  setListenerDialect(code: string, ws: WebSocket, dialect: TargetDialect): boolean {
    const room = this.rooms.get(code);
    if (!room) return false;
    for (const entry of room.listeners.values()) {
      if (entry.ws === ws) {
        entry.dialect = dialect;
        this.send(ws, { type: 'dialect-ack', dialect });
        return true;
      }
    }
    return false;
  }

  onListenerClose(code: string, connId: string): void {
    const room = this.rooms.get(code);
    if (!room) return;
    if (room.listeners.delete(connId)) this.notifyListenerCount(room);
  }

  // --------------------------------------------------------------- lifecycle

  onHostClose(code: string, ws: WebSocket): void {
    const room = this.rooms.get(code);
    if (!room || room.host !== ws) return;
    room.host = null;
    room.hostDisconnectedAt = this.now();
    const graceSeconds = Math.max(1, Math.round(this.deps.hostGraceMs / 1000));
    this.broadcast(room, { type: 'status', status: 'host-disconnected', graceSeconds });
    this.deps.logger.info('Host disconnected; grace timer started', { code, graceSeconds });

    if (room.hostTimer) clearTimeout(room.hostTimer);
    room.hostTimer = setTimeout(() => {
      room.hostTimer = null;
      if (this.rooms.get(code) === room && room.host === null) {
        this.deps.logger.info('Host grace expired; ending room', { code });
        void this.endRoom(code, 'host-timeout');
      }
    }, this.deps.hostGraceMs);
    room.hostTimer.unref?.();
  }

  async endRoom(
    code: string,
    reason: RoomEndedEvent['reason'],
  ): Promise<void> {
    const room = this.rooms.get(code);
    if (!room) return;

    if (room.hostTimer) {
      clearTimeout(room.hostTimer);
      room.hostTimer = null;
    }
    this.rooms.delete(code);
    this.ended.set(code, {
      endedAt: this.now(),
      info: {
        code,
        status: 'ended',
        settings: { ...room.settings },
        glossary: room.glossary.map((entry) => ({ ...entry })),
        hostName: room.hostName,
        listeners: 0,
        createdAt: room.createdAt,
        expiresAt: room.expiresAt,
      },
    });

    const event: RoomEndedEvent = { type: 'room-ended', reason };
    this.send(room.host, event);
    for (const listener of room.listeners.values()) {
      this.send(listener.ws, event);
      try {
        listener.ws.close(WS_CLOSE.ROOM_ENDED, 'ended');
      } catch {
        // ignore
      }
    }
    room.listeners.clear();
    if (room.host) {
      try {
        room.host.close(1000, 'ended');
      } catch {
        // ignore
      }
    }

    const fallback = room.sttFallback;
    room.sttFallback = null;
    if (fallback) await fallback.stop().catch(() => undefined);

    const pipeline = room.pipeline;
    room.pipeline = null;
    if (pipeline) await pipeline.stop().catch(() => undefined);

    this.deps.logger.info('Room ended', { code, reason });
  }

  private sweep(): void {
    const now = this.now();
    for (const room of [...this.rooms.values()]) {
      if (room.expiresAt <= now) void this.endRoom(room.code, 'expired');
    }
    for (const [code, entry] of this.ended) {
      if (now - entry.endedAt > ENDED_TOMBSTONE_MS) this.ended.delete(code);
    }
    for (const [code, entry] of this.reportAuth) {
      if (entry.expiresAt <= now) this.reportAuth.delete(code);
    }
  }

  async shutdown(): Promise<void> {
    clearInterval(this.sweepTimer);
    for (const code of [...this.rooms.keys()]) {
      await this.endRoom(code, 'server-shutdown');
    }
  }

  // ----------------------------------------------------------------- fan-out

  private roomState(room: Room, role: 'host' | 'listener'): RoomStateEvent {
    return {
      type: 'room-state',
      code: room.code,
      role,
      settings: { ...room.settings },
      status: room.host ? 'live' : 'host-disconnected',
      listeners: room.listeners.size,
      startedAt: room.createdAt,
      expiresAt: room.expiresAt,
      audio: {
        sampleRate: this.deps.providers.tts.sampleRate || AUDIO_OUT_SAMPLE_RATE,
        channels: 1,
        encoding: 'pcm_s16le',
      },
      history: room.history.slice(-MAX_HISTORY),
      glossary: room.glossary.map((entry) => ({ ...entry })),
      demoMode: this.deps.demoMode,
      hostName: room.hostName,
      /** True when the host's speech is recognised in the browser (Web Speech API), not on the relay. */
      clientStt: this.deps.providers.stt.name === 'browser',
      /** True when the host browser failed over to relay-side transcription. */
      sttFallbackActive: room.sttFallback?.isActive || room.chunkSttActive,
      /** True when the relay has a server-side fallback configured for browser STT. */
      sttFallbackAvailable: room.sttFallback !== null,
      /** True when listeners synthesize Arabic speech locally (Web Speech Synthesis); no server audio is sent. */
      clientTts: this.deps.providers.tts.name === 'browser',
      // Detected biblical context is visible to the host only.
      ...(role === 'host'
        ? {
            sessionContext: room.sessionContext
              ? { ...room.sessionContext, keyTerms: [...room.sessionContext.keyTerms] }
              : null,
          }
        : {}),
    };
  }

  private broadcast(room: Room, event: ServerEvent): void {
    this.send(room.host, event);
    for (const listener of room.listeners.values()) this.send(listener.ws, event);
  }

  private broadcastAudio(room: Room, pcm: Int16Array): void {
    if (room.listeners.size === 0) return;
    const bytes = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    for (const listener of room.listeners.values()) {
      if (listener.mode === 'captions_only') continue;
      const ws = listener.ws;
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        this.audioDroppedFrames += 1;
        continue;
      }
      for (let offset = 0; offset < bytes.length; offset += AUDIO_CHUNK_BYTES) {
        if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
          this.audioDroppedFrames += 1;
          break;
        }
        const end = Math.min(offset + AUDIO_CHUNK_BYTES, bytes.length);
        ws.send(bytes.subarray(offset, end), { binary: true });
      }
    }
  }

  private notifyListenerCount(room: Room): void {
    this.send(room.host, { type: 'listener-count', listeners: room.listeners.size });
  }

  private send(ws: WebSocket | null | undefined, event: ServerEvent): void {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(event));
    } catch (err) {
      this.deps.logger.debug('WebSocket send failed', { message: toError(err).message });
    }
  }

  private reject(ws: WebSocket, closeCode: number, code: string, message: string): void {
    this.send(ws, { type: 'error', code, message });
    try {
      ws.close(closeCode, code);
    } catch {
      // ignore
    }
  }

  /** Diagnostics for tests. */
  getDiagnostics(): { rooms: number; ended: number; audioDroppedFrames: number } {
    return { rooms: this.rooms.size, ended: this.ended.size, audioDroppedFrames: this.audioDroppedFrames };
  }
}

export function newConnectionId(): string {
  return randomUUID();
}
