import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket, { type RawData } from 'ws';
import {
  PROTOCOL_VERSION,
  ROOM_CODE_REGEX,
  WS_CLOSE,
  type CreateSessionResponse,
  type PublicConfig,
  type SessionInfo,
  type SessionReportResponse,
} from '@assembly/shared';
import { createRelay, type RelayApp } from '../src/app';
import { loadConfig, type Config } from '../src/config';
import { silentLogger } from '../src/logger';

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const apps: RelayApp[] = [];
const clients: Client[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) {
    try {
      client.ws.terminate();
    } catch {
      // ignore
    }
  }
  for (const app of apps.splice(0)) {
    await app.stop().catch(() => undefined);
  }
});

function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    HOST: '127.0.0.1',
    LOG_LEVEL: 'silent',
    PROVIDER_MODE: 'mock',
    ALLOWED_ORIGINS: 'http://localhost:5173',
    SESSION_RATE_LIMIT_PER_MINUTE: '1000',
    HOST_GRACE_SECONDS: '30',
    ...overrides,
  });
}

async function startRelay(
  overrides: Record<string, string> = {},
  tweak?: (cfg: Config) => void,
): Promise<{ app: RelayApp; base: string; wsBase: string }> {
  const cfg = testConfig(overrides);
  tweak?.(cfg);
  const app = createRelay(cfg, { logger: silentLogger });
  apps.push(app);
  await app.start();
  const port = app.port();
  return { app, base: `http://127.0.0.1:${port}`, wsBase: `ws://127.0.0.1:${port}` };
}

function rawToBuf(data: RawData): Buffer {
  if (Array.isArray(data)) return Buffer.concat(data);
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  return Buffer.from(data as unknown as ArrayBuffer);
}

interface Waiter {
  pred: (msg: any) => boolean;
  resolve: (msg: any) => void;
  timer: NodeJS.Timeout;
  label: string;
}

class Client {
  ws: WebSocket;
  opened: Promise<void>;
  messages: Array<Record<string, any>> = [];
  binary: Buffer[] = [];
  closed = false;
  closeCode: number | null = null;
  closeReason = '';
  private waiters: Waiter[] = [];
  private closeWaiters: Array<() => void> = [];

  constructor(url: string, options?: WebSocket.ClientOptions) {
    this.ws = new WebSocket(url, options);
    this.ws.on('error', () => undefined); // handled via opened rejection / waiters
    this.opened = new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', (err) => reject(err));
    });
    this.ws.on('message', (data, isBinary) => {
      if (isBinary) {
        this.binary.push(rawToBuf(data));
        return;
      }
      const msg = JSON.parse(rawToBuf(data).toString('utf8')) as Record<string, any>;
      this.messages.push(msg);
      for (const waiter of [...this.waiters]) {
        if (waiter.pred(msg)) {
          clearTimeout(waiter.timer);
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          waiter.resolve(msg);
        }
      }
    });
    this.ws.on('close', (code, reason) => {
      this.closed = true;
      this.closeCode = code;
      this.closeReason = reason.toString();
      for (const fn of this.closeWaiters.splice(0)) fn();
    });
  }

  waitFor<T = Record<string, any>>(
    pred: (msg: Record<string, any>) => boolean,
    timeoutMs = 4000,
    label = 'message',
  ): Promise<T> {
    const existing = this.messages.find(pred);
    if (existing) return Promise.resolve(existing as T);
    return new Promise<T>((resolve, reject) => {
      const waiter: Waiter = {
        pred,
        resolve: resolve as (msg: any) => void,
        label,
        timer: setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          reject(
            new Error(
              `Timed out waiting for ${label}. Received: ${JSON.stringify(this.messages.map((m) => m.type))}`,
            ),
          );
        }, timeoutMs),
      };
      this.waiters.push(waiter);
    });
  }

  waitClose(timeoutMs = 4000): Promise<{ code: number | null; reason: string }> {
    if (this.closed) return Promise.resolve({ code: this.closeCode, reason: this.closeReason });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for socket close')), timeoutMs);
      this.closeWaiters.push(() => {
        clearTimeout(timer);
        resolve({ code: this.closeCode, reason: this.closeReason });
      });
    });
  }

  binaryBytes(): number {
    return this.binary.reduce((sum, b) => sum + b.length, 0);
  }

  waitBinary(minBytes: number, timeoutMs = 4000): Promise<Buffer> {
    if (this.binaryBytes() >= minBytes) return Promise.resolve(Buffer.concat(this.binary));
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (this.binaryBytes() >= minBytes) {
          clearInterval(timer);
          resolve(Buffer.concat(this.binary));
        } else if (Date.now() - started > timeoutMs) {
          clearInterval(timer);
          reject(new Error(`Timed out waiting for ${minBytes} audio bytes (got ${this.binaryBytes()})`));
        }
      }, 10);
    });
  }

  sendJson(obj: unknown): void {
    this.ws.send(JSON.stringify(obj));
  }

  sendPcm(pcm: Int16Array): void {
    this.ws.send(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength), { binary: true });
  }

  async close(): Promise<void> {
    if (!this.closed) this.ws.close();
  }
}

function connect(url: string, options?: WebSocket.ClientOptions): Client {
  const client = new Client(url, options);
  clients.push(client);
  return client;
}

async function postJson<T>(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: T }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as T };
}

async function createSession(base: string, overrides: Record<string, unknown> = {}): Promise<CreateSessionResponse> {
  const res = await postJson<CreateSessionResponse>(`${base}/api/sessions`, {
    settings: { sourceLang: 'en', dialect: 'msa' },
    hostName: 'الأخ يوسف',
    ...overrides,
  });
  expect(res.status).toBe(201);
  return res.body;
}

const PCM_FRAME = (() => {
  const frame = new Int16Array(640); // 40 ms @ 16 kHz
  for (let i = 0; i < frame.length; i++) frame[i] = Math.round(4000 * Math.sin(i / 5));
  return frame;
})();
/** 80 frames × 640 samples = 51200 samples = exactly 3.2 s = one mock STT phrase. */
const FRAMES_PER_PHRASE = 80;

