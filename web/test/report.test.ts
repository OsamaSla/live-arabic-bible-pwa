import { describe, expect, it } from 'vitest';
import { REPORT_LIMITS, type CaptionEvent } from '@assembly/shared';
import {
  audioExtensionForMime,
  audioWithinEmailLimit,
  buildReportPayload,
  formatBytes,
  formatOffset,
  formatTranscriptText,
  formatUtc,
  sessionFileBase,
  type EndedReportData,
} from '../src/lib/report';
import { captionDirection, translationFor } from '../src/lib/room';

function caption(overrides: Partial<CaptionEvent> = {}): CaptionEvent {
  return {
    type: 'caption',
    id: 1,
    source: 'For God so loved the world',
    arabic: 'لأنه هكذا أحب الله العالم',
    translations: { ar: 'لأنه هكذا أحب الله العالم' },
    dialect: 'msa',
    sourceLang: 'en',
    ts: 1_700_000_012_000,
    audio: false,
    ...overrides,
  };
}

function reportData(overrides: Partial<EndedReportData> = {}): EndedReportData {
  return {
    code: 'ABC234',
    hostName: 'الأخ يوسف',
    settings: { sourceLang: 'en', dialect: 'msa' },
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_060_000,
    listenerCount: 3,
    captions: [caption()],
    audio: null,
    audioPending: false,
    ...overrides,
  };
}

describe('session report helpers', () => {
  it('formats offsets, UTC timestamps and file sizes', () => {
    expect(formatOffset(0)).toBe('00:00');
    expect(formatOffset(12_000)).toBe('00:12');
    expect(formatOffset(3_723_000)).toBe('1:02:03');
    expect(formatUtc(1_700_000_000_000)).toBe('2023-11-14 22:13 UTC');
    expect(formatBytes(512)).toBe('512 بايت');
    expect(formatBytes(2048)).toBe('2 ك.ب');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 م.ب');
  });

  it('derives audio extensions and safe file names', () => {
    expect(audioExtensionForMime('audio/webm')).toBe('webm');
    expect(audioExtensionForMime('audio/ogg')).toBe('ogg');
    expect(audioExtensionForMime('audio/mp4')).toBe('m4a');
    expect(audioExtensionForMime('audio/mpeg')).toBe('mp3');
    expect(audioExtensionForMime('audio/unknown')).toBe('webm');
    expect(sessionFileBase('ABC234')).toBe('session-ABC234');
    expect(sessionFileBase('../evil code')).toBe('session-evilcode');
  });

  it('checks the email attachment size limit', () => {
    expect(audioWithinEmailLimit(0)).toBe(false);
    expect(audioWithinEmailLimit(1024)).toBe(true);
    expect(audioWithinEmailLimit(REPORT_LIMITS.maxAudioBytes)).toBe(true);
    expect(audioWithinEmailLimit(REPORT_LIMITS.maxAudioBytes + 1)).toBe(false);
  });

  it('formats the downloadable transcript with metadata and bilingual segments', () => {
    const text = formatTranscriptText(reportData());
    expect(text).toContain('جلسة ترجمة مباشرة — ABC234');
    expect(text).toContain('المحاضر: الأخ يوسف');
    expect(text).toContain('لغة المتحدث: الإنجليزية (en)');
    expect(text).toContain('اللهجة العربية: الفصحى (قياسي) (msa)');
    expect(text).toContain('المدة: 01:00');
    expect(text).toContain('عدد المقاطع المترجمة: 1');
    expect(text).toContain('[00:12] (English)\nFor God so loved the world\nلأنه هكذا أحب الله العالم');
  });

  it('picks the caption translation for a target language with Arabic fallback', () => {
    const c = caption({ translations: { ar: 'عربي', en: 'English', de: 'Deutsch' } });
    expect(translationFor(c, 'en')).toBe('English');
    expect(translationFor(c, 'de')).toBe('Deutsch');
    expect(translationFor(c, 'ar')).toBe('عربي');
    expect(translationFor(c, 'he')).toBe('');
    expect(translationFor({ arabic: 'قديم', translations: {} }, 'ar')).toBe('قديم');

    // Listener-chosen Arabic dialect variant, with fallback to the default Arabic text.
    const withDialect = caption({
      translations: { ar: 'فصحى' },
      arabicVariants: { egyptian: 'مصري', gulf: 'خليجي' },
    });
    expect(translationFor(withDialect, 'ar', 'egyptian')).toBe('مصري');
    expect(translationFor(withDialect, 'ar', 'gulf')).toBe('خليجي');
    expect(translationFor(withDialect, 'ar', 'levantine')).toBe('فصحى');
    expect(translationFor(withDialect, 'ar')).toBe('فصحى');
    expect(translationFor(withDialect, 'en', 'egyptian')).toBe('');
    expect(captionDirection('ar')).toBe('rtl');
    expect(captionDirection('he')).toBe('rtl');
    expect(captionDirection('en')).toBe('ltr');
    expect(captionDirection('de')).toBe('ltr');
  });

  it('builds the report payload with metadata and skips over-limit audio', async () => {
    const plain = await buildReportPayload(reportData({ hostName: '  ' }));
    expect(plain.audioIncluded).toBe(false);
    expect(plain.audioTooLarge).toBe(false);
    expect(plain.payload.hostName).toBeUndefined();
    expect(plain.payload).toMatchObject({
      settings: { sourceLang: 'en', dialect: 'msa' },
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_060_000,
      listenerCount: 3,
      captions: [{ source: 'For God so loved the world', arabic: 'لأنه هكذا أحب الله العالم', dialect: 'msa', ts: 1_700_000_012_000, sourceLang: 'en' }],
    });
    expect(plain.payload.audio).toBeUndefined();

    // Verse references are normalized for their direction in reports/downloads.
    const withRefs = await buildReportPayload(
      reportData({
        captions: [
          caption({
            source: 'Read John 3:16 today',
            arabic: 'اقرأ يوحنا ٣:١٦ اليوم',
            translations: { ar: 'اقرأ يوحنا ٣:١٦ اليوم' },
          }),
        ],
      }),
    );
    expect(withRefs.payload.captions[0]).toMatchObject({
      source: 'Read John 3:16 today',
      arabic: 'اقرأ يوحنا ٣ :١٦ اليوم',
    });

    const huge = new Blob([new Uint8Array(REPORT_LIMITS.maxAudioBytes + 1)]);
    const withBigAudio = await buildReportPayload(reportData({ audio: { blob: huge, mimeType: 'audio/webm' } }));
    expect(withBigAudio.audioIncluded).toBe(false);
    expect(withBigAudio.audioTooLarge).toBe(true);
    expect(withBigAudio.payload.audio).toBeUndefined();
  });
});
