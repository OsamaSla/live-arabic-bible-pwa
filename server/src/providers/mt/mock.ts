import type { TranslateInput, TranslateResult, TranslatorProvider } from '../types';
import { DEMO_PHRASES } from '../mock-data';

const DEMO_MAP = new Map<string, string>(DEMO_PHRASES.map((p) => [normalize(p.text), p.ar]));

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Demo translator: serves Van Dyke–grounded Arabic for the demo script. It
 * never calls an external API and always reports itself as `mock` in
 * /api/config so the UI can show a "demo mode" badge.
 */
export class MockTranslator implements TranslatorProvider {
  readonly name = 'mock';

  translate(input: TranslateInput): Promise<TranslateResult> {
    const key = normalize(input.text);
    const hit = DEMO_MAP.get(key);
    if (hit) return Promise.resolve({ arabic: hit });
    if (/[\u0600-\u06FF]/.test(input.text)) return Promise.resolve({ arabic: input.text.trim() });
    return Promise.resolve({ arabic: `ترجمة تجريبية: ${input.text.trim()}` });
  }
}
