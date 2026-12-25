import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env';

const FULL = {
  VITE_API_URL: 'https://relay.example.org/',
  VITE_FIREBASE_API_KEY: 'api-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'demo.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'demo',
  VITE_FIREBASE_APP_ID: '1:2:web:3',
};

describe('parseEnv', () => {
  it('accepts an empty environment (same-origin relay, no Firebase)', () => {
    const env = parseEnv({});
    expect(env.apiUrl).toBe('');
    expect(env.apiIssue).toBeNull();
    expect(env.firebase).toBeNull();
    expect(env.firebaseIssue).toBeNull();
    expect(env.dev).toBe(false);
  });

  it('trims a trailing slash from VITE_API_URL', () => {
    expect(parseEnv({ VITE_API_URL: ' https://relay.example.org/// ' }).apiUrl).toBe('https://relay.example.org');
    expect(parseEnv({ VITE_API_URL: 'http://localhost:8080' }).apiUrl).toBe('http://localhost:8080');
  });

  it('flags malformed VITE_API_URL and clears it', () => {
    const notAUrl = parseEnv({ VITE_API_URL: 'not a url' });
    expect(notAUrl.apiUrl).toBe('');
    expect(notAUrl.apiIssue).toBeTruthy();

    const badProtocol = parseEnv({ VITE_API_URL: 'ftp://relay.example.org' });
    expect(badProtocol.apiUrl).toBe('');
    expect(badProtocol.apiIssue).toBeTruthy();
  });

  it('builds the Firebase config when all four keys are present', () => {
    const env = parseEnv(FULL);
    expect(env.firebaseIssue).toBeNull();
    expect(env.firebase).toEqual({
      apiKey: 'api-key',
      authDomain: 'demo.firebaseapp.com',
      projectId: 'demo',
      appId: '1:2:web:3',
    });
    expect(env.apiUrl).toBe('https://relay.example.org');
  });

  it('reports a partial Firebase configuration instead of half-initialising it', () => {
    const env = parseEnv({ VITE_FIREBASE_API_KEY: 'api-key', VITE_FIREBASE_PROJECT_ID: 'demo' });
    expect(env.firebase).toBeNull();
    expect(env.firebaseIssue).toContain('VITE_FIREBASE_AUTH_DOMAIN');
    expect(env.firebaseIssue).toContain('VITE_FIREBASE_APP_ID');
  });

  it('treats whitespace-only values as missing', () => {
    const env = parseEnv({ ...FULL, VITE_FIREBASE_APP_ID: '   ' });
    expect(env.firebase).toBeNull();
    expect(env.firebaseIssue).toContain('VITE_FIREBASE_APP_ID');
  });

  it('passes through the dev flag', () => {
    expect(parseEnv({}, { dev: true }).dev).toBe(true);
  });
});
