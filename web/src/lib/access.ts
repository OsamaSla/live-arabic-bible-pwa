const STORAGE_KEY = 'assembly.access-code';
const EDITOR_KEY = 'assembly.editor-code';

/** Dispatched when a request/socket is rejected for a missing/invalid access code. */
export const ACCESS_REQUIRED_EVENT = 'assembly:access-required';

let memoryCode: string | null = null;
let memoryEditorCode: string | null = null;

export function normalizeAccessCode(value: string): string {
  return value.trim().toUpperCase();
}

/** Returns the stored access code, or null when the device is locked. */
export function getAccessCode(): string | null {
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored && stored.trim()) return normalizeAccessCode(stored);
    } catch {
      // localStorage unavailable (private mode / blocked): fall back to memory.
    }
  }
  return memoryCode;
}

/** Stores the access code for this device; an empty value clears it. */
export function setAccessCode(value: string): string {
  const code = normalizeAccessCode(value);
  memoryCode = code || null;
  if (typeof window !== 'undefined') {
    try {
      if (code) window.localStorage.setItem(STORAGE_KEY, code);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage failures; memory copy still works for this tab
    }
  }
  return code;
}

export function clearAccessCode(): void {
  setAccessCode('');
}

/** Requests the speaker access gate to lock again (e.g. after the code rotated). */
export function notifyAccessRequired(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ACCESS_REQUIRED_EVENT));
}

/** Editor (owner) credential: kept in sessionStorage only, cleared when the tab closes. */
export function getEditorCode(): string | null {
  if (typeof window !== 'undefined') {
    try {
      const stored = window.sessionStorage.getItem(EDITOR_KEY);
      if (stored && stored.trim()) return normalizeAccessCode(stored);
    } catch {
      // sessionStorage unavailable: use the in-memory copy.
    }
  }
  return memoryEditorCode;
}

export function setEditorCode(value: string): void {
  const code = normalizeAccessCode(value);
  memoryEditorCode = code || null;
  if (typeof window !== 'undefined') {
    try {
      if (code) window.sessionStorage.setItem(EDITOR_KEY, code);
      else window.sessionStorage.removeItem(EDITOR_KEY);
    } catch {
      // ignore storage failures
    }
  }
}

export function clearEditorCode(): void {
  setEditorCode('');
}
