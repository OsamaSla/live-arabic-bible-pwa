import { describe, expect, it } from 'vitest';
import { formatVerseRefs, normalizeVerseRefs, splitVerseRefs } from '../src/lib/bidi';

describe('bidi verse references', () => {
  it('adds one space after the chapter number for RTL and Arabic-Indic references', () => {
    expect(formatVerseRefs('يوحنا ٣:١٦', true)).toBe('يوحنا ٣ :١٦');
    expect(formatVerseRefs('يوحنا ٣ : ١٦', true)).toBe('يوحنا ٣ :١٦');
    expect(formatVerseRefs('يوحنا ٣：١٦', true)).toBe('يوحنا ٣ :١٦');
    // Arabic-Indic digits keep the RTL format even if the caller says LTR.
    expect(formatVerseRefs('يوحنا ٣:١٦', false)).toBe('يوحنا ٣ :١٦');
    // Latin-digit references depend on the surrounding direction.
    expect(formatVerseRefs('John 3 : 16', true)).toBe('John 3 :16');
    expect(formatVerseRefs('John 3:16', false)).toBe('John 3:16');
    expect(formatVerseRefs('John 3 : 16', false)).toBe('John 3:16');
  });

  it('splits chapter:verse references and leaves other text untouched', () => {
    expect(splitVerseRefs('اقرأ يوحنا ٣ : ١٦ ثم 1 كورنثوس 13:4-8.')).toEqual([
      { text: 'اقرأ يوحنا ' },
      { text: '٣ :١٦', ref: true },
      { text: ' ثم 1 كورنثوس ' },
      { text: '13 :4', ref: true },
      { text: '-8.' },
    ]);
    expect(normalizeVerseRefs('اقرأ يوحنا ٣:١٦')).toBe('اقرأ يوحنا ٣ :١٦');
    expect(normalizeVerseRefs('John 3:16', false)).toBe('John 3:16');
    expect(splitVerseRefs('لا يوجد مرجع هنا')).toEqual([{ text: 'لا يوجد مرجع هنا' }]);
    expect(splitVerseRefs('')).toEqual([]);
  });
});
