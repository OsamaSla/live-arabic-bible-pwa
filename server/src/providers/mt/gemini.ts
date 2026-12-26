import { SESSION_CONTEXT_LIMITS, type SessionContext } from '@assembly/shared';
import type {
  SessionContextInput,
  TranslateInput,
  TranslateResult,
  TranslatorProvider,
} from '../types';
import { assertOk, fetchWithTimeout, joinUrl, toError } from '../http';
import { buildScriptureGuidance } from '../../scripture/vanDyke';
import type { ScriptureCorpus } from '../../scripture/vanDyke';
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

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
}

/** REST `generateContent` translator using the official Gemini API shape. */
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
    const targetLang = input.targetLang ?? 'ar';
    const targetName = targetLanguageLabel(targetLang);

    // All system instructions are concatenated into `systemInstruction`.
    const systemParts: string[] = [systemPrompt(targetLang, input.dialect)];

    const language = languageLabel(input.language);
    if (language) {
      systemParts.push(`The speaker’s utterance is in ${language}. Translate from ${language} into ${targetName}.`);
    } else {
      systemParts.push(`Detect the speaker’s language automatically and translate into ${targetName}.`);
    }

    // The Van Dyke corpus applies to the Arabic target only.
    if (targetLang === 'ar' && this.cfg.scripture) {
      const recentSources = input.context.slice(-2).map((pair) => pair.source);
      const guidance = buildScriptureGuidance([text, ...recentSources], this.cfg.scripture);
      const guidanceMessage = scriptureGuidanceMessage(guidance);
      if (guidanceMessage) systemParts.push(guidanceMessage);
    }

    // Session context + rolling last 3 translated sentences + glossary are
    // injected into every translation request.
    const contextMessage = sessionContextGuidanceMessage(
      input.sessionContext,
      input.recentTranslations ?? input.context.slice(-3).map((pair) => pair.translation),
    );
    if (contextMessage) systemParts.push(contextMessage);

    const glossaryMessage = glossaryGuidanceMessage(input.glossary, targetLang);
    if (glossaryMessage) systemParts.push(glossaryMessage);

    // Recent source→translation turns give the model terminology and pronoun context.
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
    for (const pair of input.context.slice(-3)) {
      contents.push({ role: 'user', parts: [{ text: pair.source }] });
      contents.push({ role: 'model', parts: [{ text: pair.translation }] });
    }
    contents.push({ role: 'user', parts: [{ text }] });

    const base = (this.cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    const url = joinUrl(base, `/models/${encodeURIComponent(this.cfg.model)}:generateContent`);

    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': this.cfg.apiKey ?? '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemParts.join('\n\n') }] },
          contents,
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 512,
            topP: 0.9,
          },
        }),
      },
      this.cfg.timeoutMs,
      input.signal,
    );
    await assertOk(res, 'Gemini translation');

    let body: GeminiResponse;
    try {
      body = (await res.json()) as GeminiResponse;
    } catch (err) {
      throw new Error(`Gemini translation returned invalid JSON: ${toError(err).message}`);
    }

    if (body.promptFeedback?.blockReason) {
      throw new Error(`Gemini translation was blocked (${body.promptFeedback.blockReason})`);
    }

    const candidate = body.candidates?.[0];
    const raw = (candidate?.content?.parts ?? [])
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('');
    const translated = cleanModelOutput(raw);
    if (!translated) {
      const reason = candidate?.finishReason ? ` (finishReason: ${candidate.finishReason})` : '';
      throw new Error(`Gemini translation returned an empty response${reason}`);
    }
    return { text: translated };
  }

  /** Lightweight background classification of the active biblical topic/passage. */
  async classifySessionContext(input: SessionContextInput): Promise<SessionContext | null> {
    const utterances = input.utterances.slice(-SESSION_CONTEXT_LIMITS.recentUtterances);
    if (utterances.length === 0) return null;
    const messages = sessionContextClassificationMessages(input);
    const base = (this.cfg.baseUrl || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
    const url = joinUrl(base, `/models/${encodeURIComponent(this.cfg.model)}:generateContent`);
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': this.cfg.apiKey ?? '',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: messages.system }] },
          contents: [{ role: 'user', parts: [{ text: messages.user }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 320,
            topP: 0.9,
          },
        }),
      },
      this.cfg.timeoutMs,
      input.signal,
    );
    await assertOk(res, 'Gemini context classification');
    let body: GeminiResponse;
    try {
      body = (await res.json()) as GeminiResponse;
    } catch (err) {
      throw new Error(`Gemini context classification returned invalid JSON: ${toError(err).message}`);
    }
    if (body.promptFeedback?.blockReason) return null;
    const raw = (body.candidates?.[0]?.content?.parts ?? [])
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('');
    return parseSessionContextResponse(raw);
  }
}
