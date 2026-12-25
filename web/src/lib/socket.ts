import type { HostCommand, ListenerCommand, ServerEvent } from '@assembly/shared';
import {
  FATAL_CLOSE_CODES,
  backoffDelay,
  classifyClose,
  type BackoffOptions,
} from './backoff';

export type RelayConnState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'fatal';

export interface RelayStateInfo {
  closeCode?: number;
  reason?: string;
  retryInMs?: number;
}

/** Minimal structural WebSocket surface so tests can inject a fake. */
export interface WebSocketLike {
  binaryType: string;
  readonly readyState: number;
  readonly bufferedAmount: number;
  onopen: ((ev?: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string; wasClean?: boolean }) => void) | null;
  onerror: ((ev?: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: string | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}

export interface ReconnectingSocketOptions {
  /** Called before every connection attempt (host token / mode can change). */
  url: () => string;
  onOpen?: () => void;
  onEvent?: (event: ServerEvent) => void;
  onAudio?: (pcm: Int16Array) => void;
  onStateChange?: (state: RelayConnState, info?: RelayStateInfo) => void;
  fatalCloseCodes?: readonly number[];
  backoff?: Partial<BackoffOptions>;
  /** Outgoing host audio is dropped while this many bytes are already queued. */
  maxBufferedBytes?: number;
  /** Injectable for tests. */
  socketFactory?: (url: string) => WebSocketLike;
}

const WS_OPEN = 1;
const DEFAULT_MAX_BUFFERED = 256 * 1024;

function defaultFactory(url: string): WebSocketLike {
  return new WebSocket(url) as unknown as WebSocketLike;
}

/**
 * WebSocket wrapper with automatic reconnect (equal-jitter exponential
 * backoff), fatal-vs-retry close classification and raw PCM helpers for
 * the relay protocol.
 */
export class ReconnectingSocket {
  private ws: WebSocketLike | null = null;
  private wantOpen = false;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private _state: RelayConnState = 'idle';
  private readonly fatal: readonly number[];
  private readonly maxBuffered: number;
  private readonly factory: (url: string) => WebSocketLike;

  constructor(private readonly opts: ReconnectingSocketOptions) {
    this.fatal = opts.fatalCloseCodes ?? FATAL_CLOSE_CODES;
    this.maxBuffered = opts.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED;
    this.factory = opts.socketFactory ?? defaultFactory;
  }

  get state(): RelayConnState {
    return this._state;
  }

  /** Start connecting (idempotent while already wanted open). */
  connect(): void {
    if (this.wantOpen) return;
    this.wantOpen = true;
    this.attempt = 0;
    this.open(true);
  }

  /** Intentional close: no reconnect, no further callbacks except the state change. */
  close(): void {
    this.wantOpen = false;
    this.clearTimer();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      this.detach(ws);
      try {
        ws.close(1000, 'client');
      } catch {
        // socket already closed
      }
    }
    this.setState('closed');
  }

  sendJson(cmd: HostCommand | ListenerCommand): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WS_OPEN) return false;
    try {
      ws.send(JSON.stringify(cmd));
      return true;
    } catch {
      return false;
    }
  }

  /** Sends a PCM16 frame; returns false when offline or backpressured. */
  sendBinary(pcm: Int16Array): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WS_OPEN) return false;
    if (ws.bufferedAmount > this.maxBuffered) return false;
    try {
      ws.send(pcm);
      return true;
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------- internals

  private open(initial: boolean): void {
    if (!this.wantOpen) return;
    this.clearTimer();
    const previous = this.ws;
    if (previous) {
      this.detach(previous);
      try {
        previous.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    if (initial) this.setState('connecting');

    let ws: WebSocketLike;
    try {
      ws = this.factory(this.opts.url());
    } catch (err) {
      this.scheduleRetry(undefined, err instanceof Error ? err.message : 'constructor failed');
      return;
    }
    this.ws = ws;
    try {
      ws.binaryType = 'arraybuffer';
    } catch {
      // ignore
    }

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.setState('open');
      this.opts.onOpen?.();
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.handleData(ev.data, ws);
    };

    ws.onerror = () => {
      // Close (or a failed handshake) always follows; reconnect is decided there.
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.detach(ws);
      this.handleClose(ev.code ?? 1006, ev.reason ?? '');
    };
  }

  private handleClose(code: number, reason: string): void {
    if (!this.wantOpen) {
      this.setState('closed', { closeCode: code, reason });
      return;
    }
    const verdict = classifyClose(code, this.fatal);
    if (verdict === 'fatal') {
      this.wantOpen = false;
      this.setState('fatal', { closeCode: code, reason });
      return;
    }
    if (verdict === 'closed') {
      this.wantOpen = false;
      this.setState('closed', { closeCode: code, reason });
      return;
    }
    this.scheduleRetry(code, reason);
  }

  private scheduleRetry(closeCode: number | undefined, reason: string): void {
    if (!this.wantOpen) return;
    const delay = backoffDelay(this.attempt, this.opts.backoff);
    this.attempt += 1;
    this.setState('reconnecting', {
      ...(closeCode !== undefined ? { closeCode } : {}),
      ...(reason ? { reason } : {}),
      retryInMs: delay,
    });
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.wantOpen) this.open(false);
    }, delay);
  }

  private handleData(data: unknown, ws: WebSocketLike): void {
    if (typeof data === 'string') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      if (parsed && typeof parsed === 'object' && typeof (parsed as { type?: unknown }).type === 'string') {
        this.opts.onEvent?.(parsed as ServerEvent);
      }
      return;
    }
    if (data instanceof ArrayBuffer) {
      this.emitAudio(new Uint8Array(data));
      return;
    }
    if (ArrayBuffer.isView(data)) {
      this.emitAudio(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      return;
    }
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      void data
        .arrayBuffer()
        .then((buf) => {
          if (this.ws === ws) this.emitAudio(new Uint8Array(buf));
        })
        .catch(() => undefined);
    }
  }

  private emitAudio(bytes: Uint8Array): void {
    const samples = bytes.byteLength >> 1;
    if (samples === 0) return;
    // Copy into an aligned buffer so Int16Array is safe regardless of transport offset.
    const aligned = new Uint8Array(samples * 2);
    aligned.set(bytes.subarray(0, samples * 2));
    this.opts.onAudio?.(new Int16Array(aligned.buffer));
  }

  private detach(ws: WebSocketLike): void {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private setState(state: RelayConnState, info?: RelayStateInfo): void {
    this._state = state;
    this.opts.onStateChange?.(state, info);
  }
}
