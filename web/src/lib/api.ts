import {
  AUDIO_IN_SAMPLE_RATE,
  apiBaseUrl,
  wsUrlFromApiBase,
  type CreateSessionRequest,
  type CreateSessionResponse,
  type ListenerMode,
  type PublicConfig,
  type SessionInfo,
  type SessionReportRequest,
  type SessionReportResponse,
  type TargetDialect,
  type TargetLang,
  type TranscribeChunkRequest,
  type TranscribeChunkResponse,
} from '@assembly/shared';
import { pcm16ToBase64 } from './chunkStt';
import { clearAccessCode, getAccessCode, notifyAccessRequired } from './access';
import { apiBase, env } from '../env';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Absolute REST base (relay URL or current origin). */
export function httpBase(): string {
  if (typeof window === 'undefined') return env.apiUrl;
  return apiBaseUrl(apiBase(), { origin: window.location.origin });
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body) headers['Content-Type'] = 'application/json';
  const accessCode = getAccessCode();
  if (accessCode) headers['X-Access-Code'] = accessCode;
  if (init.headers) Object.assign(headers, init.headers as Record<string, string>);

  let res: Response;
  try {
    res = await fetch(`${httpBase()}${path}`, { ...init, headers });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(0, 'network', 'تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت ثم أعد المحاولة.');
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // Non-JSON body (proxy error page, etc.) — handled by !res.ok below.
  }

  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    const code = err?.code ?? `http_${res.status}`;
    if (res.status === 401 && (code === 'access_code_invalid' || code === 'access_code_required')) {
      clearAccessCode();
      notifyAccessRequired();
    }
    throw new ApiError(res.status, code, err?.message ?? `HTTP ${res.status}`);
  }
  return body as T;
}

/** Checks a candidate access code against the relay (rate-limited server-side). */
export function verifyAccessCode(code: string): Promise<{ ok: boolean }> {
  return request<{ ok: boolean }>('/api/access/verify', {
    method: 'POST',
    body: JSON.stringify({ code }),
    headers: { 'X-Access-Code': code },
  });
}

export interface EditorStatus {
  ok: true;
  accessCode: string | null;
  accessCodeRequired: boolean;
  editorCode: string | null;
  persistence: 'secret-manager' | 'memory';
  providers: { stt: string; mt: string; tts: string };
  demoMode: boolean;
  reporting: { email: boolean };
  limits: { maxListenersPerRoom: number; roomTtlMinutes: number };
  activeRooms: number;
  protocolVersion: number;
}

export interface EditorAccessCodeResult {
  ok: true;
  accessCode: string;
  accessCodeRequired: boolean;
  persistence: 'secret-manager' | 'memory';
}

/** Owner editor: reads status + current speaker code using the editor (admin) code. */
export function fetchEditorStatus(adminCode: string): Promise<EditorStatus> {
  return request<EditorStatus>('/api/admin/status', {
    headers: { 'X-Admin-Code': adminCode },
  });
}

/** Owner editor: replaces the speaker access code (persisted to Secret Manager in production). */
export function updateSpeakerAccessCode(
  adminCode: string,
  accessCode: string,
): Promise<EditorAccessCodeResult> {
  return request<EditorAccessCodeResult>('/api/admin/access-code', {
    method: 'POST',
    body: JSON.stringify({ accessCode }),
    headers: { 'X-Admin-Code': adminCode },
  });
}

export interface EditorCodeResult {
  ok: true;
  editorCode: string;
  persistence: 'secret-manager' | 'memory';
}

/** Owner editor: replaces its own editor (admin) code (persisted to Secret Manager in production). */
export function updateEditorCode(
  adminCode: string,
  editorCode: string,
): Promise<EditorCodeResult> {
  return request<EditorCodeResult>('/api/admin/editor-code', {
    method: 'POST',
    body: JSON.stringify({ editorCode }),
    headers: { 'X-Admin-Code': adminCode },
  });
}

export function fetchPublicConfig(signal?: AbortSignal): Promise<PublicConfig> {
  return request<PublicConfig>('/api/config', signal ? { signal } : {});
}

export function fetchSessionInfo(code: string, signal?: AbortSignal): Promise<SessionInfo> {
  return request<SessionInfo>(`/api/sessions/${encodeURIComponent(code)}`, signal ? { signal } : {});
}

export function createSession(
  body: CreateSessionRequest,
  idToken?: string | null,
): Promise<CreateSessionResponse> {
  return request<CreateSessionResponse>('/api/sessions', {
    method: 'POST',
    body: JSON.stringify(body),
    ...(idToken ? { headers: { Authorization: `Bearer ${idToken}` } } : {}),
  });
}

/** Emails a finished session (transcript + optional audio) to the relay's configured inbox. */
export function sendSessionReport(
  code: string,
  hostToken: string,
  payload: SessionReportRequest,
): Promise<SessionReportResponse> {
  return request<SessionReportResponse>(`/api/sessions/${encodeURIComponent(code)}/report`, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: { 'x-host-token': hostToken },
  });
}

/** Uploads one short PCM16 chunk for relay-side STT (mobile / silent Web Speech fallback). */
export function transcribeSessionChunk(
  code: string,
  hostToken: string,
  pcm: Int16Array,
): Promise<TranscribeChunkResponse> {
  const payload: TranscribeChunkRequest = {
    audio: {
      encoding: 'pcm_s16le',
      sampleRate: AUDIO_IN_SAMPLE_RATE,
      base64: pcm16ToBase64(pcm),
    },
  };
  return request<TranscribeChunkResponse>(`/api/sessions/${encodeURIComponent(code)}/transcribe`, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: { 'x-host-token': hostToken },
  });
}

export interface WsTarget {
  room: string;
  role: 'host' | 'listener';
  token?: string;
  mode?: ListenerMode;
  lang?: TargetLang;
  dialect?: TargetDialect;
  /** Overrides the stored access code (useful for tests). */
  access?: string;
}

/** Builds the relay WebSocket URL for a host or listener. */
export function relayWsUrl(target: WsTarget): string {
  const loc = typeof window === 'undefined' ? { protocol: 'https:', host: 'localhost' } : window.location;
  const url = new URL(wsUrlFromApiBase(apiBase(), loc));
  url.searchParams.set('room', target.room);
  url.searchParams.set('role', target.role);
  if (target.token) url.searchParams.set('token', target.token);
  if (target.mode) url.searchParams.set('mode', target.mode);
  if (target.lang) url.searchParams.set('lang', target.lang);
  if (target.dialect) url.searchParams.set('dialect', target.dialect);
  // The speaker access code applies to host sockets only; listeners connect
  // with the room code alone.
  if (target.role === 'host') {
    const access = target.access ?? getAccessCode();
    if (access) url.searchParams.set('access', access);
  }
  return url.toString();
}
