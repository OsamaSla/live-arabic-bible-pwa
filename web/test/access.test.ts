import { afterEach, describe, expect, it } from 'vitest';
import {
  clearAccessCode,
  clearEditorCode,
  getAccessCode,
  getEditorCode,
  normalizeAccessCode,
  setAccessCode,
  setEditorCode,
} from '../src/lib/access';
import { relayWsUrl } from '../src/lib/api';

afterEach(() => {
  clearAccessCode();
  clearEditorCode();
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

  it('adds the stored access code to host relay WebSocket URLs only', () => {
    setAccessCode('open-sesame');
    const hostUrl = new URL(relayWsUrl({ room: 'ABC234', role: 'host', token: 't' }));
    expect(hostUrl.searchParams.get('access')).toBe('OPEN-SESAME');
    expect(hostUrl.searchParams.get('room')).toBe('ABC234');

    const listenerUrl = new URL(
      relayWsUrl({
        room: 'ABC234',
        role: 'listener',
        mode: 'captions_only',
        lang: 'ar',
        dialect: 'msa',
      }),
    );
    expect(listenerUrl.searchParams.has('access')).toBe(false);

    const explicit = new URL(
      relayWsUrl({ room: 'ABC234', role: 'host', token: 't', access: 'other-code' }),
    );
    expect(explicit.searchParams.get('access')).toBe('other-code');
  });

  it('keeps the editor code separate from the speaker code', () => {
    setAccessCode('speaker-code');
    setEditorCode(' editor-secret ');
    expect(getAccessCode()).toBe('SPEAKER-CODE');
    expect(getEditorCode()).toBe('EDITOR-SECRET');
    clearEditorCode();
    expect(getEditorCode()).toBeNull();
    expect(getAccessCode()).toBe('SPEAKER-CODE');
  });
});
