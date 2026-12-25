import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WS_CLOSE } from '@assembly/shared';
import {
  ReconnectingSocket,
  type RelayConnState,
  type WebSocketLike,
} from '../src/lib/socket';

class FakeSocket implements WebSocketLike {
  binaryType = '';
  readyState = 0;
  bufferedAmount = 0;
  onopen: WebSocketLike['onopen'] = null;
  onclose: WebSocketLike['onclose'] = null;
  onerror: WebSocketLike['onerror'] = null;
  onmessage: WebSocketLike['onmessage'] = null;
  sent: Array<string | ArrayBufferView> = [];
  closed = false;

  /** Test helper: simulate the server accepting the connection. */
  accept(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  /** Test helper: simulate the socket being closed by the network or server. */
  drop(code: number, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  send(data: string | ArrayBufferView): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.({ code: code ?? 1000, reason: reason ?? '' });
  }
}

function setup(opts: { fatalCloseCodes?: readonly number[]; maxBufferedBytes?: number } = {}) {
  const sockets: FakeSocket[] = [];
  const states: Array<{ state: RelayConnState; code?: number }> = [];
  const events: unknown[] = [];
  const audio: Int16Array[] = [];
  let urlCalls = 0;

  const relay = new ReconnectingSocket({
    url: () => `wss://relay.test/ws?n=${++urlCalls}`,
    backoff: { baseMs: 1000, maxMs: 8000, random: () => 0 },
    ...(opts.fatalCloseCodes ? { fatalCloseCodes: opts.fatalCloseCodes } : {}),
    ...(opts.maxBufferedBytes ? { maxBufferedBytes: opts.maxBufferedBytes } : {}),
    socketFactory: (url) => {
      expect(url).toBe(`wss://relay.test/ws?n=${sockets.length + 1}`);
      const ws = new FakeSocket();
      sockets.push(ws);
      return ws;
    },
    onEvent: (ev) => events.push(ev),
    onAudio: (pcm) => audio.push(pcm),
    onStateChange: (state, info) => states.push({ state, ...(info?.closeCode ? { code: info.closeCode } : {}) }),
  });

  return { relay, sockets, states, events, audio };
}

describe('ReconnectingSocket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('connects, parses JSON events and emits audio as Int16Array', () => {
    const { relay, sockets, events, audio, states } = setup();
    relay.connect();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]?.binaryType).toBe('arraybuffer');
    expect(relay.state).toBe('connecting');

    sockets[0]?.accept();
    expect(relay.state).toBe('open');
    expect(states.at(-1)?.state).toBe('open');

    sockets[0]?.onmessage?.({ data: JSON.stringify({ type: 'status', status: 'live' }) });
    sockets[0]?.onmessage?.({ data: 'not json' });
    sockets[0]?.onmessage?.({ data: JSON.stringify({ nope: 1 }) });
    expect(events).toEqual([{ type: 'status', status: 'live' }]);

    const pcm = new Int16Array([100, -100, 32767, -32768]);
    sockets[0]?.onmessage?.({ data: pcm.buffer.slice(0) });
    sockets[0]?.onmessage?.({ data: new Uint8Array(pcm.buffer.slice(0)) });
    sockets[0]?.onmessage?.({ data: new ArrayBuffer(0) });
    expect(audio).toHaveLength(2);
    expect(Array.from(audio[0] ?? [])).toEqual(Array.from(pcm));
    expect(audio[0]).toBeInstanceOf(Int16Array);
    // Outgoing audio uses the same socket helpers.
    expect(relay.sendBinary(new Int16Array([1, 2]))).toBe(true);
    expect(sockets[0]?.sent.at(-1)).toBeInstanceOf(Int16Array);
  });

  it('round-trips host commands as JSON', () => {
    const { relay, sockets } = setup();
    expect(relay.sendJson({ type: 'end-session' })).toBe(false); // not open yet
    relay.connect();
    expect(relay.sendJson({ type: 'end-session' })).toBe(false); // still connecting
    sockets[0]?.accept();
    expect(relay.sendJson({ type: 'update-settings', settings: { sourceLang: 'en', dialect: 'gulf' } })).toBe(true);
    expect(sockets[0]?.sent.at(-1)).toBe(
      JSON.stringify({ type: 'update-settings', settings: { sourceLang: 'en', dialect: 'gulf' } }),
    );
  });

  it('drops outgoing audio when the socket is backpressured', () => {
    const { relay, sockets } = setup({ maxBufferedBytes: 1024 });
    relay.connect();
    sockets[0]?.accept();
    sockets[0]!.bufferedAmount = 2048;
    expect(relay.sendBinary(new Int16Array([1]))).toBe(false);
    sockets[0]!.bufferedAmount = 1024; // threshold itself is allowed
    expect(relay.sendBinary(new Int16Array([1]))).toBe(true);
  });

  it('reconnects with backoff after an abnormal close', () => {
    const { relay, sockets, states } = setup();
    relay.connect();
    sockets[0]?.accept();

    sockets[0]?.drop(1006, 'network');
    expect(relay.state).toBe('reconnecting');
    expect(states.at(-1)).toMatchObject({ state: 'reconnecting', code: 1006 });

    // attempt 0, base 1000, random 0 => 500 ms
    vi.advanceTimersByTime(499);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    expect(relay.state).toBe('reconnecting');

    sockets[1]?.accept();
    expect(relay.state).toBe('open');

    // Backoff resets after a successful open.
    sockets[1]?.drop(1011);
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(3);
  });

  it('backs off exponentially across consecutive failures', () => {
    const { relay, sockets } = setup();
    relay.connect();
    sockets[0]?.drop(1006);
    vi.advanceTimersByTime(500); // attempt 0: 500
    expect(sockets).toHaveLength(2);
    sockets[1]?.drop(1006);
    vi.advanceTimersByTime(999); // attempt 1: 1000
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);
    sockets[2]?.drop(1006);
    vi.advanceTimersByTime(2000); // attempt 2: 2000
    expect(sockets).toHaveLength(4);
  });

  it('stops permanently on fatal close codes', () => {
    const { relay, sockets, states } = setup();
    relay.connect();
    sockets[0]?.accept();
    sockets[0]?.drop(WS_CLOSE.ROOM_FULL, 'room full');

    expect(relay.state).toBe('fatal');
    expect(states.at(-1)).toMatchObject({ state: 'fatal', code: WS_CLOSE.ROOM_FULL });
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(relay.sendJson({ type: 'end-session' })).toBe(false);
  });

  it('treats a 1000 close from the server as closed (no retry)', () => {
    const { relay, sockets } = setup();
    relay.connect();
    sockets[0]?.accept();
    sockets[0]?.drop(1000, 'bye');
    expect(relay.state).toBe('closed');
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });

  it('close() is intentional: no reconnect, no fatal state', () => {
    const { relay, sockets } = setup();
    relay.connect();
    sockets[0]?.accept();
    relay.close();
    expect(relay.state).toBe('closed');
    expect(sockets[0]?.closed).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    // A close callback firing late (e.g. during reconnect wait) must not resurrect it.
    relay.connect();
    sockets[1]?.drop(1006);
    expect(relay.state).toBe('reconnecting');
    relay.close();
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(2);
    expect(relay.state).toBe('closed');
  });

  it('ignores callbacks from a superseded socket', () => {
    const { relay, sockets, events, audio } = setup();
    relay.connect();
    const first = sockets[0]!;
    first.accept();
    // Simulate a stale socket that still holds references.
    relay.close();
    relay.connect();
    const staleOnMessage = first.onmessage;
    const staleOnClose = first.onclose;
    expect(staleOnMessage).toBeNull();
    expect(staleOnClose).toBeNull();
    sockets[1]?.accept();
    staleOnMessage?.({ data: JSON.stringify({ type: 'status', status: 'live' }) });
    staleOnClose?.({ code: 4003, reason: 'stale' });
    expect(events).toHaveLength(0);
    expect(audio).toHaveLength(0);
    expect(relay.state).toBe('open');
  });

  it('connect() is idempotent while already wanted open', () => {
    const { relay, sockets } = setup();
    relay.connect();
    relay.connect();
    expect(sockets).toHaveLength(1);
    sockets[0]?.accept();
    relay.connect();
    expect(sockets).toHaveLength(1);
  });
});
