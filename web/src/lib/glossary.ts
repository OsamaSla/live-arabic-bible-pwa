import { GLOSSARY_LIMITS, type GlossaryEntry } from '@assembly/shared';

/** Collapses whitespace and trims one text field, capped at a max length. */
function tidy(value: string, maxLength: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

/**
 * Normalises a raw glossary list: trims fields, caps lengths, drops blank
 * entries and removes duplicate terms (case-insensitive, first one wins).
 * Safe to call on untrusted input (localStorage, form state, server events).
 */
export function cleanGlossary(entries: readonly unknown[]): GlossaryEntry[] {
  const out: GlossaryEntry[] = [];
  const seen = new Set<string>();
  for (const raw of entries) {
    if (out.length >= GLOSSARY_LIMITS.maxEntries) break;
    if (!raw || typeof raw !== 'object') continue;
    const { term, arabic } = raw as { term?: unknown; arabic?: unknown };
    if (typeof term !== 'string' || typeof arabic !== 'string') continue;
    const cleaned = makeGlossaryEntry(term, arabic);
    if (!cleaned) continue;
    const key = cleaned.term.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/** Builds a valid entry from raw inputs, or null when either side is blank. */
export function makeGlossaryEntry(term: string, arabic: string): GlossaryEntry | null {
  const t = tidy(term, GLOSSARY_LIMITS.maxTermLength);
  const a = tidy(arabic, GLOSSARY_LIMITS.maxArabicLength);
  return t && a ? { term: t, arabic: a } : null;
}

/** True when the term already exists in the list (case-insensitive). */
export function hasGlossaryTerm(entries: readonly GlossaryEntry[], term: string): boolean {
  const key = tidy(term, GLOSSARY_LIMITS.maxTermLength).toLocaleLowerCase();
  if (!key) return false;
  return entries.some((entry) => entry.term.toLocaleLowerCase() === key);
}

/** Parses a glossary persisted in localStorage; never throws. */
export function parseStoredGlossary(raw: string | null): GlossaryEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? cleanGlossary(parsed) : [];
  } catch {
    return [];
  }
}

export function serializeGlossary(entries: readonly GlossaryEntry[]): string {
  return JSON.stringify(cleanGlossary(entries));
}

export function glossaryEquals(a: readonly GlossaryEntry[], b: readonly GlossaryEntry[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((entry, index) => {
    const other = b[index];
    return other !== undefined && entry.term === other.term && entry.arabic === other.arabic;
  });
}
