import { SESSION_CONTEXT_LIMITS, type SessionContext } from '@assembly/shared';
import type {
  SessionContextInput,
  TranslateInput,
  TranslateResult,
  TranslatorProvider,
} from '../types';
import { assertOk, fetchWithTimeout, joinUrl, toError } from '../http';
import type { ScriptureCorpus } from '../../scripture/vanDyke';
import { buildScriptureGuidance } from '../../scripture/vanDyke';
import {
  cleanModelOutput,
  glossaryGuidanceMessage,
  languageLabel,
  parseSessionContextResponse,
  scriptureGuidanceMessage,
  sessionContextClassificationMessages,
  sessionContextGuidanceMessage,
  systemPrompt,
  targetLanguageLabel,
} from './prompt';

export interface OpenAiTranslatorConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  /** Van Dyke corpus used to ground Scripture quotations detected in the transcript. */
  scripture?: ScriptureCorpus;
}

/** OpenAI-compatible chat-completions translator (works with any compatible gateway via OPENAI_BASE_URL). */
export class OpenAiTranslator implements TranslatorProvider {
  readonly name: string = 'openai';

  constructor(private readonly cfg: OpenAiTranslatorConfig) {}

  async translate(input: TranslateInput): Promise<TranslateResult> {
    const text = input.text.trim();
    if (!text) throw new Error('Cannot translate empty text');
    const targetLang = input.targetLang ?? 'ar';
    const targetName = targetLanguageLabel(targetLang);

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPrompt(targetLang, input.dialect) },
    ];

    const language = languageLabel(input.language);
    if (language) {
      messages.push({
        role: 'system',
        content: `The speaker’s utterance is in ${language}. Translate from ${language} into ${targetName}.`,
      });
    } else {
      messages.push({
        role: 'system',
        content: `Detect the speaker’s language automatically and translate into ${targetName}.`,
      });
    }

    if (targetLang === 'ar' && this.cfg.scripture) {
      const recentSources = input.context.slice(-2).map((pair) => pair.source);
      const guidance = buildScriptureGuidance([text, ...recentSources], this.cfg.scripture);
      const guidanceMessage = scriptureGuidanceMessage(guidance);
      if (guidanceMessage) messages.push({ role: 'system', content: guidanceMessage });
    }

    const contextMessage = sessionContextGuidanceMessage(
      input.sessionContext,
      input.recentTranslations ?? input.context.slice(-3).map((pair) => pair.translation),
    );
    if (contextMessage) messages.push({ role: 'system', content: contextMessage });

    const glossaryMessage = glossaryGuidanceMessage(input.glossary, targetLang);
    if (glossaryMessage) messages.push({ role: 'system', content: glossaryMessage });

    for (const pair of input.context.slice(-3)) {
      messages.push({ role: 'user', content: pair.source });
      messages.push({ role: 'assistant', content: pair.translation });
    }
    messages.push({ role: 'user', content: text });

    const res = await fetchWithTimeout(
      joinUrl(this.cfg.baseUrl, 'chat/completions'),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.cfg.model,
          temperature: 0.2,
          messages,
        }),
      },
      this.cfg.timeoutMs,
      input.signal,
    );
    await assertOk(res, 'OpenAI translation');

    let body: { choices?: Array<{ message?: { content?: unknown } }> };
    try {
      body = (await res.json()) as typeof body;
    } catch (err) {
      throw new Error(`OpenAI translation returned invalid JSON: ${toError(err).message}`);
    }
    const raw = body.choices?.[0]?.message?.content;
    const translated = typeof raw === 'string' ? cleanModelOutput(raw) : '';
    if (!translated) throw new Error('OpenAI translation returned an empty response');
    return { text: translated };
  }

  /** Lightweight background classification of the active biblical topic/passage. */
  async classifySessionContext(input: SessionContextInput): Promise<SessionContext | null> {
    const utterances = input.utterances.slice(-SESSION_CONTEXT_LIMITS.recentUtterances);
    if (utterances.length === 0) return null;
    const prompt = sessionContextClassificationMessages(input);
    const res = await fetchWithTimeout(
      joinUrl(this.cfg.baseUrl, 'chat/completions'),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.cfg.model,
          temperature: 0,
          max_tokens: 320,
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
        }),
      },
      this.cfg.timeoutMs,
      input.signal,
    );
    await assertOk(res, 'OpenAI context classification');
    let body: { choices?: Array<{ message?: { content?: unknown } }> };
    try {
      body = (await res.json()) as typeof body;
    } catch (err) {
      throw new Error(`OpenAI context classification returned invalid JSON: ${toError(err).message}`);
    }
    const raw = body.choices?.[0]?.message?.content;
    return typeof raw === 'string' ? parseSessionContextResponse(raw) : null;
  }
}
