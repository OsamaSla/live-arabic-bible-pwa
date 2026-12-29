import { afterEach, describe, expect, it } from 'vitest';
import {
  clearAccessCode,
  getAccessCode,
  normalizeAccessCode,
  setAccessCode,
} from '../src/lib/access';
import { relayWsUrl } from '../src/lib/api';

afterEach(() => {
  clearAccessCode();
});

describe('access code storage', () => {
  it('normalizes codes and keeps them for the session', () => {
    expect(normalizeAccessCode('  ab-12 ')).toBe('AB-12');
    expect(getAccessCode()).toBeNull();
    expect(setAccessCode('  open-sesame ')).toBe('OPEN-SESAME');
    expect(getAccessCode()).toBe('OPEN-SESAME');
    clearAccessCode();
    expect(getAccessCode()).toBeNull();
  });

  it('adds the stored access code to relay WebSocket URLs', () => {
    setAccessCode('open-sesame');
    const url = new URL(
      relayWsUrl({
        room: 'ABC234',
        role: 'listener',
        mode: 'captions_only',
        lang: 'ar',
        dialect: 'msa',
      }),
    );
    expect(url.searchParams.get('access')).toBe('OPEN-SESAME');
    expect(url.searchParams.get('room')).toBe('ABC234');

    const explicit = new URL(
      relayWsUrl({ room: 'ABC234', role: 'host', token: 't', access: 'other-code' }),
    );
    expect(explicit.searchParams.get('access')).toBe('other-code');
  });
});
