import type { SessionContext, TargetLang } from '@assembly/shared';
import type {
  SessionContextInput,
  TranslateInput,
  TranslateResult,
  TranslatorProvider,
} from '../types';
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
 * Hebrew outputs for the demo script. Non-MSA Arabic targets are prefixed with
 * `[dialect]` so per-listener dialect variants are visible in local demos.
 * It never calls an external API and always reports itself as `mock` in
 * /api/config so the UI can show a "demo mode" badge.
 */
export class MockTranslator implements TranslatorProvider {
  readonly name = 'mock';

  translate(input: TranslateInput): Promise<TranslateResult> {
    const target: TargetLang = input.targetLang ?? 'ar';
    const text = input.text.trim();
    const hit = DEMO_BY_TEXT.get(normalize(input.text));

    if (target === 'ar') {
      const dialectTag = input.dialect && input.dialect !== 'msa' ? `[${input.dialect}] ` : '';
      let arabic: string;
      if (hit) arabic = hit.ar;
      else if (/[\u0600-\u06FF]/.test(input.text)) arabic = text;
      else arabic = `ترجمة تجريبية: ${text}`;
      return Promise.resolve({ text: dialectTag ? `${dialectTag}${arabic}` : arabic });
    }

    const translated = hit?.[target];
    if (translated) return Promise.resolve({ text: translated });
    if (target === 'en') return Promise.resolve({ text: `[en] ${text}` });
    if (target === 'de') return Promise.resolve({ text: `[de] ${text}` });
    return Promise.resolve({ text: `[he] ${text}` });
  }

  /** Deterministic demo context so the host studio pill/reset works locally. */
  classifySessionContext(input: SessionContextInput): Promise<SessionContext | null> {
    const text = input.utterances.join(' ').trim();
    if (!text) return Promise.resolve(null);
    const passage = /John\s*3:16|يوحنا\s*٣\s*:\s*١٦/i.test(text) ? 'يوحنا ٣ :١٦' : '';
    const topic = /love|محبة/i.test(text) ? 'محبة الله' : 'تعليم من الكتاب المقدس';
    const keyTerms: string[] = [];
    if (/love|محبة/i.test(text)) keyTerms.push('المحبة');
    if (/grace|نعمة/i.test(text)) keyTerms.push('النعمة');
    if (/faith|إيمان/i.test(text)) keyTerms.push('الإيمان');
    if (/pray|صلاة/i.test(text)) keyTerms.push('الصلاة');
    if (keyTerms.length === 0) keyTerms.push('الإنجيل');
    return Promise.resolve({
      topic,
      passage,
      keyTerms,
      summary: 'سياق تجريبي مستنتج من كلام المحاضر في الجلسة.',
    });
  }
}
