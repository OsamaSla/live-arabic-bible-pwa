import { WS_CLOSE } from '@assembly/shared';

export interface BackoffOptions {
  baseMs: number;
  maxMs: number;
  /** Injectable RNG for deterministic tests (must return [0, 1)). */
  random: () => number;
}

export const DEFAULT_BACKOFF: BackoffOptions = {
  baseMs: 600,
  maxMs: 8000,
  random: Math.random,
};

/**
 * Equal-jitter exponential backoff. Attempt 0 waits in [base/2, base], each
 * further attempt doubles the window until maxMs; half of the window is
 * jittered so a crowd of listeners does not reconnect in lockstep.
 */
export function backoffDelay(attempt: number, opts: Partial<BackoffOptions> = {}): number {
  const baseMs = opts.baseMs ?? DEFAULT_BACKOFF.baseMs;
  const maxMs = opts.maxMs ?? DEFAULT_BACKOFF.maxMs;
  const random = opts.random ?? DEFAULT_BACKOFF.random;
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  const half = exp / 2;
  const r = Math.min(1, Math.max(0, random()));
  return Math.round(half + half * r);
}

/** Close codes that must NOT trigger a reconnect. */
export const FATAL_CLOSE_CODES: readonly number[] = [
  WS_CLOSE.BAD_REQUEST,
  WS_CLOSE.ROOM_FULL,
  WS_CLOSE.ROOM_NOT_FOUND,
  WS_CLOSE.HOST_AUTH_FAILED,
  WS_CLOSE.ACCESS_DENIED,
  WS_CLOSE.REPLACED,
  WS_CLOSE.ROOM_ENDED,
];

export type CloseVerdict = 'fatal' | 'closed' | 'retry';

/**
 * Decides what a closed socket means:
 *  - fatal: the server rejected us for a reason a retry cannot fix;
 *  - closed: a normal (1000) closure — treat as intentional;
 *  - retry: network drop / server restart / rate limit — reconnect with backoff.
 */
export function classifyClose(
  code: number,
  fatalCodes: readonly number[] = FATAL_CLOSE_CODES,
): CloseVerdict {
  if (fatalCodes.includes(code)) return 'fatal';
  if (code === 1000) return 'closed';
  return 'retry';
}
