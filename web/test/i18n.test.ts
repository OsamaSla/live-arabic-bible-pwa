import { describe, expect, it } from 'vitest';
import { LISTENER_MODES, TARGET_LANGS } from '@assembly/shared';
import {
  LISTENER_STRINGS,
  MODE_TEXTS,
  UI_LANGS,
  dialectLabelFor,
  formatCount,
  sourceLangLabelFor,
  targetLangLabelFor,
  targetLangNativeLabel,
  tpl,
  uiLangDir,
  uiLangOption,
  type ListenerStrings,
} from '../src/lib/i18n';

function keysOf(obj: object): string[] {
  return Object.keys(obj).sort();
}

describe('listener i18n', () => {
  it('defines every listener string in all four UI languages', () => {
    const baseKeys = keysOf(LISTENER_STRINGS.ar);
    expect(baseKeys.length).toBeGreaterThan(60);
    for (const lang of UI_LANGS) {
      const strings = LISTENER_STRINGS[lang] as unknown as Record<string, unknown>;
      expect(keysOf(strings)).toEqual(baseKeys);
      for (const key of baseKeys) {
        const value = strings[key];
        expect(typeof value, `${lang}.${key}`).toBe('string');
        expect((value as string).trim().length, `${lang}.${key}`).toBeGreaterThan(0);
      }
      for (const mode of LISTENER_MODES) {
        const text = MODE_TEXTS[lang][mode.id];
        expect(text.title.trim()).not.toBe('');
        expect(text.desc.trim()).not.toBe('');
        expect(text.short.trim()).not.toBe('');
      }
    }
  });

  it('keeps the same placeholders in each translation', () => {
    const placeholders = (value: string): string[] =>
      [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
    const ar = LISTENER_STRINGS.ar as unknown as Record<string, string>;
    for (const lang of UI_LANGS) {
      const strings = LISTENER_STRINGS[lang] as unknown as Record<string, string>;
      for (const key of Object.keys(ar)) {
        expect(placeholders(strings[key]!), `${lang}.${key}`).toEqual(placeholders(ar[key]!));
      }
    }
  });

  it('reports direction and native names per language', () => {
    expect(uiLangDir('ar')).toBe('rtl');
    expect(uiLangDir('he')).toBe('rtl');
    expect(uiLangDir('en')).toBe('ltr');
    expect(uiLangDir('de')).toBe('ltr');
    expect(uiLangOption('de')).toEqual({ id: 'de', nativeLabel: 'Deutsch' });
    expect(uiLangOption('fr')).toBeUndefined();
    expect(TARGET_LANGS.map((l) => targetLangNativeLabel(l.id))).toEqual([
      'العربية',
      'English',
      'Deutsch',
      'עברית',
    ]);
    expect(targetLangLabelFor('de', 'en')).toBe('German');
    expect(targetLangLabelFor('de', 'de')).toBe('Deutsch');
    expect(targetLangLabelFor('de', 'he')).toBe('גרמנית');
    expect(targetLangLabelFor('en', 'ar')).toBe('الإنجليزية');
  });

  it('fills placeholders and formats counts per locale', () => {
    expect(tpl('From {source} to {target} ({missing})', { source: 'Arabic', target: 'English' })).toBe(
      'From Arabic to English ({missing})',
    );
    expect(formatCount(3, 'ar')).toBe('٣');
    expect(formatCount(3, 'en')).toBe('3');
    expect(formatCount(12, 'de')).toBe('12');
  });

  it('localizes source-language and dialect labels', () => {
    expect(sourceLangLabelFor('ar', 'en')).toBe('Arabic');
    expect(sourceLangLabelFor('en', 'de')).toBe('Englisch');
    expect(sourceLangLabelFor('he', 'he')).toBe('עברית');
    expect(sourceLangLabelFor('auto', 'ar')).toBe('اكتشاف تلقائي');
    expect(dialectLabelFor('egyptian', 'en')).toBe('Egyptian Arabic');
    expect(dialectLabelFor('msa', 'de')).toBe('Modernes Hocharabisch');
    expect(dialectLabelFor('msa', 'ar')).toBe('الفصحى (قياسي)');
  });

  it('exposes a few sanity strings for non-Arabic listeners', () => {
    const en: ListenerStrings = LISTENER_STRINGS.en;
    expect(en.joinNow).toBe('Join now');
    expect(en.targetLangLabel).toBe('Translation language');
    expect(LISTENER_STRINGS.de.joinNow).toBe('Jetzt beitreten');
    expect(LISTENER_STRINGS.he.joinNow).toBe('הצטרפות עכשיו');
  });
});
