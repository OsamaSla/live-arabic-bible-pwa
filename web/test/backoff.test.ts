import { describe, expect, it } from 'vitest';
import { WS_CLOSE } from '@assembly/shared';
import { backoffDelay, classifyClose, FATAL_CLOSE_CODES } from '../src/lib/backoff';

describe('backoffDelay', () => {
  it('uses the lower half of the window when random() is 0', () => {
    expect(backoffDelay(0, { baseMs: 600, maxMs: 8000, random: () => 0 })).toBe(300);
  });

  it('uses the upper end of the window when random() approaches 1', () => {
    expect(backoffDelay(0, { baseMs: 600, maxMs: 8000, random: () => 0.999999 })).toBe(600);
  });

  it('doubles the window on each attempt', () => {
    const opts = { baseMs: 600, maxMs: 8000, random: () => 0.5 };
    expect(backoffDelay(0, opts)).toBe(450);
    expect(backoffDelay(1, opts)).toBe(900);
    expect(backoffDelay(2, opts)).toBe(1800);
    expect(backoffDelay(3, opts)).toBe(3600);
  });

  it('caps the exponential window at maxMs', () => {
    const opts = { baseMs: 600, maxMs: 8000, random: () => 0 };
    expect(backoffDelay(10, opts)).toBe(4000);
    expect(backoffDelay(100, opts)).toBe(4000);
    expect(backoffDelay(4, { baseMs: 600, maxMs: 8000, random: () => 0.999999 })).toBe(8000);
  });

  it('treats negative attempts like attempt 0 and clamps random()', () => {
    expect(backoffDelay(-3, { baseMs: 600, maxMs: 8000, random: () => 0 })).toBe(300);
    expect(backoffDelay(0, { baseMs: 600, maxMs: 8000, random: () => 7 })).toBe(600);
    expect(backoffDelay(0, { baseMs: 600, maxMs: 8000, random: () => -2 })).toBe(300);
  });

  it('stays within the jitter window across many random draws', () => {
    for (let i = 0; i < 200; i++) {
      const attempt = i % 6;
      const window = Math.min(8000, 600 * 2 ** attempt);
      const delay = backoffDelay(attempt, { baseMs: 600, maxMs: 8000, random: Math.random });
      expect(delay).toBeGreaterThanOrEqual(window / 2);
      expect(delay).toBeLessThanOrEqual(window);
    }
  });
});

describe('classifyClose', () => {
  it('treats all protocol rejection codes as fatal', () => {
    expect(classifyClose(WS_CLOSE.REPLACED)).toBe('fatal');
    expect(classifyClose(WS_CLOSE.BAD_REQUEST)).toBe('fatal');
    expect(classifyClose(WS_CLOSE.ROOM_FULL)).toBe('fatal');
    expect(classifyClose(WS_CLOSE.ROOM_NOT_FOUND)).toBe('fatal');
    expect(classifyClose(WS_CLOSE.HOST_AUTH_FAILED)).toBe('fatal');
    expect(classifyClose(WS_CLOSE.ROOM_ENDED)).toBe('fatal');
  });

  it('treats normal closure 1000 as an intentional close', () => {
    expect(classifyClose(1000)).toBe('closed');
  });

  it('retries on abnormal, going-away and rate-limited closures', () => {
    expect(classifyClose(1006)).toBe('retry');
    expect(classifyClose(1001)).toBe('retry');
    expect(classifyClose(1011)).toBe('retry');
    expect(classifyClose(WS_CLOSE.RATE_LIMITED)).toBe('retry');
  });

  it('honours a custom fatal list', () => {
    expect(classifyClose(1001, [1001])).toBe('fatal');
    expect(classifyClose(1000, [1001])).toBe('closed');
    expect(FATAL_CLOSE_CODES).not.toContain(1000);
  });
});
