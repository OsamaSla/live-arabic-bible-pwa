/**
 * Build-time configuration for the web app (Vite inlines VITE_* variables).
 * Parsing is pure so it can be unit-tested without a browser.
 */

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

export interface WebEnv {
  /** Relay base URL ('' = same origin; dev builds fall back to http://localhost:8080). */
  apiUrl: string;
  firebase: FirebaseWebConfig | null;
  /** Human-readable (Arabic) problem when Firebase vars are partially set. */
  firebaseIssue: string | null;
  /** Human-readable (Arabic) problem when VITE_API_URL is malformed. */
  apiIssue: string | null;
  dev: boolean;
}

const FIREBASE_KEYS = [
  ['VITE_FIREBASE_API_KEY', 'apiKey'],
  ['VITE_FIREBASE_AUTH_DOMAIN', 'authDomain'],
  ['VITE_FIREBASE_PROJECT_ID', 'projectId'],
  ['VITE_FIREBASE_APP_ID', 'appId'],
] as const;

function clean(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function parseEnv(
  raw: Record<string, string | undefined>,
  opts: { dev?: boolean } = {},
): WebEnv {
  let apiUrl = clean(raw.VITE_API_URL).replace(/\/+$/, '');
  let apiIssue: string | null = null;
  if (apiUrl) {
    try {
      const parsed = new URL(apiUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('bad protocol');
    } catch {
      apiIssue = 'متغيّر VITE_API_URL ليس عنوانًا صحيحًا. صحّحه في إعدادات البناء.';
      apiUrl = '';
    }
  }

  const values: Record<string, string> = {};
  const missing: string[] = [];
  for (const [envKey, field] of FIREBASE_KEYS) {
    const v = clean(raw[envKey]);
    values[field] = v;
    if (!v) missing.push(envKey);
  }
  const presentCount = FIREBASE_KEYS.length - missing.length;

  let firebase: FirebaseWebConfig | null = null;
  let firebaseIssue: string | null = null;
  if (presentCount === FIREBASE_KEYS.length) {
    firebase = {
      apiKey: values.apiKey ?? '',
      authDomain: values.authDomain ?? '',
      projectId: values.projectId ?? '',
      appId: values.appId ?? '',
    };
  } else if (presentCount > 0) {
    firebaseIssue = `إعدادات Firebase غير مكتملة؛ ينقص: ${missing.join('، ')}. املأ المتغيّرات الأربعة معًا أو اتركها فارغة.`;
  }

  return { apiUrl, firebase, firebaseIssue, apiIssue, dev: opts.dev === true };
}

export const env: WebEnv = parseEnv(
  import.meta.env as unknown as Record<string, string | undefined>,
  { dev: import.meta.env.DEV },
);

/**
 * Base URL used for REST and WebSocket calls. Empty string means same-origin;
 * dev builds default to the local relay so `npm run dev` works with no .env.
 */
export function apiBase(): string {
  if (env.apiUrl) return env.apiUrl;
  return env.dev ? 'http://localhost:8080' : '';
}
