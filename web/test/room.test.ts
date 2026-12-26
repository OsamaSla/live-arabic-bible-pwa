import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type CaptionEvent, type ListenerMode } from '@assembly/shared';
import {
  cleanRoomCodeInput,
  detectedLangLabel,
  dialectLabel,
  dialectOption,
  joinUrlFor,
  sourceLangLabel,
  sourceLangOption,
  mergeCaptions,
} from '../src/lib/room';
import { dbToLevel, floatToPcm16, pcm16ToFloat, rmsDb } from '../src/lib/audio/pcm';
import { modeHasAudio, modeHasCaptions } from '../src/lib/mode';
import { formatDuration, toArabicDigits } from '../src/lib/format';

function cap(id: number, arabic = `نص ${id}`): CaptionEvent {
  return {
    type: 'caption',
    id,
    source: `source ${id}`,
    arabic,
    translations: { ar: arabic },
    dialect: 'msa',
    ts: 1_700_000_000_000 + id * 1000,
    audio: true,
  };
}

describe('room helpers', () => {
  it('normalises room code input like the server', () => {
    expect(cleanRoomCodeInput(' abc234 ')).toBe('ABC234');
    expect(cleanRoomCodeInput('ab-c 2_34')).toBe('ABC234');
    expect(cleanRoomCodeInput('ABC230')).toBeNull(); // 0 is not in the alphabet
    expect(cleanRoomCodeInput('ABCI23')).toBeNull(); // I/L/O are excluded
    expect(cleanRoomCodeInput('ABC')).toBeNull();
  });

  it('builds join links without double slashes', () => {
    expect(joinUrlFor('K7M2QX', 'https://example.org/')).toBe('https://example.org/join?room=K7M2QX');
    expect(joinUrlFor('K7M2QX', 'https://example.org/app')).toBe('https://example.org/app/join?room=K7M2QX');
  });

  it('resolves language and dialect labels', () => {
    expect(sourceLangLabel('en')).toBe('الإنجليزية');
    expect(sourceLangLabel('de')).toBe('الألمانية');
    expect(sourceLangLabel('he')).toBe('العبرية');
    expect(sourceLangLabel('fr')).toBe('الفرنسية');
    expect(sourceLangLabel('xx')).toBe('لغة غير معروفة');
    expect(sourceLangOption('auto')?.labelEn).toBe('Auto-detect');
    expect(sourceLangOption('xx')).toBeUndefined();

    expect(dialectLabel('gulf')).toBe('خليجية');
    expect(dialectLabel('nope')).toBe('لهجة غير معروفة');
    expect(dialectOption('msa')?.labelEn).toBe('Modern Standard Arabic');
    expect(dialectOption('nope')).toBeUndefined();
    expect(dialectLabel(DEFAULT_SETTINGS.dialect)).toBe('الفصحى (قياسي)');
  });

  it('only returns a detected label for concrete source languages', () => {
    expect(detectedLangLabel('en')).toBe('الإنجليزية');
    expect(detectedLangLabel('fr')).toBe('الفرنسية');
    expect(detectedLangLabel('auto')).toBeNull();
    expect(detectedLangLabel(undefined)).toBeNull();
    expect(detectedLangLabel('xx')).toBeNull();
  });

  it('mergeCaptions dedupes by id, sorts chronologically and keeps the newest when limited', () => {
    const existing = [cap(1), cap(2), cap(3)];
    const incoming = [cap(4), cap(2, 'محدث'), cap(5)];
    const merged = mergeCaptions(existing, incoming);
    expect(merged.map((c) => c.id)).toEqual([1, 2, 3, 4, 5]);
    expect(merged.find((c) => c.id === 2)?.arabic).toBe('محدث');

    const limited = mergeCaptions(existing, incoming, 3);
    expect(limited.map((c) => c.id)).toEqual([3, 4, 5]);

    expect(mergeCaptions(existing, []).map((c) => c.id)).toEqual([1, 2, 3]);
    expect(mergeCaptions(existing, [], 2).map((c) => c.id)).toEqual([2, 3]);
  });
});

describe('mode helpers', () => {
  const cases: Array<[ListenerMode, boolean, boolean]> = [
    ['audio_captions', true, true],
    ['audio_only', true, false],
    ['captions_only', false, true],
  ];
  it.each(cases)('%s -> audio=%s captions=%s', (mode, audio, captions) => {
    expect(modeHasAudio(mode)).toBe(audio);
    expect(modeHasCaptions(mode)).toBe(captions);
  });
});

describe('PCM helpers', () => {
  it('floatToPcm16 clamps and scales symmetrically', () => {
    const out = floatToPcm16(Float32Array.from([0, 1, -1, 2, -2, 0.5]));
    expect(Array.from(out)).toEqual([0, 32767, -32768, 32767, -32768, 16384]);
  });

  it('pcm16ToFloat writes into the provided buffer', () => {
    const target = new Float32Array(3);
    const out = pcm16ToFloat(Int16Array.from([0, 16384, -32768]), target);
    expect(out).toBe(target);
    expect(Array.from(out)).toEqual([0, 0.5, -1]);
  });

  it('computes RMS in dBFS and maps it to a meter level', () => {
    expect(rmsDb(new Float32Array(0))).toBe(-Infinity);
    expect(rmsDb(new Float32Array(64))).toBe(-Infinity);
    expect(rmsDb(new Float32Array(64).fill(1))).toBeCloseTo(0, 5);
    expect(rmsDb(new Float32Array(64).fill(0.1))).toBeCloseTo(-20, 4);
    expect(dbToLevel(-Infinity)).toBe(0);
    expect(dbToLevel(-60)).toBe(0);
    expect(dbToLevel(-30)).toBeCloseTo(0.5, 6);
    expect(dbToLevel(0)).toBe(1);
    expect(dbToLevel(12)).toBe(1);
  });
});

describe('format helpers', () => {
  it('formats durations as m:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3599)).toBe('59:59');
    expect(formatDuration(-4)).toBe('0:00');
  });

  it('converts Western digits to Arabic-Indic', () => {
    expect(toArabicDigits(12)).toBe('١٢');
    expect(toArabicDigits('3 مستمعين (2026)')).toBe('٣ مستمعين (٢٠٢٦)');
  });
});
