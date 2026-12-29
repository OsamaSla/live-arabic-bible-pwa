import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { randomUUID } from 'node:crypto';
import WebSocket, { WebSocketServer, type RawData } from 'ws';
import {
  DEFAULT_TARGET_LANG,
  PROTOCOL_VERSION,
  WS_CLOSE,
  normalizeRoomCode,
  type ListenerMode,
  type ServerEvent,
  type TargetDialect,
  type TargetLang,
} from '@assembly/shared';
import { bufferToInt16 } from '../audio/pcm';
import { accessCodeMatches } from '../auth/accessCode';
import { isOriginAllowed } from '../http/cors';
import type { Logger } from '../logger';
import { toError } from '../providers/http';
import type { RoomManager } from '../rooms/RoomManager';
import {
  dialectSchema,
  hostCommandSchema,
  listenerCommandSchema,
  listenerModeSchema,
  targetLangSchema,
} from '../validation';

export interface WsRelayOptions {
  server: HttpServer;
  rooms: RoomManager;
  allowedOrigins: string[];
  maxPayloadBytes: number;
  /** Speaker access code getter; read per connection so editor updates apply immediately. */
  getAccessCode?: () => string | undefined;
  logger: Logger;
}

export interface WsRelay {
  wss: WebSocketServer;
  close(): Promise<void>;
}

const HEARTBEAT_MS = 30_000;
/** Message-rate guard per socket (audio frames arrive ~25/s). */
const MESSAGE_BURST = 400;
const MESSAGE_REFILL_PER_SECOND = 120;

function rawToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function sendJson(ws: WebSocket, event: ServerEvent): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(event));
  } catch {
    // socket is going away; close handler cleans up
  }
}

function sendError(ws: WebSocket, code: string, message: string): void {
  sendJson(ws, { type: 'error', code, message });
}

function reject(ws: WebSocket, closeCode: number, code: string, message: string): void {
  sendError(ws, code, message);
  try {
    ws.close(closeCode, code);
  } catch {
    // ignore
  }
}

function writeHttpError(socket: Duplex, status: number, message: string): void {
  try {
    socket.write(
      `HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`,
    );
  } catch {
    // ignore
  }
  socket.destroy();
}

/**
 * WebSocket endpoint at /ws.
 *
 *  Host:     /ws?room=CODE&role=host&token=HOST_TOKEN
 *            -> binary frames: PCM16 mono @ 16 kHz (microphone)
 *            -> JSON: {type:'update-settings'|'update-glossary'|'end-session'}
 *  Listener: /ws?room=CODE&role=listener&mode=audio_captions|audio_only|captions_only
 *            <- JSON control/caption events, binary frames: PCM16 mono @ 24 kHz (TTS)
 *            -> JSON: {type:'set-mode', mode} | {type:'leave'}
 */
