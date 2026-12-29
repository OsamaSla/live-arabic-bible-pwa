import { useEffect, useRef, useState } from 'react';
import type { ServerEvent } from '@assembly/shared';
import {
  ReconnectingSocket,
  type RelayConnState,
  type RelayStateInfo,
} from '../lib/socket';
import { clearAccessCode, notifyAccessRequired } from '../lib/access';

export interface UseRelayOptions {
  enabled: boolean;
  /** WebSocket URL; queried before every (re)connect. Null disables the socket. */
  url: string | null;
  onOpen?: (socket: ReconnectingSocket) => void;
  onEvent?: (event: ServerEvent, socket: ReconnectingSocket) => void;
  onAudio?: (pcm: Int16Array) => void;
  onState?: (state: RelayConnState, info: RelayStateInfo | undefined, socket: ReconnectingSocket) => void;
}

export interface UseRelayResult {
  state: RelayConnState;
  info: RelayStateInfo | null;
  socket: ReconnectingSocket | null;
}

/**
 * Owns a ReconnectingSocket for the lifetime of `enabled && url`. Callbacks are
 * read from a ref, so callers can pass fresh closures without reconnecting.
 * Disabling the hook (or unmounting) closes the socket silently.
 */
export function useRelay(opts: UseRelayOptions): UseRelayResult {
  const { enabled, url } = opts;

  const handlers = useRef(opts);
  useEffect(() => {
    handlers.current = opts;
  });

  const [state, setState] = useState<RelayConnState>('idle');
  const [info, setInfo] = useState<RelayStateInfo | null>(null);
  const [socket, setSocket] = useState<ReconnectingSocket | null>(null);

  useEffect(() => {
    if (!enabled || !url) {
      setSocket(null);
      setState('idle');
      setInfo(null);
      return;
    }
    let disposed = false;
    const s: ReconnectingSocket = new ReconnectingSocket({
      url: () => url,
      onOpen: () => {
        if (!disposed) handlers.current.onOpen?.(s);
      },
      onEvent: (event) => {
        if (!disposed) handlers.current.onEvent?.(event, s);
      },
      onAudio: (pcm) => {
        if (!disposed) handlers.current.onAudio?.(pcm);
      },
      onStateChange: (nextState, nextInfo) => {
        if (disposed) return;
        setState(nextState);
        setInfo(nextInfo ?? null);
        if (nextState === 'fatal' && nextInfo?.reason === 'access_code_invalid') {
          clearAccessCode();
          notifyAccessRequired();
        }
        handlers.current.onState?.(nextState, nextInfo, s);
      },
    });
    setSocket(s);
    setState('connecting');
    setInfo(null);
    s.connect();
    return () => {
      disposed = true;
      s.close();
      setSocket(null);
    };
  }, [enabled, url]);

  return { state, info, socket };
}
