const AR_DIGIT = /[٠-٩]/;
const VERSE_REF = /([٠-٩0-9]+)\s*[:：]\s*([٠-٩0-9]+)/g;

/**
 * Formats chapter:verse references so they read chapter-first in the target
 * text direction. In RTL text (Arabic/Hebrew) the bidi algorithm orders a
 * "chapter:verse" run left-to-right, so an Arabic reader scans the verse
 * number first ("١٦:٣" = chapter 16 verse 3). Adding one space after the
 * chapter number makes the chapter sit on the right, next to the preceding
 * word: يوحنا ٣ :١٦ reads "chapter 3, verse 16" right-to-left.
 *
 * Arabic-Indic digit references always use the RTL format; Latin-digit
 * references follow the `rtl` flag of the surrounding text.
 */
export function formatVerseRefs(text: string, rtl: boolean): string {
  return text.replace(VERSE_REF, (_match, chapter: string, verse: string) => {
    const isRtl = rtl || AR_DIGIT.test(chapter) || AR_DIGIT.test(verse);
    return isRtl ? `${chapter} :${verse}` : `${chapter}:${verse}`;
  });
}

export interface TextSegment {
  text: string;
  /** True for a chapter:verse reference. */
  ref?: boolean;
}

/**
 * Splits text into plain runs and normalized chapter:verse references.
 * `rtl` selects the RTL-friendly reference format (see formatVerseRefs).
 */
export function splitVerseRefs(text: string, rtl = true): TextSegment[] {
  const out: TextSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(VERSE_REF)) {
    const index = match.index ?? 0;
    if (index > last) out.push({ text: text.slice(last, index) });
    out.push({ text: formatVerseRefs(match[0], rtl), ref: true });
    last = index + match[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Plain-text normalizer (defaults to RTL-friendly references). */
export function normalizeVerseRefs(text: string, rtl = true): string {
  return formatVerseRefs(text, rtl);
}
