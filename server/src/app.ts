import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  AUDIO_IN_SAMPLE_RATE,
  PROTOCOL_VERSION,
  REPORT_LIMITS,
  TRANSCRIBE_LIMITS,
  normalizeRoomCode,
  type CreateSessionResponse,
  type PublicConfig,
  type SessionReportResponse,
  type TranscribeChunkResponse,
} from '@assembly/shared';
import type { Config } from './config';
import { createLogger, type Logger } from './logger';
import { selectProviders, type SelectedProviders } from './providers/select';
import { ProviderHttpError, toError } from './providers/http';
import { RoomCapacityError, RoomManager } from './rooms/RoomManager';
import { attachWebSocket, type WsRelay } from './transport/wsRelay';
import {
  accessCodePayloadSchema,
  accessCodeUpdateSchema,
  createSessionSchema,
  editorCodeUpdateSchema,
  firstIssue,
  sessionReportSchema,
  transcribeChunkSchema,
} from './validation';
import { applyCors, isOriginAllowed } from './http/cors';
import { clientIp, HttpError, readJsonBody } from './http/body';
import { FixedWindowRateLimiter } from './http/rateLimit';
import { accessCodeMatches, normalizeAccessCode } from './auth/accessCode';
import { createFirebaseVerifier, type FirebaseVerifier } from './auth/firebase';
import { persistCodeToSecretManager } from './admin/secretManager';
import {
  EmailSendError,
  maskEmail,
  reportAudioFileName,
  sendReportEmail,
  type PreparedReport,
} from './report/email';

