import type { TargetLang } from '@assembly/shared';
import type { TranslateInput, TranslateResult, TranslatorProvider } from '../types';
import { DEMO_PHRASES } from '../mock-data';

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

const DEMO_BY_TEXT = new Map<string, (typeof DEMO_PHRASES)[number]>(
  DEMO_PHRASES.map((phrase) => [normalize(phrase.text), phrase]),
);

/**
 * Demo translator: serves Van Dyke–grounded Arabic plus demo English/German/
 * Hebrew outputs for the demo script. It never calls an external API and always
 * reports itself as `mock` in /api/config so the UI can show a "demo mode" badge.
 */
export class MockTranslator implements TranslatorProvider {
  readonly name = 'mock';

  translate(input: TranslateInput): Promise<TranslateResult> {
    const target: TargetLang = input.targetLang ?? 'ar';
    const text = input.text.trim();
    const hit = DEMO_BY_TEXT.get(normalize(input.text));

    if (target === 'ar') {
      if (hit) return Promise.resolve({ text: hit.ar });
      if (/[\u0600-\u06FF]/.test(input.text)) return Promise.resolve({ text });
      return Promise.resolve({ text: `ترجمة تجريبية: ${text}` });
    }

    const translated = hit?.[target];
    if (translated) return Promise.resolve({ text: translated });
    if (target === 'en') return Promise.resolve({ text: `[en] ${text}` });
    if (target === 'de') return Promise.resolve({ text: `[de] ${text}` });
    return Promise.resolve({ text: `[he] ${text}` });
  }
}
