import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearAccessCode,
  clearEditorCode,
  getAccessCode,
  getEditorCode,
  normalizeAccessCode,
  setAccessCode,
  setEditorCode,
} from '../src/lib/access';
import { relayWsUrl, updateEditorCode } from '../src/lib/api';

afterEach(() => {
  clearAccessCode();
  clearEditorCode();
  vi.unstubAllGlobals();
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

  it('rotates the editor code using the current editor header', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return new Response(
          JSON.stringify({ ok: true, editorCode: 'NEW-EDITOR-456', persistence: 'memory' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const result = await updateEditorCode('editor-secret', 'new-editor-456');
    expect(result).toEqual({ ok: true, editorCode: 'NEW-EDITOR-456', persistence: 'memory' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/api/admin/editor-code');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    expect(headers['X-Admin-Code']).toBe('editor-secret');
    expect(headers['X-Access-Code']).toBeUndefined();
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ editorCode: 'new-editor-456' });
  });
});
