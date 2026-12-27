import { describe, expect, it } from 'vitest';
import { inferLanguageFromScript } from '../src/providers/stt/language';

describe('inferLanguageFromScript', () => {
  it('recognizes Arabic and Hebrew transcripts regardless of diacritics/punctuation', () => {
    expect(inferLanguageFromScript('وَلاَ أَنَا أَدِينُكِ!')).toBe('ar');
    expect(inferLanguageFromScript('من كان منكم بلا خطيئة فليرمها أولاً بحجر')).toBe('ar');
    expect(inferLanguageFromScript('שלום עליכם')).toBe('he');
  });

  it('leaves Latin-script and short/mixed text undecided', () => {
    expect(inferLanguageFromScript('Peace be with you')).toBeUndefined();
    expect(inferLanguageFromScript('')).toBeUndefined();
    expect(inferLanguageFromScript('123 !!!')).toBeUndefined();
    expect(inferLanguageFromScript('OK')).toBeUndefined();
  });
});
