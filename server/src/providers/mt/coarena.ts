import { OpenAiTranslator } from './openai';

/**
 * Coarena's free Model API is OpenAI-compatible (`/v1/chat/completions`),
 * so it reuses the OpenAI chat adapter and context classifier while keeping a
 * distinct provider label for /api/config and logs. Coarena currently exposes
 * text models only (no audio transcription endpoint).
 */
export class CoarenaTranslator extends OpenAiTranslator {
  override readonly name = 'coarena';
}
