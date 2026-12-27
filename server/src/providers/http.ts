/** Small HTTP helpers for provider adapters. All keys stay server-side. */

export function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  return new Error(typeof value === 'string' ? value : 'Unknown error');
}

export function abortError(): Error {
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

/** Creates a timeout + optional caller signal without relying on AbortSignal.any. */
export function requestSignal(
  timeoutMs: number,
  outer?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Upstream request timed out after ${timeoutMs} ms`));
  }, timeoutMs);
  timer.unref?.();
  const onAbort = () => controller.abort(outer?.reason ?? abortError());
  if (outer) {
    if (outer.aborted) controller.abort(outer.reason ?? abortError());
    else outer.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    },
  };
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  outer?: AbortSignal,
): Promise<Response> {
  const { signal, cleanup } = requestSignal(timeoutMs, outer);
  try {
    return await fetch(url, { ...init, signal });
  } finally {
    cleanup();
  }
}

/** Upstream provider HTTP failure; status lets callers map 429/5xx safely. */
export class ProviderHttpError extends Error {
  constructor(
    readonly label: string,
    readonly status: number,
    body: string,
  ) {
    super(`${label} failed with HTTP ${status}${body ? `: ${body}` : ''}`);
    this.name = 'ProviderHttpError';
  }
}

export async function assertOk(res: Response, label: string): Promise<void> {
  if (res.ok) return;
  let body = '';
  try {
    body = (await res.text()).slice(0, 300);
  } catch {
    // ignore body read failures
  }
  throw new ProviderHttpError(label, res.status, body);
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}
