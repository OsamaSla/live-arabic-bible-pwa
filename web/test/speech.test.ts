import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  languageCodeForRecognition,
  pickArabicVoice,
  recognitionLangForSource,
  ttsLangForDialect,
} from '../src/lib/speech';

describe('speech language helpers', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps source languages to BCP-47 recognition languages', () => {
    expect(recognitionLangForSource('en')).toBe('en-US');
    expect(recognitionLangForSource('de')).toBe('de-DE');
    expect(recognitionLangForSource('he')).toBe('he-IL');
    expect(recognitionLangForSource('fr')).toBe('fr-FR');
    expect(recognitionLangForSource('auto')).toMatch(/^[a-z]{2}-[A-Z]{2}$/);
  });

  it('auto mode always yields a region-qualified recognition tag', () => {
    vi.stubGlobal('navigator', { language: 'he' });
    expect(recognitionLangForSource('auto')).toBe('he-IL');
    vi.stubGlobal('navigator', { language: 'en' });
    expect(recognitionLangForSource('auto')).toBe('en-US');
    vi.stubGlobal('navigator', { language: 'fr' });
    expect(recognitionLangForSource('auto')).toBe('fr-FR');
    vi.stubGlobal('navigator', { language: 'de' });
    expect(recognitionLangForSource('auto')).toBe('de-DE');
    vi.stubGlobal('navigator', { language: 'en-GB' });
    expect(recognitionLangForSource('auto')).toBe('en-GB');
    vi.stubGlobal('navigator', { language: 'en_us' });
    expect(recognitionLangForSource('auto')).toBe('en-us');
    vi.stubGlobal('navigator', { language: 'es-ES' });
    expect(recognitionLangForSource('auto')).toBe('en-US');
    vi.stubGlobal('navigator', { language: '' });
    expect(recognitionLangForSource('auto')).toBe('en-US');
  });

  it('maps BCP-47 recognition codes back to source language codes', () => {
    expect(languageCodeForRecognition('en-US')).toBe('en');
    expect(languageCodeForRecognition('he-IL')).toBe('he');
    expect(languageCodeForRecognition('es-ES')).toBeUndefined();
  });

  it('maps dialects to Arabic synthesis languages', () => {
    expect(ttsLangForDialect('msa')).toBe('ar-SA');
    expect(ttsLangForDialect('egyptian')).toBe('ar-EG');
    expect(ttsLangForDialect('levantine')).toBe('ar-LB');
    expect(ttsLangForDialect('maghrebi')).toBe('ar-MA');
  });

  it('prefers an exact-dialect voice, then falls back to another Arabic voice', () => {
    const voice = (lang: string, name: string) => ({ lang, name }) as SpeechSynthesisVoice;
    const voices = [voice('en-US', 'English'), voice('ar-SA', 'Saudi'), voice('ar-EG', 'Egyptian')];
    expect(pickArabicVoice(voices, 'egyptian')?.name).toBe('Egyptian');
    expect(pickArabicVoice(voices, 'gulf')?.name).toBe('Saudi');
    expect(pickArabicVoice(voices, 'maghrebi')?.name).toBe('Saudi');
    expect(pickArabicVoice([voice('en-US', 'English')], 'msa')).toBeNull();
  });
});
