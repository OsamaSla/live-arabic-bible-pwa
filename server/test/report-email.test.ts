import { describe, expect, it } from 'vitest';
import {
  buildReportEmail,
  formatVerseRefs,
  maskEmail,
  reportAudioFileName,
  type PreparedReport,
} from '../src/report/email';

function report(overrides: Partial<PreparedReport> = {}): PreparedReport {
  return {
    code: 'ABC234',
    hostName: 'الأخ يوسف',
    settings: { sourceLang: 'en', dialect: 'msa' },
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_060_000,
    listenerCount: 3,
    captions: [
      {
        source: 'Read John 3 : 16 today',
        arabic: 'اقرأ يوحنا ٣ : ١٦ اليوم',
        dialect: 'msa',
        ts: 1_700_000_012_000,
        sourceLang: 'en',
      },
    ],
    audio: null,
    ...overrides,
  };
}

describe('report email formatting', () => {
  it('formats verse references for RTL Arabic and LTR source text', () => {
    expect(formatVerseRefs('يوحنا ٣:١٦', true)).toBe('يوحنا ٣ :١٦');
    expect(formatVerseRefs('يوحنا ٣:١٦', false)).toBe('يوحنا ٣ :١٦');
    expect(formatVerseRefs('John 3 : 16', false)).toBe('John 3:16');
    expect(formatVerseRefs('John 3:16', true)).toBe('John 3 :16');

    const content = buildReportEmail(report());
    expect(content.text).toContain('Read John 3:16 today');
    expect(content.text).toContain('اقرأ يوحنا ٣ :١٦ اليوم');
    expect(content.html).toContain('Read John 3:16 today');
    expect(content.html).toContain('اقرأ يوحنا ٣ :١٦ اليوم');
    expect(content.html).not.toContain('٣:١٦');
  });

  it('masks emails and derives audio attachment names from the room code', () => {
    expect(maskEmail('osama.sla@gmail.com')).toBe('os***@gmail.com');
    expect(maskEmail('bad')).toBe('***');
    expect(reportAudioFileName('ABC234', 'audio/webm')).toBe('session-ABC234.webm');
    expect(reportAudioFileName('ABC234', 'audio/ogg')).toBe('session-ABC234.ogg');
    expect(reportAudioFileName('ABC234', 'audio/mp4')).toBe('session-ABC234.m4a');
  });
});
