import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { ConfigError } from '../config';
import {
  BIBLE_BOOKS,
  BOOK_ALTERNATION,
  findBookByAlias,
  findBookByName,
  type BibleBook,
} from './books';
import bundledData from './van-dyke-verses.json';

/** A Scripture reference detected in the speaker's transcript. */
export interface ScriptureRef {
  bookId: string;
  book: string;
  bookAr: string;
  chapter: number;
  /** Present for verse-level references. */
  verseStart?: number;
  verseEnd?: number;
  kind: 'verse' | 'chapter';
  /** e.g. "John 3:16-18" */
  ref: string;
  /** e.g. "يوحنا ٣:١٦-١٨" */
  refAr: string;
}

export interface VanDykeVerse {
  bookId: string;
  book: string;
  bookAr: string;
  chapter: number;
  verse: number;
  ref: string;
  refAr: string;
  text: string;
}

export interface ScriptureCorpus {
  verses: Map<string, VanDykeVerse>;
  size: number;
  source: string;
}

export interface ScriptureGuidance {
  references: ScriptureRef[];
  verses: VanDykeVerse[];
}

const MAX_CHAPTER = 150;
const MAX_VERSE = 200;

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

export function toArabicDigits(value: number | string): string {
  return String(value).replace(/[0-9]/g, (d) => ARABIC_DIGITS[Number(d)] ?? d);
}

function corpusKey(bookId: string, chapter: number, verse: number): string {
  return `${bookId}:${chapter}:${verse}`;
}

export function verseKey(book: string, chapter: number, verse: number): string {
  const found = findBookByName(book) ?? findBookByAlias(book);
  if (!found) throw new Error(`Unknown Bible book: ${book}`);
  return corpusKey(found.id, chapter, verse);
}

function formatRef(book: BibleBook, chapter: number, verseStart?: number, verseEnd?: number): string {
  const hasVerse = typeof verseStart === 'number';
  const en = hasVerse
    ? `${book.name} ${chapter}:${verseStart}${verseEnd && verseEnd !== verseStart ? `-${verseEnd}` : ''}`
    : `${book.name} ${chapter}`;
  const ar = hasVerse
    ? `${book.refAr} ${toArabicDigits(chapter)}:${toArabicDigits(verseStart!)}${verseEnd && verseEnd !== verseStart ? `-${toArabicDigits(verseEnd)}` : ''}`
    : `${book.refAr} ${toArabicDigits(chapter)}`;
  return `${en}\u0000${ar}`;
}

// ---------------------------------------------------------------------------
// Reference extraction
// ---------------------------------------------------------------------------

const BOOKS = `(?:${BOOK_ALTERNATION})`;

/** "John 3:16", "1 Cor. 13:13", "Johannes 3,16", "Jean 3.16" */
const COLON_RE = new RegExp(
  `\\b(${BOOKS})\\.?\\s+(\\d{1,3})\\s*[:.,]\\s*(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,3}))?(?!\\d)`,
  'gi',
);
/** "John 3 verse 16", "Romans 8 verses 1-4" */
const VERSE_WORD_RE = new RegExp(
  `\\b(${BOOKS})\\.?\\s+(\\d{1,3})\\s*,?\\s*verses?\\s+(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,3}))?(?!\\d)`,
  'gi',
);
/** "John chapter 3", "John chapter 3 verse 16", "John chapter 3, verses 16-18" */
const CHAPTER_WORD_RE = new RegExp(
  `\\b(${BOOKS})\\.?\\s+chapters?\\s+(\\d{1,3})(?:\\s*[,;:]?\\s*verses?\\s+(\\d{1,3})(?:\\s*[-–—]\\s*(\\d{1,3}))?)?(?!\\d)`,
  'gi',
);
/** "Psalm 23", "Römer 8", "Romains 8" — see the capitalisation check in extractReferences(). */
const CHAPTER_ONLY_RE = new RegExp(`\\b(${BOOKS})\\.?\\s+(\\d{1,3})(?!\\s*[:.,]\\s*\\d)(?!\\d)`, 'gi');

