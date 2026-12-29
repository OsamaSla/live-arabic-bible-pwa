import { timingSafeEqual } from 'node:crypto';

/** Codes are compared trimmed and case-insensitively so typing is forgiving. */
export function normalizeAccessCode(value: string): string {
  return value.trim().toUpperCase();
}

/**
 * Returns true when the access gate is disabled (no configured code) or the
 * provided code matches the configured one. Comparison is constant-time for
 * equal-length values.
 */
export function accessCodeMatches(
  expected: string | undefined,
  provided: string | undefined | null,
): boolean {
  if (!expected) return true;
  if (!provided || !provided.trim()) return false;
  const a = Buffer.from(normalizeAccessCode(expected), 'utf8');
  const b = Buffer.from(normalizeAccessCode(provided), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
