import {
  SOURCE_LANGS,
  TARGET_DIALECTS,
  normalizeRoomCode,
  targetLangDir,
  type CaptionEvent,
  type DialectOption,
  type LanguageOption,
  type SourceLang,
  type TargetDialect,
  type TargetLang,
} from '@assembly/shared';

/** Builds the shareable listener link for a room. */
export function joinUrlFor(code: string, origin?: string): string {
  const base = origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  return `${base.replace(/\/+$/, '')}/join?room=${encodeURIComponent(code)}`;
}

/** Normalises a user-typed room code (same rules as the server). */
export function cleanRoomCodeInput(raw: string): string | null {
  return normalizeRoomCode(raw);
}

export function sourceLangOption(code: SourceLang | string): LanguageOption | undefined {
  return SOURCE_LANGS.find((l) => l.code === code);
}

export function dialectOption(id: TargetDialect | string): DialectOption | undefined {
  return TARGET_DIALECTS.find((d) => d.id === id);
}

export function sourceLangLabel(code: SourceLang | string): string {
  return sourceLangOption(code)?.labelAr ?? 'لغة غير معروفة';
}

export function dialectLabel(id: TargetDialect | string): string {
  return dialectOption(id)?.labelAr ?? 'لهجة غير معروفة';
}

/** Short label for a detected/selected source language code (e.g. "en" -> "الإنجليزية"). */
export function detectedLangLabel(code: string | undefined): string | null {
  if (!code) return null;
  const opt = SOURCE_LANGS.find((l) => l.code === code);
  return opt && opt.code !== 'auto' ? opt.labelAr : null;
}

/**
 * Translation of a caption for the requested target language ('' when unavailable).
 * For Arabic, a listener-chosen dialect variant is preferred and falls back to
 * the default Arabic translation when no variant was produced for that dialect.
 */
export function translationFor(
  caption: Pick<CaptionEvent, 'arabic' | 'translations' | 'arabicVariants'>,
  lang: TargetLang,
  dialect?: TargetDialect,
): string {
  if (lang === 'ar' && dialect) {
    const variant = caption.arabicVariants?.[dialect];
    if (variant) return variant;
  }
  const fromMap = caption.translations?.[lang];
  if (fromMap) return fromMap;
  return lang === 'ar' ? (caption.arabic ?? '') : '';
}

/** Text direction for a target language (Arabic and Hebrew are RTL). */
export function captionDirection(lang: TargetLang): 'rtl' | 'ltr' {
  return targetLangDir(lang);
}

/**
 * Merges caption history (from room-state) with captions already on screen,
 * de-duplicating by id and keeping chronological order. Needed on reconnect,
 * when the server's history may overlap or extend the local list.
 */
export function mergeCaptions(existing: readonly CaptionEvent[], incoming: readonly CaptionEvent[], limit = 60): CaptionEvent[] {
  if (incoming.length === 0) return existing.slice(-limit);
  const byId = new Map<number, CaptionEvent>();
  for (const c of existing) byId.set(c.id, c);
  for (const c of incoming) byId.set(c.id, c);
  return [...byId.values()].sort((a, b) => a.id - b.id).slice(-limit);
}
