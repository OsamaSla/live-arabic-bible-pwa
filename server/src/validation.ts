import { z } from 'zod';
import {
  GLOSSARY_LIMITS,
  LISTENER_MODE_IDS,
  SOURCE_LANG_CODES,
  TARGET_DIALECT_IDS,
  type ListenerMode,
  type SourceLang,
  type TargetDialect,
} from '@assembly/shared';

export const sourceLangSchema = z.enum(SOURCE_LANG_CODES as [SourceLang, ...SourceLang[]]);
export const dialectSchema = z.enum(TARGET_DIALECT_IDS as [TargetDialect, ...TargetDialect[]]);
export const listenerModeSchema = z.enum(LISTENER_MODE_IDS as [ListenerMode, ...ListenerMode[]]);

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
  })
  .strict();

export const createSessionSchema = z
  .object({
    settings: sessionSettingsSchema,
    hostName: z.string().trim().min(1).max(60).optional(),
    glossary: glossarySchema.optional(),
  })
  .strict();

export const hostCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('update-settings'), settings: sessionSettingsSchema }).strict(),
  z.object({ type: z.literal('update-glossary'), glossary: glossarySchema }).strict(),
  z.object({ type: z.literal('end-session') }).strict(),
  z.object({ type: z.literal('transcript'), text: z.string().min(1).max(5000), language: z.string().optional() }).strict(),
]);

export const listenerCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('set-mode'), mode: listenerModeSchema }).strict(),
  z.object({ type: z.literal('leave') }).strict(),
]);

export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'invalid value';
  const path = issue.path.join('.');
  return path ? `${path}: ${issue.message}` : issue.message;
}
