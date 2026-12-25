import type { TranslateInput, TranslateResult, TranslatorProvider } from '../types';
import { assertOk, fetchWithTimeout, joinUrl, toError } from '../http';
import { buildScriptureGuidance } from '../../scripture/vanDyke';
import type { ScriptureCorpus } from '../../scripture/vanDyke';
import {
  cleanModelOutput,
  glossaryGuidanceMessage,
  languageLabel,
  scriptureGuidanceMessage,
  systemPrompt,
} from './prompt';

export class GeminiTranslator implements TranslatorProvider {
  readonly name = 'gemini';

  constructor(
    private readonly cfg: {
      apiKey?: string;
      baseUrl?: string;
      model: string;
      timeoutMs: number;
      scripture?: ScriptureCorpus;
    },
  ) {}

  async translate(input: TranslateInput): Promise<TranslateResult> {
    const text = input.text.trim();
    if (!text) throw new Error('Cannot translate empty text');

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt(input.dialect) },
    ];

    const language = languageLabel(input.language);
    if (language) {
      messages.push({
        role: 'system',
        content: `The speaker’s utterance is in ${language}. Translate from ${language} into Arabic.`,
      });
    }

    if (this.cfg.scripture) {
      const recentSources = input.context.slice(-2).map((pair) => pair.source);
      const guidance = buildScriptureGuidance([text, ...recentSources], this.cfg.scripture);
      const guidanceMessage = scriptureGuidanceMessage(guidance);
      if (guidanceMessage) messages.push({ role: 'system', content: guidanceMessage });
    }

    const glossaryMessage = glossaryGuidanceMessage(input.glossary);
    if (glossaryMessage) messages.push({ role: 'system', content: glossaryMessage });

    for (const pair of input.context.slice(-4)) {
      messages.push({ role: 'user', content: pair.source });
      messages.push({ role: 'assistant', content: pair.arabic });
    }

    messages.push({ role: 'user', content: text });

    const res = await fetchWithTimeout(
      joinUrl(this.cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta', '/v1beta/models/gemini-2.5-flash:generateContent'),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: messages.map((m) => m.content).join('\n'),
          generation_config: {
            temperature: 0.2,
            max_output_tokens: 512,
            top_p: 0.9,
          },
        }),
      },
      this.cfg.timeoutMs,
      input.signal,
    );
    await assertOk(res, 'Gemini translation');

    let body: { candidates?: Array<{ content: string }> };
    try {
      body = (await res.json()) as typeof body;
    } catch (err) {
      throw new Error(`Gemini translation returned invalid JSON: ${toError(err).message}`);
    }

    const raw = body?.candidates?.[0]?.content;
    const arabic = typeof raw === 'string' ? cleanModelOutput(raw) : '';
    if (!arabic) throw new Error('Gemini translation returned an empty response');
    return { arabic };
  }
}
