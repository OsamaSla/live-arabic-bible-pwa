/** Formats a UNIX-ms timestamp as Arabic-Indic locale time (e.g. ٨:٤٢ م). */
export function formatClock(ts: number, locale = 'ar'): string {
  try {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(ts));
  } catch {
    return '';
  }
}

/** Formats a duration in seconds as m:ss (Western digits are fine inside badges). */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** Converts Western digits to Arabic-Indic digits for friendly labels (room code stays Latin). */
export function toArabicDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => AR_DIGITS[Number(d)] ?? d);
}

/** Safe localStorage helpers (private mode / quota errors must never break the UI). */
export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}
