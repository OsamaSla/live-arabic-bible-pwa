import { z } from 'zod';
import {
  AUDIO_IN_SAMPLE_RATE,
  GLOSSARY_LIMITS,
  LISTENER_MODE_IDS,
  REPORT_LIMITS,
  SOURCE_LANG_CODES,
  TARGET_DIALECT_IDS,
  TARGET_LANG_IDS,
  TRANSCRIBE_LIMITS,
  type ListenerMode,
  type SourceLang,
  type TargetDialect,
  type TargetLang,
} from '@assembly/shared';

export const sourceLangSchema = z.enum(SOURCE_LANG_CODES as [SourceLang, ...SourceLang[]]);
export const dialectSchema = z.enum(TARGET_DIALECT_IDS as [TargetDialect, ...TargetDialect[]]);
export const listenerModeSchema = z.enum(LISTENER_MODE_IDS as [ListenerMode, ...ListenerMode[]]);
export const targetLangSchema = z.enum(TARGET_LANG_IDS as [TargetLang, ...TargetLang[]]);

export const glossaryEntrySchema = z
  .object({
    term: z.string().trim().min(1).max(GLOSSARY_LIMITS.maxTermLength),
    arabic: z.string().trim().min(1).max(GLOSSARY_LIMITS.maxArabicLength),
  })
  .strict();

export const glossarySchema = z
  .array(glossaryEntrySchema)
  .max(GLOSSARY_LIMITS.maxEntries)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    for (const [index, entry] of entries.entries()) {
      const key = entry.term.toLocaleLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'term'],
          message: 'duplicate glossary term',
        });
        return;
      }
      seen.add(key);
    }
  });

export const sessionSettingsSchema = z
  .object({
    sourceLang: sourceLangSchema,
    dialect: dialectSchema,
    speakerDialect: dialectSchema.optional(),
  })
  .strict();

export const createSessionSchema = z
  .object({
    settings: sessionSettingsSchema,
    hostName: z.string().trim().min(1).max(60).optional(),
    glossary: glossarySchema.optional(),
  })
  .strict();

export const reportMimeSchema = z.enum(['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg']);

const reportCaptionSchema = z
  .object({
    source: z.string().max(REPORT_LIMITS.maxCaptionSourceChars),
    arabic: z.string().max(REPORT_LIMITS.maxCaptionArabicChars),
    dialect: dialectSchema,
    ts: z.number().finite().nonnegative(),
    sourceLang: z.string().max(16).optional(),
  })
  .strict();

const reportAudioSchema = z
  .object({
    mimeType: reportMimeSchema,
    base64: z
      .string()
      .min(4)
      .max(Math.ceil(REPORT_LIMITS.maxAudioBytes / 3) * 4 + 64),
  })
  .strict();

export const sessionReportSchema = z
  .object({
    hostName: z.string().trim().max(REPORT_LIMITS.maxHostNameChars).optional(),
    settings: sessionSettingsSchema,
    startedAt: z.number().int().nonnegative(),
    endedAt: z.number().int().nonnegative(),
    listenerCount: z.number().int().min(0).max(100_000).optional(),
    captions: z.array(reportCaptionSchema).max(REPORT_LIMITS.maxCaptions),
    audio: reportAudioSchema.optional(),
  })
  .strict();

export const accessCodePayloadSchema = z
  .object({
    code: z.string().trim().min(1).max(128),
  })
  .strict();

const runtimeCodeSchema = z
  .string()
  .trim()
  .min(6)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'use letters, digits, dash or underscore only');

export const accessCodeUpdateSchema = z
  .object({
    accessCode: runtimeCodeSchema,
  })
  .strict();

export const editorCodeUpdateSchema = z
  .object({
    editorCode: runtimeCodeSchema,
  })
  .strict();

export const transcribeChunkSchema = z
  .object({
    audio: z
      .object({
        encoding: z.literal('pcm_s16le'),
        sampleRate: z.literal(AUDIO_IN_SAMPLE_RATE),
        base64: z.string().min(4).max(TRANSCRIBE_LIMITS.maxBase64Chars),
      })
      .strict(),
  })
  .strict();

export const hostCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('update-settings'), settings: sessionSettingsSchema }).strict(),
  z.object({ type: z.literal('update-glossary'), glossary: glossarySchema }).strict(),
  z.object({ type: z.literal('end-session') }).strict(),
  z.object({ type: z.literal('transcript'), text: z.string().min(1).max(5000), language: z.string().optional() }).strict(),
  z.object({ type: z.literal('browser-stt-error'), code: z.string().trim().min(1).max(64).optional() }).strict(),
  z.object({ type: z.literal('browser-stt-activity') }).strict(),
  z.object({ type: z.literal('reset-session-context') }).strict(),
]);

export const listenerCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('set-mode'), mode: listenerModeSchema }).strict(),
  z.object({ type: z.literal('set-lang'), lang: targetLangSchema }).strict(),
  z.object({ type: z.literal('set-dialect'), dialect: dialectSchema }).strict(),
  z.object({ type: z.literal('leave') }).strict(),
]);

export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'invalid value';
  const path = issue.path.join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}
