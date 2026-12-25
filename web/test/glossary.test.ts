import { describe, expect, it } from 'vitest';
import { GLOSSARY_LIMITS } from '@assembly/shared';
import {
  cleanGlossary,
  glossaryEquals,
  hasGlossaryTerm,
  makeGlossaryEntry,
  parseStoredGlossary,
  serializeGlossary,
} from '../src/lib/glossary';

describe('custom glossary helpers', () => {
  it('cleans entries: trims, collapses spaces, caps lengths and drops blanks', () => {
    const longTerm = 'a'.repeat(GLOSSARY_LIMITS.maxTermLength + 20);
    const longArabic = 'ع'.repeat(GLOSSARY_LIMITS.maxArabicLength + 10);
    expect(
      cleanGlossary([
        { term: '  Pastor   John ', arabic: '  القس\nيوحنا ' },
        { term: '', arabic: 'فارغ' },
        { term: 'بلا ترجمة', arabic: '   ' },
        { term: 42, arabic: 'رقم' },
        null,
        { term: longTerm, arabic: longArabic },
      ]),
    ).toEqual([
      { term: 'Pastor John', arabic: 'القس يوحنا' },
      {
        term: longTerm.slice(0, GLOSSARY_LIMITS.maxTermLength),
        arabic: longArabic.slice(0, GLOSSARY_LIMITS.maxArabicLength),
      },
    ]);
  });

  it('deduplicates terms case-insensitively (first wins) and caps the list size', () => {
    expect(
      cleanGlossary([
        { term: 'Berean', arabic: 'البيريّة' },
        { term: 'berean', arabic: 'بيري' },
        { term: 'Grace', arabic: 'النعمة' },
      ]),
    ).toEqual([
      { term: 'Berean', arabic: 'البيريّة' },
      { term: 'Grace', arabic: 'النعمة' },
    ]);

    const many = Array.from({ length: GLOSSARY_LIMITS.maxEntries + 5 }, (_, i) => ({
      term: `term-${i}`,
      arabic: `مصطلح-${i}`,
    }));
    expect(cleanGlossary(many)).toHaveLength(GLOSSARY_LIMITS.maxEntries);
  });

  it('parses and serialises stored glossaries without throwing on garbage', () => {
    expect(parseStoredGlossary(null)).toEqual([]);
    expect(parseStoredGlossary('{not json')).toEqual([]);
    expect(parseStoredGlossary('{"term":"x"}')).toEqual([]);

    const stored = serializeGlossary([
      { term: '  Grace ', arabic: ' النعمة ' },
      { term: 'grace', arabic: 'مكرر' },
    ]);
    expect(stored).toBe('[{"term":"Grace","arabic":"النعمة"}]');
    expect(parseStoredGlossary(stored)).toEqual([{ term: 'Grace', arabic: 'النعمة' }]);
  });

  it('compares lists, detects duplicates and rejects blank drafts', () => {
    const a = [{ term: 'Grace', arabic: 'النعمة' }];
    expect(glossaryEquals(a, [{ term: 'Grace', arabic: 'النعمة' }])).toBe(true);
    expect(glossaryEquals(a, [{ term: 'Grace', arabic: 'نعمة' }])).toBe(false);
    expect(glossaryEquals(a, [])).toBe(false);

    expect(hasGlossaryTerm(a, '  gRaCe ')).toBe(true);
    expect(hasGlossaryTerm(a, 'Berean')).toBe(false);
    expect(hasGlossaryTerm(a, '   ')).toBe(false);

    expect(makeGlossaryEntry('  ', 'النعمة')).toBeNull();
    expect(makeGlossaryEntry('Grace', ' \n ')).toBeNull();
    expect(makeGlossaryEntry(' Grace ', ' النعمة ')).toEqual({ term: 'Grace', arabic: 'النعمة' });
  });
});
