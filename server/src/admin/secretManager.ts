import { assertOk, fetchWithTimeout } from '../providers/http';

export interface SecretManagerConfig {
  projectId: string;
  secretName: string;
  timeoutMs: number;
  /** Overridable for tests; defaults to the GCE metadata server. */
  metadataBaseUrl?: string;
  /** Overridable for tests; defaults to the Secret Manager REST API. */
  apiBaseUrl?: string;
  signal?: AbortSignal;
}

/**
 * Reads the Cloud Run service account token from the GCE metadata server.
 * Works only inside GCP runtimes with a service account attached.
 */
async function metadataAccessToken(cfg: SecretManagerConfig): Promise<string> {
  const base = (cfg.metadataBaseUrl ?? 'http://metadata.google.internal').replace(/\/+$/, '');
  const res = await fetchWithTimeout(
    `${base}/computeMetadata/v1/instance/service-accounts/default/token`,
    { headers: { 'Metadata-Flavor': 'Google' } },
    cfg.timeoutMs,
    cfg.signal,
  );
  await assertOk(res, 'Metadata token');
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error('Metadata server did not return an access token.');
  return body.access_token;
}

/**
 * Adds a new version to a Secret Manager secret that backs a runtime-editable
 * code (the speaker access code or the owner/editor code). Cloud Run mounts
 * `:latest`, so the new code survives restarts/redeploys. Returns the created
 * secret version resource name (if reported by the API).
 */
export async function persistCodeToSecretManager(
  cfg: SecretManagerConfig,
  code: string,
): Promise<string> {
  const token = await metadataAccessToken(cfg);
  const api = (cfg.apiBaseUrl ?? 'https://secretmanager.googleapis.com').replace(/\/+$/, '');
  const url =
    `${api}/v1/projects/${encodeURIComponent(cfg.projectId)}` +
    `/secrets/${encodeURIComponent(cfg.secretName)}:addVersion`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ payload: { data: Buffer.from(code, 'utf8').toString('base64') } }),
    },
    cfg.timeoutMs,
    cfg.signal,
  );
  await assertOk(res, 'Secret Manager addVersion');
  let name = '';
  try {
    const body = (await res.json()) as { name?: string };
    name = body.name ?? '';
  } catch {
    // addVersion normally returns the version resource; absence is non-fatal.
  }
  return name;
}
