import { afterEach, describe, expect, it, vi } from 'vitest';
import { persistAccessCodeToSecretManager } from '../src/admin/secretManager';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('persistAccessCodeToSecretManager', () => {
  it('reads the metadata token and adds a new secret version', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch = vi.fn(async (input: any, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.includes('metadata.google.internal')) {
        return new Response(JSON.stringify({ access_token: 'meta-token' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ name: 'projects/p/secrets/s/versions/5' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', mockFetch);

    const name = await persistAccessCodeToSecretManager(
      { projectId: 'proj-1', secretName: 'assembly-access-code', timeoutMs: 5000 },
      'NEW-CODE-1',
    );
    expect(name).toBe('projects/p/secrets/s/versions/5');
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    );
    expect((calls[0]!.init?.headers as Record<string, string>)['Metadata-Flavor']).toBe('Google');
    expect(calls[1]!.url).toBe(
      'https://secretmanager.googleapis.com/v1/projects/proj-1/secrets/assembly-access-code:addVersion',
    );
    const headers = calls[1]!.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer meta-token');
    expect(headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(String(calls[1]!.init?.body)) as { payload: { data: string } };
    expect(Buffer.from(body.payload.data, 'base64').toString('utf8')).toBe('NEW-CODE-1');
  });

  it('surfaces Secret Manager failures with the upstream status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: any) => {
        const url = String(input);
        if (url.includes('metadata.google.internal')) {
          return new Response(JSON.stringify({ access_token: 'meta-token' }), { status: 200 });
        }
        return new Response('permission denied', { status: 403 });
      }),
    );
    await expect(
      persistAccessCodeToSecretManager(
        { projectId: 'proj-1', secretName: 'assembly-access-code', timeoutMs: 5000 },
        'NEW-CODE-1',
      ),
    ).rejects.toMatchObject({ name: 'ProviderHttpError', status: 403 });
  });
});