export interface RelayApp {
  server: Server;
  rooms: RoomManager;
  providers: SelectedProviders;
  config: Config;
  logger: Logger;
  start(): Promise<{ port: number; host: string }>;
  stop(): Promise<void>;
  /** Bound TCP port, or null before start()/after stop(). */
  port(): number | null;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

/**
 * Builds the relay (HTTP API + WebSocket fan-out) without listening, so tests
 * can start it on an ephemeral port and production code can wire shutdown.
 */
export function createRelay(config: Config, opts: { logger?: Logger } = {}): RelayApp {
  const logger = opts.logger ?? createLogger(config.LOG_LEVEL);
  const providers = selectProviders(config);
  const rooms = new RoomManager({
    providers,
    demoMode: providers.demoMode,
    fallbackStt: providers.fallbackStt,
    fallbackTimeoutMs: config.STT_FALLBACK_TIMEOUT_MS,
    maxRooms: config.MAX_ROOMS,
    maxListenersPerRoom: config.MAX_LISTENERS_PER_ROOM,
    roomTtlMs: config.ROOM_TTL_MINUTES * 60_000,
    hostGraceMs: config.HOST_GRACE_SECONDS * 1000,
    maxBacklog: config.PIPELINE_MAX_BACKLOG,
    logger,
  });

  const verifier: FirebaseVerifier | null = config.FIREBASE_PROJECT_ID
    ? createFirebaseVerifier(config.FIREBASE_PROJECT_ID)
    : null;
  const createLimiter = new FixedWindowRateLimiter(config.SESSION_RATE_LIMIT_PER_MINUTE);
  const reportLimiter = new FixedWindowRateLimiter(config.REPORT_RATE_LIMIT_PER_MINUTE);
  const transcribeLimiter = new FixedWindowRateLimiter(120);
  const accessLimiter = new FixedWindowRateLimiter(config.ACCESS_RATE_LIMIT_PER_MINUTE);
  const adminLimiter = new FixedWindowRateLimiter(config.ADMIN_RATE_LIMIT_PER_MINUTE);
  /** Mutable so the owner editor can rotate the speaker code without a redeploy. */
  let currentAccessCode: string | undefined = config.ACCESS_CODE;
  /** Mutable so the owner editor can rotate its own (editor) code without a redeploy. */
  let currentAdminCode: string | undefined = config.ADMIN_CODE;
  const accessGate = Boolean(config.ACCESS_CODE);
  const reportingEnabled = Boolean(config.RESEND_API_KEY && config.REPORT_TO_EMAIL);
  const startedAt = Date.now();

  const publicConfig: PublicConfig = {
    demoMode: providers.demoMode,
    protocolVersion: PROTOCOL_VERSION,
    providers: { stt: providers.stt.name, mt: providers.mt.name, tts: providers.tts.name },
    audio: { inSampleRate: AUDIO_IN_SAMPLE_RATE, outSampleRate: providers.tts.sampleRate },
    limits: {
      maxListenersPerRoom: config.MAX_LISTENERS_PER_ROOM,
      roomTtlMinutes: config.ROOM_TTL_MINUTES,
    },
    auth: { required: verifier !== null },
    accessCodeRequired: accessGate,
    reporting: { email: reportingEnabled },
    sttFallback: providers.stt.name === 'browser' && providers.fallbackStt !== null,
  };

  /** Live public config (accessCodeRequired reflects editor changes). */
  const currentPublicConfig = (): PublicConfig => ({
    ...publicConfig,
    accessCodeRequired: Boolean(currentAccessCode),
  });

  /** Enforces the speaker access code on host-side endpoints. */
  const requireAccessCode = (req: IncomingMessage): void => {
    if (!currentAccessCode) return;
    const raw = req.headers['x-access-code'];
    const provided = Array.isArray(raw) ? raw[0] : raw;
    if (!provided || !provided.trim()) {
      throw new HttpError(401, 'access_code_required', 'A speaker access code is required.');
    }
    if (!accessCodeMatches(currentAccessCode, provided)) {
      throw new HttpError(401, 'access_code_invalid', 'The speaker access code is invalid.');
    }
  };

  /** Enforces the separate owner/editor code on /api/admin/* endpoints. */
  const requireAdmin = (req: IncomingMessage): void => {
    if (!currentAdminCode) {
      throw new HttpError(503, 'admin_disabled', 'Editor access is not configured on this server.');
    }
    const raw = req.headers['x-admin-code'];
    const provided = Array.isArray(raw) ? raw[0] : raw;
    if (!provided || !provided.trim()) {
      throw new HttpError(401, 'admin_required', 'An editor code is required.');
    }
    if (!accessCodeMatches(currentAdminCode, provided)) {
      throw new HttpError(401, 'admin_auth_failed', 'The editor code is invalid.');
    }
  };

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    applyCors(req, res, config.allowedOrigins);
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && !isOriginAllowed(origin, config.allowedOrigins)) {
      throw new HttpError(403, 'origin_not_allowed', 'This origin is not allowed to use the relay.');
    }

    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/healthz') {
      sendJson(res, 200, {
        ok: true,
        uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
        rooms: rooms.activeRoomCount(),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/config') {
      sendJson(res, 200, currentPublicConfig());
      return;
    }

    if (method === 'GET' && pathname === '/api/admin/status') {
      if (!adminLimiter.consume(clientIp(req))) {
        throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in a minute.');
      }
      requireAdmin(req);
      sendJson(res, 200, {
        ok: true,
        accessCode: currentAccessCode ?? null,
        accessCodeRequired: Boolean(currentAccessCode),
        editorCode: currentAdminCode ?? null,
        persistence: config.GCP_PROJECT_ID ? 'secret-manager' : 'memory',
        providers: publicConfig.providers,
        demoMode: providers.demoMode,
        reporting: publicConfig.reporting,
        limits: publicConfig.limits,
        activeRooms: rooms.activeRoomCount(),
        protocolVersion: PROTOCOL_VERSION,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/access-code') {
      if (!adminLimiter.consume(clientIp(req))) {
        throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in a minute.');
      }
      requireAdmin(req);
      const rawBody = await readJsonBody(req, 2048);
      const parsed = accessCodeUpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new HttpError(400, 'invalid_request', `Invalid access code (${firstIssue(parsed.error)}).`);
      }
      const nextCode = normalizeAccessCode(parsed.data.accessCode);
      let persisted = false;
      if (config.GCP_PROJECT_ID) {
        try {
          await persistCodeToSecretManager(
            {
              projectId: config.GCP_PROJECT_ID,
              secretName: config.ACCESS_CODE_SECRET_NAME,
              timeoutMs: config.PROVIDER_TIMEOUT_MS,
            },
            nextCode,
          );
          persisted = true;
        } catch (err) {
          logger.warn('Speaker access code secret update failed', {
            message: toError(err).message.slice(0, 200),
          });
          throw new HttpError(
            502,
            'secret_update_failed',
            'Could not save the new speaker access code. Try again later.',
          );
        }
      }
      currentAccessCode = nextCode;
      logger.info('Editor updated speaker access code', { persisted });
      sendJson(res, 200, {
        ok: true,
        accessCode: nextCode,
        accessCodeRequired: true,
        persistence: persisted ? 'secret-manager' : 'memory',
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/editor-code') {
      if (!adminLimiter.consume(clientIp(req))) {
        throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in a minute.');
      }
      requireAdmin(req);
      const rawBody = await readJsonBody(req, 2048);
      const parsed = editorCodeUpdateSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new HttpError(400, 'invalid_request', `Invalid editor code (${firstIssue(parsed.error)}).`);
      }
      const nextCode = normalizeAccessCode(parsed.data.editorCode);
      let persisted = false;
      if (config.GCP_PROJECT_ID) {
        try {
          await persistCodeToSecretManager(
            {
              projectId: config.GCP_PROJECT_ID,
              secretName: config.ADMIN_CODE_SECRET_NAME,
              timeoutMs: config.PROVIDER_TIMEOUT_MS,
            },
            nextCode,
          );
          persisted = true;
        } catch (err) {
          logger.warn('Editor code secret update failed', {
            message: toError(err).message.slice(0, 200),
          });
          throw new HttpError(
            502,
            'secret_update_failed',
            'Could not save the new editor code. Try again later.',
          );
        }
      }
      currentAdminCode = nextCode;
      logger.info('Editor updated editor code', { persisted });
      sendJson(res, 200, {
        ok: true,
        editorCode: nextCode,
        persistence: persisted ? 'secret-manager' : 'memory',
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/access/verify') {
      if (!currentAccessCode) {
        sendJson(res, 200, { ok: true });
        return;
      }
      if (!accessLimiter.consume(clientIp(req))) {
        throw new HttpError(429, 'rate_limited', 'Too many attempts. Try again in a minute.');
      }
      const rawBody = await readJsonBody(req, 2048);
      const parsed = accessCodePayloadSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new HttpError(400, 'invalid_request', `Invalid access code payload (${firstIssue(parsed.error)}).`);
      }
      if (!accessCodeMatches(currentAccessCode, parsed.data.code)) {
        throw new HttpError(401, 'access_code_invalid', 'The access code is invalid.');
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'POST' && pathname === '/api/sessions') {
      if (!createLimiter.consume(clientIp(req))) {
        throw new HttpError(429, 'rate_limited', 'Too many session requests. Try again in a minute.');
      }
      requireAccessCode(req);

      if (verifier) {
        const auth = req.headers.authorization ?? '';
        const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
        if (!token) {
          throw new HttpError(401, 'unauthorized', 'Sign in is required to create a session.');
        }
        try {
          await verifier.verify(token);
        } catch {
          throw new HttpError(401, 'unauthorized', 'Your sign-in token is invalid or expired.');
        }
      }

      const rawBody = await readJsonBody(req, config.MAX_JSON_BYTES);
      const parsed = createSessionSchema.safeParse(rawBody);
      if (!parsed.success) {
        throw new HttpError(400, 'invalid_request', `Invalid session payload (${firstIssue(parsed.error)}).`);
      }

      let created: CreateSessionResponse;
      try {
        created = rooms.createRoom(
          parsed.data.settings,
          parsed.data.hostName ?? null,
          parsed.data.glossary ?? [],
        );
      } catch (err) {
        if (err instanceof RoomCapacityError) {
          throw new HttpError(503, 'at_capacity', err.message);
        }
        throw err;
      }
      logger.info('Session created', { code: created.code, demoMode: providers.demoMode });
      sendJson(res, 201, created);
      return;
    }

    const reportMatch = /^\/api\/sessions\/([A-Za-z0-9]{1,12})\/report$/.exec(pathname);
    if (method === 'POST' && reportMatch) {
      await handleReport(req, res, reportMatch[1] ?? '');
      return;
    }

    const transcribeMatch = /^\/api\/sessions\/([A-Za-z0-9]{1,12})\/transcribe$/.exec(pathname);
    if (method === 'POST' && transcribeMatch) {
      await handleTranscribe(req, res, transcribeMatch[1] ?? '');
      return;
    }

    const sessionMatch = /^\/api\/sessions\/([A-Za-z0-9]{1,12})$/.exec(pathname);
    if (method === 'GET' && sessionMatch) {
      // Public: listeners look up a room before joining and never need the speaker code.
      const code = normalizeRoomCode(sessionMatch[1] ?? '');
      if (!code) throw new HttpError(400, 'bad_room_code', 'Invalid room code.');
      const info = rooms.getSessionInfo(code);
      sendJson(res, info.status === 'not_found' ? 404 : 200, info);
      return;
    }

    throw new HttpError(404, 'not_found', 'Route not found.');
  };

  /** Emails a finished session (transcript + optional audio recording) to REPORT_TO_EMAIL. */
  const handleReport = async (req: IncomingMessage, res: ServerResponse, rawCode: string): Promise<void> => {
    if (!reportLimiter.consume(clientIp(req))) {
      throw new HttpError(429, 'rate_limited', 'Too many report requests. Try again in a minute.');
    }
    requireAccessCode(req);
    if (!reportingEnabled) {
      throw new HttpError(503, 'reporting_disabled', 'Saving sessions by email is not configured on this server.');
    }
    const code = normalizeRoomCode(rawCode);
    if (!code) throw new HttpError(400, 'bad_room_code', 'Invalid room code.');

    const tokenHeader = req.headers['x-host-token'];
    const token = typeof tokenHeader === 'string' ? tokenHeader.trim() : '';
    if (!rooms.authorizeReport(code, token)) {
      throw new HttpError(401, 'host_auth_failed', 'Invalid host token for this session.');
    }

    const rawBody = await readJsonBody(req, config.MAX_REPORT_BYTES);
    const parsed = sessionReportSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new HttpError(400, 'invalid_request', `Invalid report payload (${firstIssue(parsed.error)}).`);
    }

    let audio: PreparedReport['audio'] = null;
    if (parsed.data.audio) {
      const cleaned = parsed.data.audio.base64.replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
        throw new HttpError(400, 'invalid_request', 'Invalid report payload (audio.base64: invalid base64).');
      }
      const bytes = Buffer.from(cleaned, 'base64');
      if (bytes.length === 0) {
        throw new HttpError(400, 'invalid_request', 'Invalid report payload (audio: empty recording).');
      }
      if (bytes.length > REPORT_LIMITS.maxAudioBytes) {
        throw new HttpError(413, 'payload_too_large', 'Audio recording is too large to email.');
      }
      audio = {
        bytes,
        mimeType: parsed.data.audio.mimeType,
        fileName: reportAudioFileName(code, parsed.data.audio.mimeType),
      };
    }

    const report: PreparedReport = {
      code,
      hostName: parsed.data.hostName ?? null,
      settings: parsed.data.settings,
      startedAt: parsed.data.startedAt,
      endedAt: parsed.data.endedAt,
      listenerCount: parsed.data.listenerCount ?? null,
      captions: parsed.data.captions,
      audio,
    };

    try {
      const sent = await sendReportEmail({
        apiKey: config.RESEND_API_KEY ?? '',
        from: config.REPORT_FROM_EMAIL,
        to: config.REPORT_TO_EMAIL ?? '',
        apiUrl: config.RESEND_API_URL,
        timeoutMs: config.PROVIDER_TIMEOUT_MS,
        report,
      });
      logger.info('Session report emailed', {
        code,
        captions: report.captions.length,
        audioBytes: audio?.bytes.length ?? 0,
        emailId: sent.id,
      });
      const response: SessionReportResponse = {
        ok: true,
        emailSent: true,
        emailedTo: maskEmail(config.REPORT_TO_EMAIL ?? ''),
        audioAttached: audio !== null,
      };
      sendJson(res, 200, response);
    } catch (err) {
      if (err instanceof EmailSendError) {
        logger.warn('Session report email failed', { code, message: err.message });
        throw new HttpError(502, 'email_failed', 'Could not send the session email. Try again later.');
      }
      throw err;
    }
  };

  /** Transcribes a short host PCM chunk with the configured relay STT fallback. */
  const handleTranscribe = async (
    req: IncomingMessage,
    res: ServerResponse,
    rawCode: string,
  ): Promise<void> => {
    if (!transcribeLimiter.consume(clientIp(req))) {
      throw new HttpError(429, 'rate_limited', 'Too many transcription requests. Try again in a minute.');
    }
    requireAccessCode(req);
    const code = normalizeRoomCode(rawCode);
    if (!code) throw new HttpError(400, 'bad_room_code', 'Invalid room code.');

    const tokenHeader = req.headers['x-host-token'];
    const token = typeof tokenHeader === 'string' ? tokenHeader.trim() : '';
    if (!rooms.authorizeReport(code, token)) {
      throw new HttpError(401, 'host_auth_failed', 'Invalid host token for this session.');
    }
    if (providers.stt.name !== 'browser' || !providers.fallbackStt) {
      throw new HttpError(
        503,
        'stt_fallback_unavailable',
        'Server-side transcription is not available for this session.',
      );
    }

    const rawBody = await readJsonBody(req, TRANSCRIBE_LIMITS.maxBase64Chars + 4096);
    const parsed = transcribeChunkSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new HttpError(400, 'invalid_request', `Invalid chunk payload (${firstIssue(parsed.error)}).`);
    }
    const cleaned = parsed.data.audio.base64.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 !== 0) {
      throw new HttpError(400, 'invalid_request', 'Invalid chunk payload (audio.base64: invalid base64).');
    }
    const bytes = Buffer.from(cleaned, 'base64');
    if (bytes.length === 0 || bytes.length % 2 !== 0) {
      throw new HttpError(400, 'invalid_request', 'Invalid chunk payload (audio: expected PCM16).');
    }
    if (bytes.length > TRANSCRIBE_LIMITS.maxPcmBytes) {
      throw new HttpError(413, 'payload_too_large', 'Audio chunk is too large.');
    }
    const pcm = new Int16Array(bytes.length / 2);
    for (let i = 0; i < pcm.length; i += 1) pcm[i] = bytes.readInt16LE(i * 2);

    try {
      const result = await rooms.transcribeHostChunk(code, pcm);
      if (!result) throw new HttpError(404, 'room_not_found', 'Room not found.');
      const response: TranscribeChunkResponse = {
        ok: true,
        text: result.text,
        ...(result.language ? { language: result.language } : {}),
      };
      sendJson(res, 200, response);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      logger.warn('Host chunk transcription failed', {
        code,
        message: toError(err).message.slice(0, 200),
      });
      if (err instanceof ProviderHttpError) {
        if (err.status === 429) {
          throw new HttpError(
            429,
            'provider_rate_limited',
            'Transcription provider rate limit reached. Retry shortly.',
          );
        }
        if (err.status === 503 || err.status >= 500) {
          throw new HttpError(
            503,
            'provider_unavailable',
            'Transcription provider is temporarily unavailable. Retry shortly.',
          );
        }
      }
      throw new HttpError(502, 'stt_failed', 'Server-side transcription failed.');
    }
  };