export function attachWebSocket(opts: WsRelayOptions): WsRelay {
  const { server, rooms, allowedOrigins, maxPayloadBytes, getAccessCode, logger } = opts;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes,
    perMessageDeflate: false,
  });
  const alive = new WeakSet<WebSocket>();

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      writeHttpError(socket, 400, 'Bad Request');
      return;
    }
    if (url.pathname !== '/ws') {
      writeHttpError(socket, 404, 'Not Found');
      return;
    }
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (!isOriginAllowed(origin, allowedOrigins)) {
      logger.warn('WebSocket upgrade rejected: origin not allowed', { origin });
      writeHttpError(socket, 403, 'Forbidden');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };
  server.on('upgrade', onUpgrade);

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('error', (err) => logger.debug('WebSocket error', { message: toError(err).message }));

    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const connId = randomUUID();
    sendJson(ws, { type: 'hello', protocolVersion: PROTOCOL_VERSION, connectionId: connId });

    const code = normalizeRoomCode(url.searchParams.get('room') ?? '');
    const role = url.searchParams.get('role');
    if (!code) {
      reject(ws, WS_CLOSE.BAD_REQUEST, 'bad_room', 'Invalid room code.');
      return;
    }
    if (role !== 'host' && role !== 'listener') {
      reject(ws, WS_CLOSE.BAD_REQUEST, 'bad_role', 'Role must be host or listener.');
      return;
    }
    // The shared access code protects the speaker side only (session creation,
    // host control, transcription); listeners join with the room code alone.
    if (role === 'host') {
      const rawAccessHeader = req.headers['x-access-code'];
      const providedAccess =
        url.searchParams.get('access') ?? (Array.isArray(rawAccessHeader) ? rawAccessHeader[0] : rawAccessHeader);
      if (!accessCodeMatches(getAccessCode?.(), providedAccess)) {
        logger.warn('WebSocket rejected: speaker access code missing or invalid');
        reject(ws, WS_CLOSE.ACCESS_DENIED, 'access_code_invalid', 'A valid speaker access code is required.');
        return;
      }
    }

    // Per-socket token bucket: prevents flooding the relay with control frames.
    let tokens = MESSAGE_BURST;
    let lastRefill = Date.now();
    const allowMessage = (): boolean => {
      const now = Date.now();
      tokens = Math.min(MESSAGE_BURST, tokens + ((now - lastRefill) / 1000) * MESSAGE_REFILL_PER_SECOND);
      lastRefill = now;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    };

    if (role === 'host') {
      const token = url.searchParams.get('token') ?? '';
      ws.on('message', (data: RawData, isBinary: boolean) => {
        if (!allowMessage()) {
          reject(ws, WS_CLOSE.RATE_LIMITED, 'rate_limited', 'Too many messages.');
          return;
        }
        if (isBinary) {
          const buf = rawToBuffer(data);
          if (buf.byteLength < 2) return;
          rooms.pushHostAudio(code, ws, bufferToInt16(buf));
          return;
        }
        let json: unknown;
        try {
          json = JSON.parse(rawToBuffer(data).toString('utf8'));
        } catch {
          sendError(ws, 'bad_json', 'Message is not valid JSON.');
          return;
        }
        const parsed = hostCommandSchema.safeParse(json);
        if (!parsed.success) {
          sendError(ws, 'bad_command', 'Invalid host command.');
          return;
        }
        const cmd = parsed.data;
        if (cmd.type === 'update-settings') {
          if (!rooms.updateSettings(code, ws, cmd.settings)) {
            sendError(ws, 'not_host', 'This connection is not the active host of the room.');
          }
        } else if (cmd.type === 'update-glossary') {
          if (!rooms.updateGlossary(code, ws, cmd.glossary)) {
            sendError(ws, 'not_host', 'This connection is not the active host of the room.');
          }
        } else if (cmd.type === 'transcript') {
          if (!rooms.pushHostTranscript(code, ws, cmd.text, cmd.language)) {
            sendError(ws, 'not_host', 'This connection is not the active host of the room.');
          }
        } else if (cmd.type === 'browser-stt-activity') {
          if (!rooms.noteBrowserSttActivity(code, ws)) {
            sendError(ws, 'not_host', 'This connection is not the active host of the room.');
          }
        } else if (cmd.type === 'browser-stt-error') {
          if (!rooms.notifyBrowserSttError(code, ws, cmd.code)) {
            sendError(ws, 'not_host', 'This connection is not the active host of the room.');
          }
        } else if (cmd.type === 'reset-session-context') {
          if (!rooms.resetSessionContext(code, ws)) {
            sendError(ws, 'not_host', 'This connection is not the active host of the room.');
          }
        } else if (cmd.type === 'end-session') {
          void rooms.endRoom(code, 'host-ended');
        }
      });
      ws.on('close', () => rooms.onHostClose(code, ws));
      void rooms.joinHost(code, token, ws, connId).catch((err) => {
        logger.error('joinHost failed', { message: toError(err).message });
        reject(ws, WS_CLOSE.BAD_REQUEST, 'join_failed', 'Could not join the room.');
      });
      return;
    }

    // ---- listener ----
    const modeResult = listenerModeSchema.safeParse(
      url.searchParams.get('mode') ?? 'audio_captions',
    );
    const mode: ListenerMode = modeResult.success ? modeResult.data : 'audio_captions';
    const langParam = url.searchParams.get('lang');
    const langResult = targetLangSchema.safeParse(langParam ?? DEFAULT_TARGET_LANG);
    const lang: TargetLang = langResult.success ? langResult.data : DEFAULT_TARGET_LANG;
    const dialectResult = dialectSchema.safeParse(url.searchParams.get('dialect') ?? 'msa');
    const dialect: TargetDialect = dialectResult.success ? dialectResult.data : 'msa';
    const joined = rooms.joinListener(code, mode, ws, connId, lang, dialect);
    if (!joined) return; // joinListener already sent an error and closed the socket

    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (!allowMessage()) {
        reject(ws, WS_CLOSE.RATE_LIMITED, 'rate_limited', 'Too many messages.');
        return;
      }
      if (isBinary) return; // listeners are receive-only
      let json: unknown;
      try {
        json = JSON.parse(rawToBuffer(data).toString('utf8'));
      } catch {
        sendError(ws, 'bad_json', 'Message is not valid JSON.');
        return;
      }
      const parsed = listenerCommandSchema.safeParse(json);
      if (!parsed.success) {
        sendError(ws, 'bad_command', 'Invalid listener command.');
        return;
      }
      if (parsed.data.type === 'set-mode') {
        if (!rooms.setListenerMode(code, ws, parsed.data.mode)) {
          sendError(ws, 'not_in_room', 'You are not in this room.');
        }
      } else if (parsed.data.type === 'set-lang') {
        if (!rooms.setListenerLang(code, ws, parsed.data.lang)) {
          sendError(ws, 'not_in_room', 'You are not in this room.');
        }
      } else if (parsed.data.type === 'set-dialect') {
        if (!rooms.setListenerDialect(code, ws, parsed.data.dialect)) {
          sendError(ws, 'not_in_room', 'You are not in this room.');
        }
      } else {
        ws.close(1000, 'leave');
      }
    });
    ws.on('close', () => rooms.onListenerClose(code, connId));
  });

  // Ping/pong so dead mobile connections (sleep, network switch) are reaped.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      try {
        ws.ping();
      } catch {
        ws.terminate();
      }
    }
  }, HEARTBEAT_MS);
  heartbeat.unref?.();

  let closing: Promise<void> | null = null;
  return {
    wss,
    close() {
      if (closing) return closing;
      closing = new Promise<void>((resolve) => {
        clearInterval(heartbeat);
        server.off('upgrade', onUpgrade);
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => resolve());
      });
      return closing;
    },
  };
}
