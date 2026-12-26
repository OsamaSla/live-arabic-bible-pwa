import { afterEach, describe, expect, it, vi } from 'vitest';
import { LISTENER_MODES, TARGET_LANGS } from '@assembly/shared';
import {
  LANDING_STRINGS,
  LISTENER_STRINGS,
  LS_UI_LANG,
  MODE_TEXTS,
  UI_LANGS,
  detectUiLang,
  dialectLabelFor,
  formatCount,
  persistUiLang,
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
  afterEach(() => {
    vi.unstubAllGlobals();
  });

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

  it('defines a complete landing page dictionary in all four UI languages', () => {
    const ar = LANDING_STRINGS.ar as unknown as Record<string, unknown>;
    const keys = Object.keys(ar).sort();
    expect(keys.length).toBeGreaterThan(35);
    for (const lang of UI_LANGS) {
      const strings = LANDING_STRINGS[lang] as unknown as Record<string, unknown>;
      expect(Object.keys(strings).sort()).toEqual(keys);
      for (const key of keys) {
        const value = strings[key];
        if (Array.isArray(value)) {
          expect(value.length, `${lang}.${key}`).toBe(3);
          for (const item of value) expect(String(item).trim().length).toBeGreaterThan(0);
        } else {
          expect(typeof value, `${lang}.${key}`).toBe('string');
          expect((value as string).trim().length, `${lang}.${key}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('detects the initial UI language from storage or the browser language', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    });
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } });
    vi.stubGlobal('navigator', { language: 'de-DE' });
    expect(detectUiLang()).toBe('de');
    vi.stubGlobal('navigator', { language: 'en-US' });
    expect(detectUiLang()).toBe('en');
    vi.stubGlobal('navigator', { language: 'fr-FR' });
    expect(detectUiLang()).toBe('ar');
    persistUiLang('he');
    expect(store.get(LS_UI_LANG)).toBe('he');
    expect(detectUiLang()).toBe('he');
  });

  it('exposes a few sanity strings for non-Arabic listeners', () => {
    const en: ListenerStrings = LISTENER_STRINGS.en;
    expect(en.joinNow).toBe('Join now');
    expect(en.targetLangLabel).toBe('Translation language');
    expect(LISTENER_STRINGS.de.joinNow).toBe('Jetzt beitreten');
    expect(LISTENER_STRINGS.he.joinNow).toBe('הצטרפות עכשיו');
  });

  it('keeps the Arabic verse reference digits chapter:verse without spaces in the raw strings', () => {
    expect(LANDING_STRINGS.ar.stageMetaRef).toBe('٣:١٦');
    expect(LANDING_STRINGS.ar.stageMetaRef).not.toMatch(/\s/);
    // RTL rendering adds one space after the chapter number via formatVerseRefs.
    expect(LANDING_STRINGS.en.stageMetaRef).toBe('3:16');
  });
});