interface RawMatch {
  start: number;
  end: number;
  book: BibleBook;
  chapter: number;
  verseStart?: number;
  verseEnd?: number;
}

function parseChapter(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_CHAPTER ? n : null;
}

function parseVerse(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= MAX_VERSE ? n : null;
}

function blank(text: string, spans: Array<{ start: number; end: number }>): string {
  let out = text;
  for (const span of spans) {
    out = out.slice(0, span.start) + ' '.repeat(span.end - span.start) + out.slice(span.end);
  }
  return out;
}

function matchBook(raw: string): BibleBook | undefined {
  return findBookByAlias(raw) ?? BIBLE_BOOKS.find((b) => b.name.toLowerCase() === raw.toLowerCase());
}

/**
 * Extracts Bible references from English (or mixed) transcript text.
 * Supports digits only — spoken-out numbers ("chapter three, verse sixteen")
 * are expected to be normalised to digits by the STT layer.
 */
export function extractReferences(text: string): ScriptureRef[] {
  let working = text;
  const found: Array<{ ref: ScriptureRef; start: number }> = [];

  const push = (m: RawMatch, kind: 'verse' | 'chapter'): void => {
    const book = m.book;
    const [ref, refAr] = formatRef(book, m.chapter, m.verseStart, m.verseEnd).split('\u0000');
    found.push({
      start: m.start,
      ref: {
        bookId: book.id,
        book: book.name,
        bookAr: book.refAr,
        chapter: m.chapter,
        ...(m.verseStart !== undefined ? { verseStart: m.verseStart } : {}),
        ...(m.verseEnd !== undefined ? { verseEnd: m.verseEnd } : {}),
        kind,
        ref: ref!,
        refAr: refAr!,
      },
    });
  };

  const runRegex = (regex: RegExp, allowChapterOnly: boolean): void => {
    const spans: Array<{ start: number; end: number }> = [];
    for (const match of working.matchAll(regex)) {
      const full = match[0];
      const start = match.index ?? 0;
      const end = start + full.length;
      const book = matchBook(match[1] ?? '');
      if (!book) continue;
      const chapter = parseChapter(match[2]);
      if (chapter === null) continue;

      if (allowChapterOnly) {
        // Chapter-only matches ("Psalm 23") must start with a capital letter or a
        // book number so ordinary words like "job 3" or "mark 2" are ignored.
        const firstChar = full.trimStart()[0] ?? '';
        if (!/[A-Z1-3]/.test(firstChar)) continue;
        // The first number is the chapter itself.
        push({ start, end, book, chapter }, 'chapter');
        spans.push({ start, end });
        continue;
      }

      const verseStart = parseVerse(match[3]);
      if (verseStart === null) {
        if (match[3] === undefined) {
          // "Psalm 23" from a chapter/verse regex where no verse was given.
          push({ start, end, book, chapter }, 'chapter');
          spans.push({ start, end });
        }
        continue;
      }
      const verseEndRaw = parseVerse(match[4]);
      const verseEnd =
        verseEndRaw !== null && verseEndRaw >= verseStart && verseEndRaw - verseStart <= 10
          ? verseEndRaw
          : undefined;
      push({ start, end, book, chapter, verseStart, ...(verseEnd ? { verseEnd } : {}) }, 'verse');
      spans.push({ start, end });
    }
    working = blank(working, spans);
  };

  runRegex(COLON_RE, false);
  runRegex(VERSE_WORD_RE, false);
  runRegex(CHAPTER_WORD_RE, false);
  runRegex(CHAPTER_ONLY_RE, true);

  found.sort((a, b) => a.start - b.start);
  return found.map((f) => f.ref);
}

// ---------------------------------------------------------------------------
// Corpus loading
// ---------------------------------------------------------------------------

const verseEntrySchema = z.object({
  book: z.string().min(1),
  chapter: z.number().int().min(1).max(MAX_CHAPTER),
  verse: z.number().int().min(1).max(MAX_VERSE),
  text: z.string().trim().min(1),
});