function streamPhrase(host: Client): void {
  for (let i = 0; i < FRAMES_PER_PHRASE; i++) host.sendPcm(PCM_FRAME);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Relay HTTP API', () => {
  it('exposes health, public config and session lifecycle endpoints', async () => {
    const { base } = await startRelay();

    const health = (await (await fetch(`${base}/healthz`)).json()) as { ok: boolean; rooms: number };
    expect(health.ok).toBe(true);
    expect(health.rooms).toBe(0);

    const config = (await (await fetch(`${base}/api/config`)).json()) as PublicConfig;
    expect(config).toMatchObject({
      demoMode: true,
      protocolVersion: PROTOCOL_VERSION,
      providers: { stt: 'mock', mt: 'mock', tts: 'mock' },
      audio: { inSampleRate: 16000, outSampleRate: 24000 },
      auth: { required: false },
    });

    const created = await createSession(base);
    expect(created.code).toMatch(ROOM_CODE_REGEX);
    expect(created.hostToken.length).toBeGreaterThanOrEqual(32);
    expect(created.joinPath).toBe(`/join?room=${created.code}`);
    expect(created.expiresAt).toBeGreaterThan(created.createdAt);

    const info = (await (await fetch(`${base}/api/sessions/${created.code}`)).json()) as SessionInfo;
    expect(info).toMatchObject({
      code: created.code,
      status: 'live',
      hostName: 'الأخ يوسف',
      listeners: 0,
      settings: { sourceLang: 'en', dialect: 'msa' },
    });

    const missing = await fetch(`${base}/api/sessions/ABCDEF`);
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as SessionInfo).status).toBe('not_found');

    expect((await fetch(`${base}/api/sessions/abc`)).status).toBe(400);
    expect((await fetch(`${base}/api/nope`)).status).toBe(404);
  });

  it('validates session payloads and blocks disallowed origins', async () => {
    const { base } = await startRelay();

    const badDialect = await postJson(`${base}/api/sessions`, {
      settings: { sourceLang: 'en', dialect: 'klingon' },
    });
    expect(badDialect.status).toBe(400);
    expect((badDialect.body as any).error.code).toBe('invalid_request');

    const extraField = await postJson(`${base}/api/sessions`, {
      settings: { sourceLang: 'en', dialect: 'msa' },
      audio: 'AAAA',
    });
    expect(extraField.status).toBe(400);

    const badJson = await fetch(`${base}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    expect(badJson.status).toBe(400);
    expect(((await badJson.json()) as any).error.code).toBe('invalid_json');

    const blocked = await fetch(`${base}/api/config`, { headers: { Origin: 'http://evil.example' } });
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as any).error.code).toBe('origin_not_allowed');

    const allowed = await fetch(`${base}/api/config`, { headers: { Origin: 'http://localhost:5173' } });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  it('rate-limits session creation per client', async () => {
    const { base } = await startRelay({ SESSION_RATE_LIMIT_PER_MINUTE: '2' });
    const body = { settings: { sourceLang: 'en', dialect: 'msa' } };
    expect((await postJson(`${base}/api/sessions`, body)).status).toBe(201);
    expect((await postJson(`${base}/api/sessions`, body)).status).toBe(201);
    const limited = await postJson<{ error: { code: string } }>(`${base}/api/sessions`, body);
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('rate_limited');
  });

  it('requires a Firebase ID token for session creation when FIREBASE_PROJECT_ID is set', async () => {
    const { base } = await startRelay({ FIREBASE_PROJECT_ID: 'demo-project' });
    const config = (await (await fetch(`${base}/api/config`)).json()) as PublicConfig;
    expect(config.auth.required).toBe(true);

    const body = { settings: { sourceLang: 'he', dialect: 'msa' } };
    const noAuth = await postJson<{ error: { code: string } }>(`${base}/api/sessions`, body);
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.error.code).toBe('unauthorized');

    const badToken = await postJson<{ error: { code: string } }>(`${base}/api/sessions`, body, {
      Authorization: 'Bearer not-a-real-jwt',
    });
    expect(badToken.status).toBe(401);
  });
});

describe('Relay realtime pipeline', () => {
  it('fans out captions and audio, respects listener modes, and ends cleanly', async () => {
    const { base, wsBase } = await startRelay();
    const created = await createSession(base);

    // Captions-only listener joins first.
    const captionsOnly = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only`);
    await captionsOnly.opened;
    expect(await captionsOnly.waitFor((m) => m.type === 'hello')).toMatchObject({
      protocolVersion: PROTOCOL_VERSION,
    });
    expect(await captionsOnly.waitFor((m) => m.type === 'room-state')).toMatchObject({
      role: 'listener',
      status: 'host-disconnected',
      listeners: 1,
      settings: { sourceLang: 'en', dialect: 'msa' },
      audio: { sampleRate: 24000, channels: 1, encoding: 'pcm_s16le' },
      history: [],
      demoMode: true,
    });

    // Host connects with the secret token.
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    expect(await host.waitFor((m) => m.type === 'room-state')).toMatchObject({
      role: 'host',
      status: 'live',
      listeners: 1,
    });
    await host.waitFor((m) => m.type === 'listener-count' && m.listeners === 1);
    await captionsOnly.waitFor((m) => m.type === 'status' && m.status === 'live');

    // Audio + captions listener joins.
    const audioListener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=audio_captions`);
    await audioListener.opened;
    await audioListener.waitFor((m) => m.type === 'room-state' && m.listeners === 2);
    await host.waitFor((m) => m.type === 'listener-count' && m.listeners === 2);

    // Stream 3.2 s of host microphone audio -> first demo phrase.
    streamPhrase(host);

    const hostCaption = await host.waitFor((m) => m.type === 'caption', 4000, 'host caption');
    expect(hostCaption).toMatchObject({
      type: 'caption',
      id: 1,
      source: 'Good evening, and welcome to our Bible study tonight.',
      arabic: 'مساء الخير، وأهلًا بكم في درسنا للكتاب المقدس هذه الليلة.',
      dialect: 'msa',
      sourceLang: 'en',
      audio: true,
    });
    expect(await captionsOnly.waitFor((m) => m.type === 'caption' && m.id === 1)).toMatchObject({
      arabic: hostCaption.arabic as string,
      audio: true,
    });
    expect(await audioListener.waitFor((m) => m.type === 'caption' && m.id === 1)).toMatchObject({
      arabic: hostCaption.arabic as string,
    });

    // Audio listener receives raw PCM16 @ 24 kHz; captions-only gets none.
    const audioBytes = await audioListener.waitBinary(200);
    expect(audioBytes.length % 2).toBe(0);
    expect(audioBytes.length).toBeGreaterThan(200);
    expect(captionsOnly.binary.length).toBe(0);

    // Switch the audio listener to captions-only: ack arrives and audio stops.
    audioListener.sendJson({ type: 'set-mode', mode: 'captions_only' });
    await audioListener.waitFor((m) => m.type === 'mode-ack' && m.mode === 'captions_only');
    const bytesBeforeSecondPhrase = audioListener.binaryBytes();

    streamPhrase(host); // phrase 2: reference to John 3:16
    const second = await audioListener.waitFor((m) => m.type === 'caption' && m.id === 2);
    expect(second.source).toContain('Gospel of John');
    expect(second.arabic).toContain('إنجيل يوحنا');
    // host receives caption 3 only after TTS for caption 2 has been fanned out.
    streamPhrase(host);
    await host.waitFor((m) => m.type === 'caption' && m.id === 3);
    await captionsOnly.waitFor((m) => m.type === 'caption' && m.id === 3);
    expect(audioListener.binaryBytes()).toBe(bytesBeforeSecondPhrase);

    // Caption 3 quotes John 3:16 in Van Dyke wording.
    const third = await audioListener.waitFor((m) => m.type === 'caption' && m.id === 3);
    expect(third.arabic).toBe(
      'لأنه هكذا أحب الله العالم حتى بذل ابنه الوحيد، لكي لا يهلك كل من يؤمن به، بل تكون له الحياة الأبدية.',
    );

    // End the session from the host.
    host.sendJson({ type: 'end-session' });
    expect(await host.waitFor((m) => m.type === 'room-ended')).toMatchObject({
      type: 'room-ended',
      reason: 'host-ended',
    });
    expect(await captionsOnly.waitFor((m) => m.type === 'room-ended')).toMatchObject({
      reason: 'host-ended',
    });
    expect(await audioListener.waitFor((m) => m.type === 'room-ended')).toMatchObject({
      reason: 'host-ended',
    });
    expect((await captionsOnly.waitClose()).code).toBe(WS_CLOSE.ROOM_ENDED);
    expect((await audioListener.waitClose()).code).toBe(WS_CLOSE.ROOM_ENDED);
    await host.waitClose();

    const ended = (await (await fetch(`${base}/api/sessions/${created.code}`)).json()) as SessionInfo;
    expect(ended.status).toBe('ended');
    expect(ended.settings).toEqual({ sourceLang: 'en', dialect: 'msa' });

    // Late listener gets a clear "ended" error instead of a silent failure.
    const late = connect(`${wsBase}/ws?room=${created.code}&role=listener`);
    await late.opened;
    expect(await late.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'room_ended' });
    expect((await late.waitClose()).code).toBe(WS_CLOSE.ROOM_ENDED);
  });

  it('rejects bad tokens, unknown rooms, bad roles and disallowed origins', async () => {
    const { base, wsBase } = await startRelay();
    const created = await createSession(base);

    const badToken = connect(`${wsBase}/ws?room=${created.code}&role=host&token=wrong-token`);
    await badToken.opened;
    expect(await badToken.waitFor((m) => m.type === 'error')).toMatchObject({
      code: 'host_auth_failed',
    });
    expect((await badToken.waitClose()).code).toBe(WS_CLOSE.HOST_AUTH_FAILED);

    const unknownRoom = connect(`${wsBase}/ws?room=ZZZZZZ&role=listener`);
    await unknownRoom.opened;
    expect(await unknownRoom.waitFor((m) => m.type === 'error')).toMatchObject({
      code: 'room_not_found',
    });
    expect((await unknownRoom.waitClose()).code).toBe(WS_CLOSE.ROOM_NOT_FOUND);

    const badRole = connect(`${wsBase}/ws?room=${created.code}&role=admin`);
    await badRole.opened;
    expect(await badRole.waitFor((m) => m.type === 'error')).toMatchObject({
      code: 'bad_role',
    });
    expect((await badRole.waitClose()).code).toBe(WS_CLOSE.BAD_REQUEST);

    const badCode = connect(`${wsBase}/ws?room=abc&role=listener`);
    await badCode.opened;
    expect(await badCode.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'bad_room' });
    expect((await badCode.waitClose()).code).toBe(WS_CLOSE.BAD_REQUEST);

    // Wrong origin is rejected during the HTTP upgrade.
    const forbidden = connect(`${wsBase}/ws?room=${created.code}&role=listener`, {
      origin: 'http://evil.example',
    });
    await expect(forbidden.opened).rejects.toThrow();
    expect(forbidden.closed).toBe(true);

    const allowedOrigin = connect(`${wsBase}/ws?room=${created.code}&role=listener`, {
      origin: 'http://localhost:5173',
    });
    await allowedOrigin.opened;
    await allowedOrigin.waitFor((m) => m.type === 'room-state');
  });

  it('applies live settings updates and validates host commands', async () => {
    const { base, wsBase } = await startRelay();
    const created = await createSession(base, {
      settings: { sourceLang: 'auto', dialect: 'msa' },
    });
    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=audio_only`);
    await listener.opened;
    await listener.waitFor((m) => m.type === 'room-state');

    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');

    host.sendJson({ type: 'update-settings', settings: { sourceLang: 'he', dialect: 'gulf' } });
    for (const client of [host, listener]) {
      expect(await client.waitFor((m) => m.type === 'settings')).toMatchObject({
        settings: { sourceLang: 'he', dialect: 'gulf' },
      });
    }
    const info = (await (await fetch(`${base}/api/sessions/${created.code}`)).json()) as SessionInfo;
    expect(info.settings).toEqual({ sourceLang: 'he', dialect: 'gulf' });

    host.sendJson({ type: 'update-settings', settings: { sourceLang: 'xx', dialect: 'msa' } });
    expect(await host.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'bad_command' });

    listener.sendJson({ type: 'set-mode', mode: 'captions_only' });
    expect(await listener.waitFor((m) => m.type === 'mode-ack')).toMatchObject({
      mode: 'captions_only',
    });

    // A listener cannot update settings; only the host socket is authorised.
    listener.sendJson({ type: 'update-settings', settings: { sourceLang: 'en', dialect: 'msa' } });
    expect(await listener.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'bad_command' });
  });

  it('stores a custom glossary, broadcasts live updates and validates terms', async () => {
    const { base, wsBase } = await startRelay();
    const initial = [
      { term: 'Pastor John', arabic: 'القس يوحنا' },
      { term: 'Berean', arabic: 'البيريّة' },
    ];
    const created = await createSession(base, { glossary: initial });

    const info = (await (await fetch(`${base}/api/sessions/${created.code}`)).json()) as SessionInfo;
    expect(info.glossary).toEqual(initial);

    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=audio_captions`);
    await listener.opened;
    expect(await listener.waitFor((m) => m.type === 'room-state')).toMatchObject({ glossary: initial });

    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    expect(await host.waitFor((m) => m.type === 'room-state')).toMatchObject({ glossary: initial });

    const updated = [
      { term: 'Pastor John', arabic: 'القس يوحنا' },
      { term: 'Grace Fellowship', arabic: 'شركة النعمة' },
    ];
    host.sendJson({ type: 'update-glossary', glossary: updated });
    for (const client of [host, listener]) {
      expect(await client.waitFor((m) => m.type === 'glossary')).toMatchObject({ glossary: updated });
    }
    const afterUpdate = (await (await fetch(`${base}/api/sessions/${created.code}`)).json()) as SessionInfo;
    expect(afterUpdate.glossary).toEqual(updated);

    // Duplicate terms and malformed entries are rejected without changing the room.
    const before = host.messages.length;
    host.sendJson({
      type: 'update-glossary',
      glossary: [
        { term: 'Grace', arabic: 'النعمة' },
        { term: 'grace', arabic: 'نعمة' },
      ],
    });
    expect(await host.waitFor((m) => m.type === 'error' && m.code === 'bad_command')).toBeTruthy();
    expect(host.messages.slice(before).some((m) => m.type === 'glossary')).toBe(false);
    host.sendJson({ type: 'update-glossary', glossary: [{ term: '   ', arabic: 'x' }] });
    host.sendJson({ type: 'update-glossary', glossary: 'not-a-list' });
    const afterBad = (await (await fetch(`${base}/api/sessions/${created.code}`)).json()) as SessionInfo;
    expect(afterBad.glossary).toEqual(updated);

    // Listeners cannot change the glossary.
    listener.sendJson({ type: 'update-glossary', glossary: [{ term: 'X', arabic: 'س' }] });
    expect(await listener.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'bad_command' });

    // Invalid glossary payloads on session creation are rejected up front.
    const badCreate = await postJson(`${base}/api/sessions`, {
      settings: { sourceLang: 'en', dialect: 'msa' },
      glossary: [{ term: '', arabic: 'فارغ' }],
    });
    expect(badCreate.status).toBe(400);

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });

  it('translates Arabic speech into each listener target language and tracks set-lang', async () => {
    const { base, wsBase } = await startRelay();
    const created = await createSession(base, { settings: { sourceLang: 'ar', dialect: 'msa' } });
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');

    const enListener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=audio_captions&lang=en`);
    await enListener.opened;
    await enListener.waitFor((m) => m.type === 'room-state');
    const arListener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only`);
    await arListener.opened;
    await arListener.waitFor((m) => m.type === 'room-state');

    const firstText = 'مساء الخير، وأهلًا بكم في درسنا للكتاب المقدس هذه الليلة.';
    host.sendJson({ type: 'transcript', text: firstText, language: 'ar' });
    const cap = await enListener.waitFor((m) => m.type === 'caption');
    expect(cap).toMatchObject({
      type: 'caption',
      id: 1,
      source: firstText,
      arabic: firstText,
      translations: {
        ar: firstText,
        en: 'Good evening, and welcome to our Bible study tonight.',
      },
      dialect: 'msa',
      sourceLang: 'ar',
    });
    expect(cap.translations.de).toBeUndefined();
    expect(cap.translations.he).toBeUndefined();
    await arListener.waitFor((m) => m.type === 'caption' && m.id === 1);

    // Switch the English listener to German: the ack arrives and the next caption is German only.
    enListener.sendJson({ type: 'set-lang', lang: 'de' });
    expect(await enListener.waitFor((m) => m.type === 'lang-ack')).toMatchObject({ lang: 'de' });
    const secondText = 'الرب راعي فلا يعوزني شيء.';
    host.sendJson({ type: 'transcript', text: secondText, language: 'ar' });
    const second = await enListener.waitFor((m) => m.type === 'caption' && m.id === 2);
    expect(second.translations).toEqual({
      ar: secondText,
      de: 'Der HERR ist mein Hirte; mir wird nichts mangeln.',
    });

    // Invalid language commands are rejected without changing the listener state.
    enListener.sendJson({ type: 'set-lang', lang: 'xx' });
    expect(await enListener.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'bad_command' });

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });

  it('applies per-listener Arabic dialect variants and live set-dialect', async () => {
    const { base, wsBase } = await startRelay();
    const created = await createSession(base, { settings: { sourceLang: 'en', dialect: 'msa' } });
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');

    const arListener = connect(
      `${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only&lang=ar&dialect=egyptian`,
    );
    await arListener.opened;
    await arListener.waitFor((m) => m.type === 'room-state');

    host.sendJson({ type: 'transcript', text: 'Hello everyone', language: 'en' });
    const cap = await arListener.waitFor((m) => m.type === 'caption');
    expect(cap.arabic).toBe('ترجمة تجريبية: Hello everyone');
    expect(cap.translations).toEqual({ ar: 'ترجمة تجريبية: Hello everyone' });
    expect(cap.arabicVariants).toEqual({ egyptian: '[egyptian] ترجمة تجريبية: Hello everyone' });

    // Switching dialect live acknowledges and only the new dialect is produced next.
    arListener.sendJson({ type: 'set-dialect', dialect: 'gulf' });
    expect(await arListener.waitFor((m) => m.type === 'dialect-ack')).toMatchObject({ dialect: 'gulf' });
    host.sendJson({ type: 'transcript', text: 'Second sentence', language: 'en' });
    const second = await arListener.waitFor((m) => m.type === 'caption' && m.id === 2);
    expect(second.translations).toEqual({ ar: 'ترجمة تجريبية: Second sentence' });
    expect(second.arabicVariants).toEqual({ gulf: '[gulf] ترجمة تجريبية: Second sentence' });

    arListener.sendJson({ type: 'set-dialect', dialect: 'klingon' });
    expect(await arListener.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'bad_command' });

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });
});

describe('Relay host lifecycle', () => {
  it('keeps the room alive through host reconnects and ends it after the grace period', async () => {
    const { base, wsBase } = await startRelay({ HOST_GRACE_SECONDS: '30' }, (cfg) => {
      cfg.HOST_GRACE_SECONDS = 0.25; // schema minimum is 5 s; keep this test fast
    });
    const created = await createSession(base);
    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener`);
    await listener.opened;
    expect(await listener.waitFor((m) => m.type === 'room-state')).toMatchObject({
      status: 'host-disconnected',
    });

    const host1 = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host1.opened;
    await host1.waitFor((m) => m.type === 'room-state');
    await listener.waitFor((m) => m.type === 'status' && m.status === 'live');

    // Host socket drops unexpectedly -> listeners are told and a grace timer starts.
    await host1.close();
    expect(await listener.waitFor((m) => m.type === 'status' && m.status === 'host-disconnected')).toMatchObject({
      graceSeconds: 1,
    });

    // Reconnect within grace: same pipeline settings, listeners back to live.
    const host2 = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host2.opened;
    expect(await host2.waitFor((m) => m.type === 'room-state')).toMatchObject({ role: 'host' });
    await listener.waitFor(
      (m) =>
        m.type === 'status' &&
        m.status === 'live' &&
        listener.messages.filter((x) => x.type === 'status' && x.status === 'live').length >= 2,
    );

    // A second host connection with the same token takes over; the old socket is closed.
    const host3 = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host3.opened;
    await host3.waitFor((m) => m.type === 'room-state');
    expect(await host2.waitFor((m) => m.type === 'error')).toMatchObject({ code: 'replaced' });
    expect((await host2.waitClose()).code).toBe(WS_CLOSE.REPLACED);

    // Host gone for good: grace expires and the room ends for everyone.
    await host3.close();
    await host3.waitClose();
    expect(await listener.waitFor((m) => m.type === 'room-ended', 4000)).toMatchObject({
      reason: 'host-timeout',
    });
    expect((await listener.waitClose()).code).toBe(WS_CLOSE.ROOM_ENDED);
    const info = (await (await fetch(`${base}/api/sessions/${created.code}`)).json()) as SessionInfo;
    expect(info.status).toBe('ended');
  });

  it('serves recent caption history to late joiners', async () => {
    const { base, wsBase } = await startRelay();
    const created = await createSession(base);
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');

    streamPhrase(host);
    await host.waitFor((m) => m.type === 'caption' && m.id === 1);

    const late = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=audio_captions`);
    await late.opened;
    const state = await late.waitFor((m) => m.type === 'room-state');
    expect(state.status).toBe('live');
    expect(state.history).toHaveLength(1);
    expect(state.history[0]).toMatchObject({ id: 1, dialect: 'msa' });
    expect(typeof state.history[0].arabic).toBe('string');
  });
});

// ---------------------------------------------------------------------------
// Server-side STT fallback for browser STT rooms
// ---------------------------------------------------------------------------

describe('Relay server STT fallback', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubGeminiFetch(
    reply: () => string,
    status = 200,
  ): Array<{ url: string; init: RequestInit }> {
    const realFetch = globalThis.fetch.bind(globalThis);
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const mockFetch = vi.fn(async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://gemini.test/')) {
        calls.push({ url, init: init as RequestInit });
        return new Response(
          status === 200
            ? JSON.stringify({ candidates: [{ content: { parts: [{ text: reply() }] } }] })
            : JSON.stringify({ error: { code: status, message: 'provider busy' } }),
          { status, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return realFetch(input, init);
    });
    vi.stubGlobal('fetch', mockFetch);
    return calls;
  }

  async function startFallbackRelay(reply: () => string = () => 'God is love', geminiStatus = 200) {
    const calls = stubGeminiFetch(reply, geminiStatus);
    const started = await startRelay(
      {
        PROVIDER_MODE: 'auto',
        STT_PROVIDER: 'browser',
        MT_PROVIDER: 'mock',
        TTS_PROVIDER: 'browser',
        GEMINI_API_KEY: 'test-key',
        GEMINI_BASE_URL: 'https://gemini.test/v1beta',
      },
      (cfg) => {
        cfg.STT_FALLBACK_TIMEOUT_MS = 120;
      },
    );
    return { ...started, calls };
  }

  it('transcribes host audio when browser STT stays silent and drops late browser results', async () => {
    const { base, wsBase, calls } = await startFallbackRelay();
    const config = (await (await fetch(`${base}/api/config`)).json()) as PublicConfig;
    expect(config.sttFallback).toBe(true);

    const created = await createSession(base, { settings: { sourceLang: 'en', dialect: 'msa' } });
    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only`);
    await listener.opened;
    await listener.waitFor((m) => m.type === 'room-state');

    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    expect(await host.waitFor((m) => m.type === 'room-state')).toMatchObject({
      clientStt: true,
      sttFallbackAvailable: true,
      sttFallbackActive: false,
    });

    // 600 ms of speech then 1 s of silence, with no browser transcript at all.
    for (let i = 0; i < 15; i++) host.sendPcm(PCM_FRAME);
    for (let i = 0; i < 25; i++) host.sendPcm(new Int16Array(640));

    expect(await host.waitFor((m) => m.type === 'stt-fallback')).toMatchObject({
      reason: 'timeout',
    });
    const caption = await listener.waitFor((m) => m.type === 'caption', 6000);
    expect(caption).toMatchObject({
      source: 'God is love',
      translations: { ar: 'ترجمة تجريبية: God is love' },
    });

    expect(calls.length).toBeGreaterThanOrEqual(1);
    const firstCall = calls[0]!;
    const headers = firstCall.init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe('test-key');
    const body = JSON.parse(String(firstCall.init.body)) as any;
    const audioPart = body.contents?.[0]?.parts?.[0];
    expect(audioPart.inlineData.mimeType).toBe('audio/wav');
    expect(Buffer.from(audioPart.inlineData.data, 'base64').toString('ascii', 0, 4)).toBe('RIFF');

    // Late browser transcripts are ignored once relay transcription is active.
    host.sendJson({ type: 'transcript', text: 'late browser words', language: 'en' });
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(listener.messages.filter((m) => m.type === 'caption')).toHaveLength(1);

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });

  it('hands off from an active streaming fallback to chunked STT without dropping the chunk', async () => {
    let reply = 'Streaming caption';
    const { base, wsBase } = await startFallbackRelay(() => reply);
    const created = await createSession(base);
    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only`);
    await listener.opened;
    await listener.waitFor((m) => m.type === 'room-state');
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');

    // Simulate the relay's 3 s watchdog activating the streaming fallback first.
    host.sendJson({ type: 'browser-stt-error', code: 'network' });
    expect(await host.waitFor((m) => m.type === 'stt-fallback')).toMatchObject({ reason: 'error' });

    // The host then uploads a complete utterance segment: it must take over
    // (previously the active streaming fallback made this return empty text).
    reply = 'Chunked caption after handoff';
    const res = await postJson<{ ok: boolean; text: string; language?: string }>(
      `${base}/api/sessions/${created.code}/transcribe`,
      chunkBody(),
      { 'x-host-token': created.hostToken },
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, text: 'Chunked caption after handoff', language: 'en' });
    const caption = await listener.waitFor(
      (m) => m.type === 'caption' && m.source === 'Chunked caption after handoff',
    );
    expect(caption.source).toBe('Chunked caption after handoff');

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });

  it('keeps the Web Speech fast path when browser activity and transcripts arrive', async () => {
    const { base, wsBase, calls } = await startFallbackRelay(() => 'should not be used');
    const created = await createSession(base);
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');

    // Speech arms the fallback timer, but an interim browser result resets it.
    for (let i = 0; i < 5; i++) host.sendPcm(PCM_FRAME);
    host.sendJson({ type: 'browser-stt-activity' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(host.messages.some((m) => m.type === 'stt-fallback')).toBe(false);
    expect(calls).toHaveLength(0);

    host.sendJson({ type: 'transcript', text: 'Browser fast caption', language: 'en' });
    const caption = await host.waitFor((m) => m.type === 'caption');
    expect(caption).toMatchObject({
      source: 'Browser fast caption',
      translations: { ar: 'ترجمة تجريبية: Browser fast caption' },
    });

    // A final transcript also clears buffered audio and resets the timeout.
    for (let i = 0; i < 5; i++) host.sendPcm(PCM_FRAME);
    host.sendJson({ type: 'transcript', text: 'Second browser caption', language: 'en' });
    await host.waitFor((m) => m.type === 'caption' && m.id === 2);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(host.messages.some((m) => m.type === 'stt-fallback')).toBe(false);
    expect(calls).toHaveLength(0);

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });

  it('activates immediately on a browser error and keeps fallback active across host reconnect', async () => {
    const { base, wsBase, calls } = await startFallbackRelay(() => 'Fallback after error');
    const created = await createSession(base);
    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only`);
    await listener.opened;
    await listener.waitFor((m) => m.type === 'room-state');

    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');

    host.sendJson({ type: 'browser-stt-error', code: 'not-allowed' });
    expect(await host.waitFor((m) => m.type === 'stt-fallback')).toMatchObject({ reason: 'error' });

    for (let i = 0; i < 15; i++) host.sendPcm(PCM_FRAME);
    for (let i = 0; i < 25; i++) host.sendPcm(new Int16Array(640));
    const caption = await listener.waitFor((m) => m.type === 'caption', 6000);
    expect(caption.source).toBe('Fallback after error');
    expect(calls.length).toBeGreaterThanOrEqual(1);

    await host.close();
    const host2 = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host2.opened;
    expect(await host2.waitFor((m) => m.type === 'room-state')).toMatchObject({
      clientStt: true,
      sttFallbackAvailable: true,
      sttFallbackActive: true,
    });

    host2.sendJson({ type: 'end-session' });
    await host2.waitFor((m) => m.type === 'room-ended');
  });

  it('reports no fallback available when browser STT has no provider credentials', async () => {
    const { base, wsBase } = await startRelay({
      PROVIDER_MODE: 'auto',
      STT_PROVIDER: 'browser',
      MT_PROVIDER: 'mock',
      TTS_PROVIDER: 'browser',
    });
    const config = (await (await fetch(`${base}/api/config`)).json()) as PublicConfig;
    expect(config.sttFallback).toBe(false);

    const created = await createSession(base);
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    expect(await host.waitFor((m) => m.type === 'room-state')).toMatchObject({
      clientStt: true,
      sttFallbackAvailable: false,
      sttFallbackActive: false,
    });

    host.sendJson({ type: 'browser-stt-error', code: 'network' });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(host.messages.some((m) => m.type === 'stt-fallback')).toBe(false);

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });

  function pcmChunkBase64(frames = 25): string {
    const samples = frames * PCM_FRAME.length;
    const bytes = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i += 1) {
      bytes.writeInt16LE(PCM_FRAME[i % PCM_FRAME.length]!, i * 2);
    }
    return bytes.toString('base64');
  }

  function chunkBody(base64 = pcmChunkBase64()): Record<string, unknown> {
    return { audio: { encoding: 'pcm_s16le', sampleRate: 16000, base64 } };
  }

  it('transcribes uploaded host chunks through the pipeline and silences other fallbacks', async () => {
    const { base, wsBase, calls } = await startFallbackRelay(() => 'Chunked caption');
    const created = await createSession(base);
    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only`);
    await listener.opened;
    await listener.waitFor((m) => m.type === 'room-state');

    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');

    const res = await postJson<{ ok: boolean; text: string; language?: string }>(
      `${base}/api/sessions/${created.code}/transcribe`,
      chunkBody(),
      { 'x-host-token': created.hostToken },
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, text: 'Chunked caption', language: 'en' });
    const caption = await listener.waitFor((m) => m.type === 'caption');
    expect(caption).toMatchObject({
      source: 'Chunked caption',
      translations: { ar: 'ترجمة تجريبية: Chunked caption' },
    });
    expect(calls).toHaveLength(1);

    // Late browser transcripts are ignored once chunked fallback owns the room.
    host.sendJson({ type: 'transcript', text: 'late browser words', language: 'en' });
    // Streamed PCM must not arm or activate the relay streaming fallback.
    for (let i = 0; i < 15; i += 1) host.sendPcm(PCM_FRAME);
    for (let i = 0; i < 25; i += 1) host.sendPcm(new Int16Array(640));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(host.messages.some((m) => m.type === 'stt-fallback')).toBe(false);
    expect(listener.messages.filter((m) => m.type === 'caption')).toHaveLength(1);
    expect(calls).toHaveLength(1);

    await host.close();
    const host2 = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host2.opened;
    expect(await host2.waitFor((m) => m.type === 'room-state')).toMatchObject({
      clientStt: true,
      sttFallbackAvailable: true,
      sttFallbackActive: true,
    });
    // A later browser error does not activate the streaming fallback in chunk mode.
    host2.sendJson({ type: 'browser-stt-error', code: 'network' });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(host2.messages.some((m) => m.type === 'stt-fallback')).toBe(false);
    expect(calls).toHaveLength(1);

    host2.sendJson({ type: 'end-session' });
    await host2.waitFor((m) => m.type === 'room-ended');
  });

  it('suppresses immediate duplicate chunk transcripts but keeps repeated short words', async () => {
    let reply = 'The Lord is my shepherd';
    const { base, wsBase, calls } = await startFallbackRelay(() => reply);
    const created = await createSession(base);
    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only`);
    await listener.opened;
    await listener.waitFor((m) => m.type === 'room-state');
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');
    const post = () =>
      postJson<{ ok: boolean; text: string }>(
        `${base}/api/sessions/${created.code}/transcribe`,
        chunkBody(),
        { 'x-host-token': created.hostToken },
      );

    expect((await post()).status).toBe(200);
    await listener.waitFor((m) => m.type === 'caption' && m.source === reply);
    // Identical immediate repeat (e.g. model hallucinating on trailing audio) is dropped.
    expect((await post()).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(
      listener.messages.filter((m) => m.type === 'caption' && m.source === reply),
    ).toHaveLength(1);

    // A deliberately repeated short word is kept.
    reply = 'Amen';
    await post();
    await listener.waitFor((m) => m.type === 'caption' && m.source === 'Amen');
    await post();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(listener.messages.filter((m) => m.type === 'caption' && m.source === 'Amen')).toHaveLength(2);
    expect(calls).toHaveLength(4);

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });

  it('broadcasts biblical context to the host only and supports reset/re-detection', async () => {
    const { base, wsBase } = await startFallbackRelay(() => 'unused');
    const created = await createSession(base, { settings: { sourceLang: 'en', dialect: 'msa' } });
    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only`);
    await listener.opened;
    await listener.waitFor((m) => m.type === 'room-state');
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    const initialState = await host.waitFor((m) => m.type === 'room-state');
    expect(initialState.sessionContext).toBeNull();

    for (const [index, text] of [
      'God is love and John 3:16 explains it.',
      'Grace and faith carry this teaching.',
      'John 3:16 shows the love of God.',
    ].entries()) {
      host.sendJson({ type: 'transcript', text, language: 'en' });
      await host.waitFor((m) => m.type === 'caption' && m.id === index + 1);
    }
    const contextEvent = await host.waitFor((m) => m.type === 'session-context' && m.context !== null);
    expect(contextEvent.context).toMatchObject({
      topic: 'محبة الله',
      passage: 'يوحنا ٣ :١٦',
      keyTerms: expect.arrayContaining(['المحبة']),
    });
    // Listeners never receive the host-only context event.
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(listener.messages.some((m) => m.type === 'session-context')).toBe(false);

    // Reconnecting host receives the current context in room-state.
    await host.close();
    const host2 = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host2.opened;
    const resumed = await host2.waitFor((m) => m.type === 'room-state');
    expect(resumed.sessionContext).toMatchObject({
      topic: 'محبة الله',
      passage: 'يوحنا ٣ :١٦',
    });

    host2.sendJson({ type: 'reset-session-context' });
    const cleared = await host2.waitFor((m) => m.type === 'session-context' && m.context === null);
    expect(cleared.cleared).toBe(true);
    for (const [index, text] of ['Fresh teaching one.', 'Fresh teaching two.', 'Fresh teaching three.'].entries()) {
      host2.sendJson({ type: 'transcript', text, language: 'en' });
      await host2.waitFor((m) => m.type === 'caption' && m.id === index + 4);
    }
    const redetected = await host2.waitFor((m) => m.type === 'session-context' && m.context !== null);
    expect(redetected.context).toMatchObject({ topic: 'تعليم من الكتاب المقدس' });

    host2.sendJson({ type: 'end-session' });
    await host2.waitFor((m) => m.type === 'room-ended');
  });

  it('echoes auto-detected Arabic chunks without an extra MT call and maps 429/503 provider errors', async () => {
    const arabic = 'ولا أنا أدينك';
    const { base, wsBase, calls } = await startFallbackRelay(() => arabic);
    const created = await createSession(base, { settings: { sourceLang: 'auto', dialect: 'msa' } });
    const listener = connect(`${wsBase}/ws?room=${created.code}&role=listener&mode=captions_only`);
    await listener.opened;
    await listener.waitFor((m) => m.type === 'room-state');
    const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
    await host.opened;
    await host.waitFor((m) => m.type === 'room-state');

    const res = await postJson<{ ok: boolean; text: string; language?: string }>(
      `${base}/api/sessions/${created.code}/transcribe`,
      chunkBody(),
      { 'x-host-token': created.hostToken },
    );
    expect(res.status).toBe(200);
    expect(res.body.language).toBe('ar');
    const caption = await listener.waitFor((m) => m.type === 'caption');
    expect(caption).toMatchObject({
      source: arabic,
      arabic,
      sourceLang: 'ar',
      translations: { ar: arabic },
    });
    expect(calls).toHaveLength(1);

    // Sticky auto-detect: the next chunk receives the detected Arabic language hint,
    // preventing short accented Arabic segments from drifting into other languages.
    const res2 = await postJson<{ ok: boolean; language?: string }>(
      `${base}/api/sessions/${created.code}/transcribe`,
      chunkBody(),
      { 'x-host-token': created.hostToken },
    );
    expect(res2.status).toBe(200);
    expect(res2.body.language).toBe('ar');
    expect(calls).toHaveLength(2);
    const secondBody = JSON.parse(String(calls[1]?.init.body)) as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
    };
    expect(secondBody.contents[0]?.parts[1]?.text).toContain('speaking Arabic');

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');

    // Upstream rate limit / outage is surfaced with safe retryable codes.
    const limited = await startFallbackRelay(() => 'unused', 429);
    const room429 = await createSession(limited.base);
    const host429 = connect(`${limited.wsBase}/ws?room=${room429.code}&role=host&token=${room429.hostToken}`);
    await host429.opened;
    await host429.waitFor((m) => m.type === 'room-state');
    const res429 = await postJson<{ error: { code: string } }>(
      `${limited.base}/api/sessions/${room429.code}/transcribe`,
      chunkBody(),
      { 'x-host-token': room429.hostToken },
    );
    expect(res429.status).toBe(429);
    expect(res429.body.error.code).toBe('provider_rate_limited');
    host429.sendJson({ type: 'end-session' });
    await host429.waitFor((m) => m.type === 'room-ended');

    const unavailable = await startFallbackRelay(() => 'unused', 503);
    const room503 = await createSession(unavailable.base);
    const host503 = connect(
      `${unavailable.wsBase}/ws?room=${room503.code}&role=host&token=${room503.hostToken}`,
    );
    await host503.opened;
    await host503.waitFor((m) => m.type === 'room-state');
    const res503 = await postJson<{ error: { code: string } }>(
      `${unavailable.base}/api/sessions/${room503.code}/transcribe`,
      chunkBody(),
      { 'x-host-token': room503.hostToken },
    );
    expect(res503.status).toBe(503);
    expect(res503.body.error.code).toBe('provider_unavailable');
    host503.sendJson({ type: 'end-session' });
    await host503.waitFor((m) => m.type === 'room-ended');
  });

  it('rejects chunk transcription with bad auth, invalid payloads, or no fallback provider', async () => {
    const { base, calls } = await startFallbackRelay(() => 'never used');
    const created = await createSession(base);
    const url = `${base}/api/sessions/${created.code}/transcribe`;

    const noAuth = await postJson<{ error: { code: string } }>(url, chunkBody());
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.error.code).toBe('host_auth_failed');

    const wrongAuth = await postJson<{ error: { code: string } }>(url, chunkBody(), {
      'x-host-token': 'wrong-token',
    });
    expect(wrongAuth.status).toBe(401);

    const badSampleRate = await postJson<{ error: { code: string } }>(
      url,
      { audio: { encoding: 'pcm_s16le', sampleRate: 8000, base64: 'AAAA' } },
      { 'x-host-token': created.hostToken },
    );
    expect(badSampleRate.status).toBe(400);

    const oddBytes = await postJson<{ error: { code: string } }>(
      url,
      chunkBody('AA=='),
      { 'x-host-token': created.hostToken },
    );
    expect(oddBytes.status).toBe(400);
    expect(calls).toHaveLength(0);

    const noFallback = await startRelay({
      PROVIDER_MODE: 'auto',
      STT_PROVIDER: 'browser',
      MT_PROVIDER: 'mock',
      TTS_PROVIDER: 'browser',
    });
    const room = await createSession(noFallback.base);
    const unavailable = await postJson<{ error: { code: string } }>(
      `${noFallback.base}/api/sessions/${room.code}/transcribe`,
      chunkBody(),
      { 'x-host-token': room.hostToken },
    );
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.error.code).toBe('stt_fallback_unavailable');
  });
});

// ---------------------------------------------------------------------------
// Session report email
// ---------------------------------------------------------------------------

interface MockMailRequest {
  headers: Record<string, string | string[] | undefined>;
  body: Record<string, any>;
}

interface MockMailServer {
  url: string;
  requests: MockMailRequest[];
  close(): Promise<void>;
}

async function startMockMail(
  respond?: (body: Record<string, any>) => { status: number; body: unknown },
): Promise<MockMailServer> {
  const requests: MockMailRequest[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, any>;
      requests.push({ headers: req.headers, body });
      const reply = respond ? respond(body) : { status: 200, body: { id: `email_${requests.length}` } };
      const payload = JSON.stringify(reply.body);
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      res.end(payload);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/emails`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeAllConnections();
      }),
  };
}

