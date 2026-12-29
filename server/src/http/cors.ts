import type { IncomingMessage, ServerResponse } from 'node:http';

/** Normalizes an origin for comparison (browsers serialize scheme/host lowercase, no trailing slash). */
function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '').toLowerCase();
}

/** Returns true when the origin may call the API (non-browser clients send no Origin). */
export function isOriginAllowed(origin: string | undefined, allowed: string[]): boolean {
  if (!origin) return true;
  if (allowed.some((item) => normalizeOrigin(item) === '*')) return true;
  const normalized = normalizeOrigin(origin);
  return allowed.some((item) => normalizeOrigin(item) === normalized);
}

/** Adds CORS headers when the request origin is allowed. */
export function applyCors(req: IncomingMessage, res: ServerResponse, allowed: string[]): void {
  const origin = req.headers.origin;
  if (!origin || !isOriginAllowed(origin, allowed)) return;
  const allowAny = allowed.some((item) => normalizeOrigin(item) === '*');
  res.setHeader('Access-Control-Allow-Origin', allowAny ? '*' : origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, X-Access-Code, X-Admin-Code, X-Host-Token',
  );
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '600');
}