const corpusFileSchema = z.object({
  translation: z.string().optional(),
  verses: z.array(verseEntrySchema).min(1),
});

function addVerses(target: Map<string, VanDykeVerse>, raw: unknown, sourceLabel: string): void {
  const parsed = corpusFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ConfigError(
      `Invalid Van Dyke scripture data (${sourceLabel}): ${issue?.path.join('.')} ${issue?.message}`,
    );
  }
  for (const entry of parsed.data.verses) {
    const book = findBookByName(entry.book);
    if (!book) {
      throw new ConfigError(
        `Invalid Van Dyke scripture data (${sourceLabel}): unknown book "${entry.book}". Use canonical English names, e.g. "1 Corinthians".`,
      );
    }
    const [ref, refAr] = formatRef(book, entry.chapter, entry.verse).split('\u0000');
    target.set(corpusKey(book.id, entry.chapter, entry.verse), {
      bookId: book.id,
      book: book.name,
      bookAr: book.refAr,
      chapter: entry.chapter,
      verse: entry.verse,
      ref: ref!,
      refAr: refAr!,
      text: entry.text.trim(),
    });
  }
}

/**
 * Loads the bundled starter Van Dyke corpus and, when `customPath` is set,
 * merges a larger JSON dataset ({ verses: [{ book, chapter, verse, text }] })
 * that overrides bundled entries on the same reference.
 */
export function loadScriptureCorpus(customPath?: string): ScriptureCorpus {
  const verses = new Map<string, VanDykeVerse>();
  addVerses(verses, bundledData, 'bundled');
  let source = 'bundled';

  if (customPath) {
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(customPath, 'utf8'));
    } catch (err) {
      throw new ConfigError(
        `Could not read VAN_DYKE_DATA_PATH "${customPath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    addVerses(verses, raw, customPath);
    source = `bundled+${customPath}`;
  }
  return { verses, size: verses.size, source };
}

// ---------------------------------------------------------------------------
// Guidance for the translator
// ---------------------------------------------------------------------------

export function versesForReferences(
  refs: ScriptureRef[],
  corpus: ScriptureCorpus,
  maxVerses = 6,
): VanDykeVerse[] {
  const out: VanDykeVerse[] = [];
  const seen = new Set<string>();

  for (const ref of refs) {
    if (out.length >= maxVerses) break;
    if (ref.kind === 'verse' && ref.verseStart !== undefined) {
      const end = Math.min(ref.verseEnd ?? ref.verseStart, ref.verseStart + 4);
      for (let v = ref.verseStart; v <= end && out.length < maxVerses; v++) {
        const key = corpusKey(ref.bookId, ref.chapter, v);
        const hit = corpus.verses.get(key);
        if (hit && !seen.has(key)) {
          seen.add(key);
          out.push(hit);
        }
      }
    } else {
      const chapterVerses = [...corpus.verses.values()]
        .filter((v) => v.bookId === ref.bookId && v.chapter === ref.chapter)
        .sort((a, b) => a.verse - b.verse);
      for (const hit of chapterVerses) {
        if (out.length >= maxVerses) break;
        const key = corpusKey(hit.bookId, hit.chapter, hit.verse);
        if (!seen.has(key)) {
          seen.add(key);
          out.push(hit);
        }
      }
    }
  }
  return out;
}

/**
 * Detects Scripture references across the given texts (newest utterance plus
 * recent context) and returns unique references plus matching Van Dyke verses.
 */
export function buildScriptureGuidance(
  texts: string[],
  corpus: ScriptureCorpus,
  maxVerses = 6,
): ScriptureGuidance {
  const references: ScriptureRef[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const ref of extractReferences(text)) {
      const key = `${ref.bookId}:${ref.chapter}:${ref.verseStart ?? ''}:${ref.verseEnd ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      references.push(ref);
    }
  }
  return { references, verses: versesForReferences(references, corpus, maxVerses) };
}
