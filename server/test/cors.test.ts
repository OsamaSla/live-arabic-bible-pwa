import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { isOriginAllowed } from '../src/http/cors';

describe('isOriginAllowed', () => {
  it('matches origins case-insensitively', () => {
    expect(isOriginAllowed('https://osamasla.github.io', ['https://OsamaSla.github.io'])).toBe(true);
    expect(isOriginAllowed('https://OsamaSla.github.io', ['https://osamasla.github.io'])).toBe(true);
  });

  it('ignores a trailing slash on configured origins', () => {
    expect(isOriginAllowed('https://osamasla.github.io', ['https://osamasla.github.io/'])).toBe(true);
  });

  it('rejects unknown origins', () => {
    expect(isOriginAllowed('https://evil.example', ['https://osamasla.github.io'])).toBe(false);
  });

  it('allows any origin when configured with *', () => {
    expect(isOriginAllowed('https://anything.example', ['*'])).toBe(true);
  });
});

describe('ALLOWED_ORIGINS config normalization', () => {
  it('lowercases and strips trailing slashes so browser origins match', () => {
    const cfg = loadConfig({ ALLOWED_ORIGINS: ' https://OsamaSla.github.io/ , http://LocalHost:5173 ' });
    expect(cfg.allowedOrigins).toEqual(['https://osamasla.github.io', 'http://localhost:5173']);
    expect(isOriginAllowed('https://osamasla.github.io', cfg.allowedOrigins)).toBe(true);
  });
});