  const server = createServer((req, res) => {
    void handleRequest(req, res).catch((err: unknown) => {
      if (err instanceof HttpError) {
        sendJson(res, err.status, { error: { code: err.code, message: err.message } });
        return;
      }
      logger.error('Unhandled request error', { message: toError(err).message });
      if (!res.headersSent) {
        sendJson(res, 500, { error: { code: 'internal', message: 'Internal server error.' } });
      } else {
        res.end();
      }
    });
  });

  const ws: WsRelay = attachWebSocket({
    server,
    rooms,
    allowedOrigins: config.allowedOrigins,
    maxPayloadBytes: config.MAX_WS_PAYLOAD_BYTES,
    getAccessCode: () => currentAccessCode,
    logger,
  });

  let started = false;
  let closing: Promise<void> | null = null;

  return {
    server,
    rooms,
    providers,
    config,
    logger,
    start() {
      return new Promise((resolve, reject) => {
        const onError = (err: Error) => reject(err);
        server.once('error', onError);
        server.listen(config.PORT, config.HOST, () => {
          server.off('error', onError);
          started = true;
          const address = server.address();
          const port = typeof address === 'object' && address ? address.port : config.PORT;
          logger.info(`Relay listening on http://${config.HOST}:${port}`, {
            demoMode: providers.demoMode,
            providers: { stt: providers.stt.name, mt: providers.mt.name, tts: providers.tts.name },
            authRequired: verifier !== null,
            accessCodeRequired: accessGate,
            editorEnabled: Boolean(currentAdminCode),
          });
          if (providers.demoMode) {
            logger.warn('DEMO MODE: at least one pipeline stage uses the mock provider (no API keys needed).');
          }
          resolve({ port, host: config.HOST });
        });
      });
    },
    stop() {
      if (closing) return closing;
      closing = (async () => {
        await rooms.shutdown();
        await ws.close();
        if (started) {
          await new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
            server.closeAllConnections();
          });
        }
        started = false;
      })();
      return closing;
    },
    port() {
      const address = server.address();
      return typeof address === 'object' && address ? address.port : null;
    },
  };
}
