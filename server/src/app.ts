import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  AUDIO_IN_SAMPLE_RATE,
  PROTOCOL_VERSION,
  normalizeRoomCode,
  type CreateSessionResponse,
  type PublicConfig,
} from '@assembly/shared';
import type { Config } from './config';
import { createLogger, type Logger } from './logger';
import { selectProviders, type SelectedProviders } from './providers/select';
import { toError } from './providers/http';
import { RoomCapacityError, RoomManager } from './rooms/RoomManager';
import { attachWebSocket, type WsRelay } from './transport/wsRelay';
import { createSessionSchema, firstIssue } from './validation';
import { applyCors, isOriginAllowed } from './http/cors';
import { clientIp, HttpError, readJsonBody } from './http/body';
import { FixedWindowRateLimiter } from './http/rateLimit';
import { createFirebaseVerifier, type FirebaseVerifier } from './auth/firebase';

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
      sendJson(res, 200, publicConfig);
      return;
    }

    if (method === 'POST' && pathname === '/api/sessions') {
      if (!createLimiter.consume(clientIp(req))) {
        throw new HttpError(429, 'rate_limited', 'Too many session requests. Try again in a minute.');
      }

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

    const sessionMatch = /^\/api\/sessions\/([A-Za-z0-9]{1,12})$/.exec(pathname);
    if (method === 'GET' && sessionMatch) {
      const code = normalizeRoomCode(sessionMatch[1] ?? '');
      if (!code) throw new HttpError(400, 'bad_room_code', 'Invalid room code.');
      const info = rooms.getSessionInfo(code);
      sendJson(res, info.status === 'not_found' ? 404 : 200, info);
      return;
    }

    throw new HttpError(404, 'not_found', 'Route not found.');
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