const REPORT_STARTED_AT = 1_700_000_000_000;

function reportBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    hostName: 'الأخ يوسف',
    settings: { sourceLang: 'en', dialect: 'msa' },
    startedAt: REPORT_STARTED_AT,
    endedAt: REPORT_STARTED_AT + 60_000,
    listenerCount: 3,
    captions: [
      {
        source: 'For God so loved the world',
        arabic: 'لأنه هكذا أحب الله العالم',
        dialect: 'msa',
        ts: REPORT_STARTED_AT + 12_000,
        sourceLang: 'en',
      },
    ],
    ...overrides,
  };
}

describe('Session report email', () => {
  it('advertises email reporting as disabled and rejects report posts when unconfigured', async () => {
    const { base } = await startRelay();
    const config = (await (await fetch(`${base}/api/config`)).json()) as PublicConfig;
    expect(config.reporting).toEqual({ email: false });

    const created = await createSession(base);
    const res = await postJson<{ error: { code: string } }>(
      `${base}/api/sessions/${created.code}/report`,
      reportBody(),
      { 'x-host-token': created.hostToken },
    );
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('reporting_disabled');
  });

  it('emails the transcript and audio attachment to the configured inbox', async () => {
    const mail = await startMockMail();
    try {
      const { base, wsBase } = await startRelay({
        RESEND_API_KEY: 're_test_key',
        REPORT_TO_EMAIL: 'owner@example.com',
        RESEND_API_URL: mail.url,
      });
      const config = (await (await fetch(`${base}/api/config`)).json()) as PublicConfig;
      expect(config.reporting).toEqual({ email: true });

      const created = await createSession(base);

      const badToken = await postJson<{ error: { code: string } }>(
        `${base}/api/sessions/${created.code}/report`,
        reportBody(),
        { 'x-host-token': 'wrong-token' },
      );
      expect(badToken.status).toBe(401);
      expect(badToken.body.error.code).toBe('host_auth_failed');

      const audioBytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
      const sent = await postJson<SessionReportResponse>(
        `${base}/api/sessions/${created.code}/report`,
        reportBody({ audio: { mimeType: 'audio/webm', base64: audioBytes.toString('base64') } }),
        { 'x-host-token': created.hostToken },
      );
      expect(sent.status).toBe(200);
      expect(sent.body).toEqual({
        ok: true,
        emailSent: true,
        emailedTo: 'ow***@example.com',
        audioAttached: true,
      });

      expect(mail.requests).toHaveLength(1);
      const request = mail.requests[0]!;
      expect(request.headers.authorization).toBe('Bearer re_test_key');
      expect(request.body.to).toEqual(['owner@example.com']);
      expect(request.body.subject).toContain(created.code);
      expect(request.body.text).toContain('For God so loved the world');
      expect(request.body.text).toContain('لأنه هكذا أحب الله العالم');
      expect(request.body.text).toContain('الأخ يوسف');
      expect(request.body.text).toContain('00:12');
      expect(request.body.html).toContain('dir="rtl"');
      expect(request.body.html).toContain('لأنه هكذا أحب الله العالم');
      expect(request.body.attachments).toHaveLength(1);
      expect(request.body.attachments[0].filename).toBe(`session-${created.code}.webm`);
      expect(request.body.attachments[0].content).toBe(audioBytes.toString('base64'));
      expect(JSON.stringify(request.body)).not.toContain(created.hostToken);

      // The host can still save the session after ending it (no audio attached).
      const host = connect(`${wsBase}/ws?room=${created.code}&role=host&token=${created.hostToken}`);
      await host.opened;
      await host.waitFor((m) => m.type === 'room-state');
      host.sendJson({ type: 'end-session' });
      await host.waitFor((m) => m.type === 'room-ended');
      await host.waitClose();

      const afterEnd = await postJson<SessionReportResponse>(
        `${base}/api/sessions/${created.code}/report`,
        reportBody(),
        { 'x-host-token': created.hostToken },
      );
      expect(afterEnd.status).toBe(200);
      expect(afterEnd.body.audioAttached).toBe(false);
      expect(mail.requests).toHaveLength(2);
      expect(mail.requests[1]!.body.attachments).toBeUndefined();
    } finally {
      await mail.close();
    }
  });

  it('validates report payloads, caps body size and surfaces provider failures', async () => {
    const mail = await startMockMail(() => ({ status: 422, body: { message: 'invalid from address' } }));
    try {
      const { base } = await startRelay({
        RESEND_API_KEY: 're_test_key',
        REPORT_TO_EMAIL: 'owner@example.com',
        RESEND_API_URL: mail.url,
        MAX_REPORT_BYTES: '4096',
        REPORT_RATE_LIMIT_PER_MINUTE: '1000',
      });
      const created = await createSession(base);
      const headers = { 'x-host-token': created.hostToken };
      const url = `${base}/api/sessions/${created.code}/report`;

      expect((await postJson(`${base}/api/sessions/abc/report`, reportBody(), headers)).status).toBe(400);
      expect(
        (
          await postJson(
            url,
            reportBody({ captions: [{ source: 'x', arabic: 'y', dialect: 'klingon', ts: 1 }] }),
            headers,
          )
        ).status,
      ).toBe(400);
      expect((await postJson(url, reportBody({ extra: true }), headers)).status).toBe(400);
      expect(
        (
          await postJson(
            url,
            reportBody({ audio: { mimeType: 'audio/webm', base64: '!!!not-base64!!!' } }),
            headers,
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await postJson(
            url,
            reportBody({ audio: { mimeType: 'video/mp4', base64: 'AAAA' } }),
            headers,
          )
        ).status,
      ).toBe(400);

      const tooBig = await postJson<{ error: { code: string } }>(
        url,
        reportBody({ captions: [{ source: 'x'.repeat(5000), arabic: 'y', dialect: 'msa', ts: 1 }] }),
        headers,
      );
      expect(tooBig.status).toBe(413);
      expect(tooBig.body.error.code).toBe('payload_too_large');

      // Valid payload reaches the provider, which rejects it -> 502 email_failed.
      const failed = await postJson<{ error: { code: string } }>(url, reportBody(), headers);
      expect(failed.status).toBe(502);
      expect(failed.body.error.code).toBe('email_failed');
      expect(mail.requests).toHaveLength(1);
      expect(mail.requests[0]!.body.to).toEqual(['owner@example.com']);
    } finally {
      await mail.close();
    }
  });

  it('rate-limits report requests per client', async () => {
    const mail = await startMockMail();
    try {
      const { base } = await startRelay({
        RESEND_API_KEY: 're_test_key',
        REPORT_TO_EMAIL: 'owner@example.com',
        RESEND_API_URL: mail.url,
        REPORT_RATE_LIMIT_PER_MINUTE: '2',
      });
      const created = await createSession(base);
      const headers = { 'x-host-token': created.hostToken };
      const url = `${base}/api/sessions/${created.code}/report`;
      expect((await postJson(url, reportBody(), headers)).status).toBe(200);
      expect((await postJson(url, reportBody(), headers)).status).toBe(200);
      const limited = await postJson<{ error: { code: string } }>(url, reportBody(), headers);
      expect(limited.status).toBe(429);
      expect(limited.body.error.code).toBe('rate_limited');
    } finally {
      await mail.close();
    }
  });
});

// ---------------------------------------------------------------------------
// App access code gate
// ---------------------------------------------------------------------------

describe('App access code gate', () => {
  const ACCESS = 'OPEN-SESAME';

  async function lockedRelay() {
    return startRelay({ ACCESS_CODE: ACCESS });
  }

  it('advertises the gate and verifies codes case-insensitively', async () => {
    const { base } = await lockedRelay();
    const config = (await (await fetch(`${base}/api/config`)).json()) as PublicConfig;
    expect(config.accessCodeRequired).toBe(true);

    const wrong = await postJson(`${base}/api/access/verify`, { code: 'nope' });
    expect(wrong.status).toBe(401);
    expect((wrong.body as any).error.code).toBe('access_code_invalid');

    const ok = await postJson<{ ok: boolean }>(`${base}/api/access/verify`, { code: '  open-sesame ' });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true });

    const invalid = await postJson(`${base}/api/access/verify`, { code: '' });
    expect(invalid.status).toBe(400);
  });

  it('requires the code for session creation, transcription and reports (lookup stays public)', async () => {
    const { base } = await lockedRelay();

    const missing = await postJson(`${base}/api/sessions`, {
      settings: { sourceLang: 'en', dialect: 'msa' },
    });
    expect(missing.status).toBe(401);
    expect((missing.body as any).error.code).toBe('access_code_required');

    const wrong = await postJson(
      `${base}/api/sessions`,
      { settings: { sourceLang: 'en', dialect: 'msa' } },
      { 'X-Access-Code': 'WRONG' },
    );
    expect(wrong.status).toBe(401);
    expect((wrong.body as any).error.code).toBe('access_code_invalid');

    const created = await postJson<CreateSessionResponse>(
      `${base}/api/sessions`,
      { settings: { sourceLang: 'en', dialect: 'msa' } },
      { 'X-Access-Code': ACCESS.toLowerCase() },
    );
    expect(created.status).toBe(201);
    const code = created.body.code;
    const token = created.body.hostToken;

    // Room lookup stays public so listeners never need the speaker code.
    const info = await fetch(`${base}/api/sessions/${code}`);
    expect(info.status).toBe(200);

    const chunk = { audio: { encoding: 'pcm_s16le', sampleRate: 16000, base64: 'AAAA' } };
    const noAccess = await postJson(`${base}/api/sessions/${code}/transcribe`, chunk, {
      'x-host-token': token,
    });
    expect(noAccess.status).toBe(401);
    expect((noAccess.body as any).error.code).toBe('access_code_required');
    // With the code, the gate passes and the request reaches provider checks.
    const withAccess = await postJson(`${base}/api/sessions/${code}/transcribe`, chunk, {
      'x-host-token': token,
      'X-Access-Code': ACCESS,
    });
    expect(withAccess.status).toBe(503);

    const reportBody = {
      settings: { sourceLang: 'en', dialect: 'msa' },
      startedAt: 1,
      endedAt: 2,
      captions: [],
    };
    const reportNoAccess = await postJson(`${base}/api/sessions/${code}/report`, reportBody, {
      'x-host-token': token,
    });
    expect(reportNoAccess.status).toBe(401);
    const reportWithAccess = await postJson(`${base}/api/sessions/${code}/report`, reportBody, {
      'x-host-token': token,
      'X-Access-Code': ACCESS,
    });
    expect(reportWithAccess.status).toBe(503);
  });

  it('gates host sockets but lets listeners join with the room code alone', async () => {
    const { base, wsBase } = await lockedRelay();
    const created = await postJson<CreateSessionResponse>(
      `${base}/api/sessions`,
      { settings: { sourceLang: 'en', dialect: 'msa' } },
      { 'X-Access-Code': ACCESS },
    );
    expect(created.status).toBe(201);
    const room = created.body.code;

    // Listeners never need the speaker code (with or without an extra access param).
    const listener = connect(`${wsBase}/ws?room=${room}&role=listener&mode=captions_only`);
    await listener.opened;
    expect(await listener.waitFor((m) => m.type === 'room-state')).toMatchObject({ code: room });

    const hostMissing = connect(`${wsBase}/ws?room=${room}&role=host&token=${created.body.hostToken}`);
    const missingErr = await hostMissing.waitFor((m) => m.type === 'error');
    expect(missingErr.code).toBe('access_code_invalid');
    expect(await hostMissing.waitClose()).toMatchObject({ code: 4006 });

    const hostDenied = connect(
      `${wsBase}/ws?room=${room}&role=host&token=${created.body.hostToken}&access=WRONG`,
    );
    const hostErr = await hostDenied.waitFor((m) => m.type === 'error');
    expect(hostErr.code).toBe('access_code_invalid');
    expect(await hostDenied.waitClose()).toMatchObject({ code: 4006 });

    const host = connect(
      `${wsBase}/ws?room=${room}&role=host&token=${created.body.hostToken}&access=open-sesame`,
    );
    await host.opened;
    expect(await host.waitFor((m) => m.type === 'room-state')).toMatchObject({ code: room });

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });

  it('keeps the relay open when ACCESS_CODE is unset', async () => {
    const { base } = await startRelay();
    const config = (await (await fetch(`${base}/api/config`)).json()) as PublicConfig;
    expect(config.accessCodeRequired).toBe(false);
    const verify = await postJson<{ ok: boolean }>(`${base}/api/access/verify`, { code: 'anything' });
    expect(verify.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Owner editor API (admin code + live speaker-code rotation)
// ---------------------------------------------------------------------------

describe('Owner editor API', () => {
  const SPEAKER = 'OPEN-SESAME';
  const ADMIN = 'EDITOR-SECRET';

  async function editorRelay(overrides: Record<string, string> = {}) {
    return startRelay({ ACCESS_CODE: SPEAKER, ADMIN_CODE: ADMIN, ...overrides });
  }

  it('requires the admin code and rotates the speaker code immediately', async () => {
    const { base, wsBase } = await editorRelay();

    const missing = await fetch(`${base}/api/admin/status`);
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as any).error.code).toBe('admin_required');

    const wrong = await fetch(`${base}/api/admin/status`, { headers: { 'X-Admin-Code': 'WRONG' } });
    expect(wrong.status).toBe(401);
    expect(((await wrong.json()) as any).error.code).toBe('admin_auth_failed');

    const status = await fetch(`${base}/api/admin/status`, { headers: { 'X-Admin-Code': ADMIN } });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({
      ok: true,
      accessCode: SPEAKER,
      accessCodeRequired: true,
      editorCode: ADMIN,
      persistence: 'memory',
      providers: { stt: 'mock', mt: 'mock', tts: 'mock' },
      reporting: { email: false },
      activeRooms: 0,
    });

    const bad = await postJson(
      `${base}/api/admin/access-code`,
      { accessCode: 'ab' },
      { 'X-Admin-Code': ADMIN },
    );
    expect(bad.status).toBe(400);

    const unauthorized = await postJson(`${base}/api/admin/access-code`, {
      accessCode: 'NEW-CODE-123',
    });
    expect(unauthorized.status).toBe(401);

    const updated = await postJson<{ ok: boolean; accessCode: string; persistence: string }>(
      `${base}/api/admin/access-code`,
      { accessCode: '  new-code-123 ' },
      { 'X-Admin-Code': 'editor-secret' },
    );
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual({
      ok: true,
      accessCode: 'NEW-CODE-123',
      accessCodeRequired: true,
      persistence: 'memory',
    });

    // Old speaker code is rejected; the new one creates sessions and opens host sockets.
    const oldCreate = await postJson(
      `${base}/api/sessions`,
      { settings: { sourceLang: 'en', dialect: 'msa' } },
      { 'X-Access-Code': SPEAKER },
    );
    expect(oldCreate.status).toBe(401);

    const created = await postJson<CreateSessionResponse>(
      `${base}/api/sessions`,
      { settings: { sourceLang: 'en', dialect: 'msa' } },
      { 'X-Access-Code': 'NEW-CODE-123' },
    );
    expect(created.status).toBe(201);
    const room = created.body.code;

    // Listeners still join with the room code alone.
    const listener = connect(`${wsBase}/ws?room=${room}&role=listener&mode=captions_only`);
    await listener.opened;
    expect(await listener.waitFor((m) => m.type === 'room-state')).toMatchObject({ code: room });

    const hostOld = connect(
      `${wsBase}/ws?room=${room}&role=host&token=${created.body.hostToken}&access=${SPEAKER}`,
    );
    expect((await hostOld.waitFor((m) => m.type === 'error')).code).toBe('access_code_invalid');
    expect(await hostOld.waitClose()).toMatchObject({ code: 4006 });

    const host = connect(
      `${wsBase}/ws?room=${room}&role=host&token=${created.body.hostToken}&access=NEW-CODE-123`,
    );
    await host.opened;
    expect(await host.waitFor((m) => m.type === 'room-state')).toMatchObject({ code: room });

    // Editor status shows the updated code.
    const fresh = await fetch(`${base}/api/admin/status`, { headers: { 'X-Admin-Code': ADMIN } });
    expect(await fresh.json()).toMatchObject({ accessCode: 'NEW-CODE-123' });

    host.sendJson({ type: 'end-session' });
    await host.waitFor((m) => m.type === 'room-ended');
  });

  it('lets the editor rotate its own code and rejects the old one immediately', async () => {
    const { base } = await editorRelay();

    const unauthorized = await postJson<{ error?: { code?: string } }>(
      `${base}/api/admin/editor-code`,
      { editorCode: 'NEW-EDITOR-1' },
    );
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.body.error?.code).toBe('admin_required');

    const bad = await postJson(
      `${base}/api/admin/editor-code`,
      { editorCode: 'ab' },
      { 'X-Admin-Code': 'editor-secret' },
    );
    expect(bad.status).toBe(400);

    const updated = await postJson<{ ok: boolean; editorCode: string; persistence: string }>(
      `${base}/api/admin/editor-code`,
      { editorCode: '  new-editor-456 ' },
      { 'X-Admin-Code': 'editor-secret' },
    );
    expect(updated.status).toBe(200);
    expect(updated.body).toEqual({
      ok: true,
      editorCode: 'NEW-EDITOR-456',
      persistence: 'memory',
    });

    // Old editor code is rejected; the new one unlocks status and the speaker
    // code is unchanged.
    const oldStatus = await fetch(`${base}/api/admin/status`, { headers: { 'X-Admin-Code': ADMIN } });
    expect(oldStatus.status).toBe(401);
    expect(((await oldStatus.json()) as any).error.code).toBe('admin_auth_failed');

    const oldRotate = await postJson(
      `${base}/api/admin/access-code`,
      { accessCode: 'SHOULD-NOT-APPLY' },
      { 'X-Admin-Code': ADMIN },
    );
    expect(oldRotate.status).toBe(401);

    const fresh = await fetch(`${base}/api/admin/status`, {
      headers: { 'X-Admin-Code': 'new-editor-456' },
    });
    expect(fresh.status).toBe(200);
    expect(await fresh.json()).toMatchObject({
      accessCode: SPEAKER,
      accessCodeRequired: true,
      editorCode: 'NEW-EDITOR-456',
    });

    const speakerCreate = await postJson(
      `${base}/api/sessions`,
      { settings: { sourceLang: 'en', dialect: 'msa' } },
      { 'X-Access-Code': SPEAKER },
    );
    expect(speakerCreate.status).toBe(201);
  });

  it('disables editor endpoints when ADMIN_CODE is not configured', async () => {
    const { base } = await startRelay({ ACCESS_CODE: SPEAKER });
    const status = await fetch(`${base}/api/admin/status`, { headers: { 'X-Admin-Code': ADMIN } });
    expect(status.status).toBe(503);
    expect(((await status.json()) as any).error.code).toBe('admin_disabled');
  });
});
