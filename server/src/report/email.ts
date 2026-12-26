import {
  SOURCE_LANGS,
  TARGET_DIALECTS,
  type ReportCaption,
  type SessionSettings,
} from '@assembly/shared';
import { toError } from '../providers/http';

export interface PreparedReport {
  code: string;
  hostName: string | null;
  settings: SessionSettings;
  startedAt: number;
  endedAt: number;
  listenerCount: number | null;
  captions: ReportCaption[];
  audio: { bytes: Buffer; mimeType: string; fileName: string } | null;
}

export interface ReportEmailContent {
  subject: string;
  text: string;
  html: string;
}

export class EmailSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailSendError';
  }
}

const MIME_EXTENSIONS: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
};

export function audioExtensionForMime(mimeType: string): string {
  return MIME_EXTENSIONS[mimeType.toLowerCase()] ?? 'webm';
}

/** Deterministic attachment name derived from the validated room code (never client input). */
export function reportAudioFileName(code: string, mimeType: string): string {
  return `session-${code}.${audioExtensionForMime(mimeType)}`;
}

const VERSE_REF = /([٠-٩0-9]+)\s*[:：]\s*([٠-٩0-9]+)/g;
const AR_DIGIT = /[٠-٩]/;

/**
 * Formats chapter:verse references for the text direction. In RTL text the
 * bidi algorithm would otherwise display "٣:١٦" so an Arabic reader sees the
 * verse number first (16:3); one space after the chapter number fixes it:
 * يوحنا ٣ :١٦ reads chapter 3, verse 16 right-to-left.
 */
export function formatVerseRefs(text: string, rtl: boolean): string {
  return text.replace(VERSE_REF, (_match, chapter: string, verse: string) =>
    rtl || AR_DIGIT.test(chapter) || AR_DIGIT.test(verse)
      ? `${chapter} :${verse}`
      : `${chapter}:${verse}`,
  );
}

/** "owner@example.com" → "ow***@example.com" (safe to show in the UI). */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const shown = local.slice(0, Math.min(2, Math.max(1, local.length - 1)));
  return `${shown}***@${domain}`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

export function formatOffset(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatUtc(ms: number): string {
  return `${new Date(ms).toISOString().replace('T', ' ').slice(0, 16)} UTC`;
}

function sourceLangLabel(code: string): string {
  return SOURCE_LANGS.find((lang) => lang.code === code)?.labelAr ?? code;
}

function captionLangLabel(caption: ReportCaption, settings: SessionSettings): string {
  const lang = caption.sourceLang ?? settings.sourceLang;
  const found = SOURCE_LANGS.find((item) => item.code === lang);
  if (!found) return '';
  return found.code === 'auto' ? '' : found.labelEn;
}

function dialectLabel(id: string): string {
  return TARGET_DIALECTS.find((dialect) => dialect.id === id)?.labelAr ?? id;
}

/** Builds the plain-text and HTML bodies for a finished session email. Pure and unit-testable. */
export function buildReportEmail(report: PreparedReport): ReportEmailContent {
  const subject = `جلسة ترجمة مباشرة — ${report.code} — ${new Date(report.endedAt).toISOString().slice(0, 10)}`;
  const durationMs = Math.max(0, report.endedAt - report.startedAt);
  const hostName = report.hostName?.trim() || 'غير محدد';
  const audioLine = report.audio
    ? `مرفق (${report.audio.fileName})`
    : 'غير مرفق — لم يُسجَّل صوت هذه الجلسة أو لم يُطلب حفظه';

  const rows: Array<[string, string]> = [
    ['رمز الجلسة', report.code],
    ['المحاضر', hostName],
    ['لغة المتحدث', `${sourceLangLabel(report.settings.sourceLang)} (${report.settings.sourceLang})`],
    ['اللهجة العربية', `${dialectLabel(report.settings.dialect)} (${report.settings.dialect})`],
    ['بداية الجلسة', formatUtc(report.startedAt)],
    ['نهاية الجلسة', formatUtc(report.endedAt)],
    ['المدة', formatOffset(durationMs)],
    ['عدد المقاطع المترجمة', String(report.captions.length)],
  ];
  if (report.listenerCount !== null) rows.push(['المستمعون عند الانتهاء', String(report.listenerCount)]);
  rows.push(['التسجيل الصوتي', audioLine]);

  const textParts: string[] = [
    `جلسة ترجمة مباشرة — ${report.code}`,
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    '— النص الأصلي والترجمة العربية —',
    '',
  ];
  for (const caption of report.captions) {
    const offset = formatOffset(caption.ts - report.startedAt);
    const lang = captionLangLabel(caption, report.settings);
    textParts.push(`[${offset}]${lang ? ` (${lang})` : ''}`);
    textParts.push(formatVerseRefs(caption.source, false));
    textParts.push(formatVerseRefs(caption.arabic, true));
    textParts.push('');
  }

  const htmlRows = rows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 10px 4px 0;color:#64748b;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td><td style="padding:4px 0;color:#0f172a;font-weight:600">${escapeHtml(value)}</td></tr>`,
    )
    .join('');
  const htmlCaptions = report.captions
    .map((caption) => {
      const offset = formatOffset(caption.ts - report.startedAt);
      const lang = captionLangLabel(caption, report.settings);
      return `<div style="margin:0 0 14px;padding:12px 14px;border:1px solid #dbe4f0;border-radius:12px;background:#f8fafc">
  <div style="font-size:12px;color:#64748b;margin-bottom:4px">${escapeHtml(offset)}${lang ? ` · ${escapeHtml(lang)}` : ''}</div>
  <div dir="ltr" style="text-align:left;font-size:14px;color:#475569;line-height:1.7;margin-bottom:6px">${escapeHtml(formatVerseRefs(caption.source, false))}</div>
  <div dir="rtl" style="text-align:right;font-size:18px;color:#0f172a;line-height:1.9">${escapeHtml(formatVerseRefs(caption.arabic, true))}</div>
</div>`;
    })
    .join('');

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:20px;background:#f1f5f9;font-family:'Segoe UI',Tahoma,Arial,sans-serif;direction:rtl">
  <div style="max-width:680px;margin:0 auto;background:#ffffff;border-radius:16px;padding:22px 24px">
    <h1 style="margin:0 0 4px;font-size:20px;color:#0f172a">جلسة ترجمة مباشرة</h1>
    <p style="margin:0 0 16px;color:#64748b;font-size:13px">رمز الجلسة: <strong dir="ltr">${escapeHtml(report.code)}</strong></p>
    <table style="border-collapse:collapse;font-size:14px;margin-bottom:18px">${htmlRows}</table>
    <h2 style="font-size:16px;color:#0f172a;margin:0 0 12px">النص الأصلي والترجمة العربية</h2>
    ${htmlCaptions || '<p style="color:#64748b">لم تُسجَّل أي مقاطع مترجمة في هذه الجلسة.</p>'}
  </div>
</body>
</html>`;

  return { subject, text: textParts.join('\n'), html };
}

export interface SendReportEmailOptions {
  apiKey: string;
  from: string;
  to: string;
  apiUrl: string;
  timeoutMs: number;
  report: PreparedReport;
  fetchImpl?: typeof fetch;
}

/**
 * Sends the finished session (transcript in the body + optional audio attachment)
 * through Resend's REST API. Never logs the message content or API key.
 */
export async function sendReportEmail(opts: SendReportEmailOptions): Promise<{ id: string | null }> {
  const content = buildReportEmail(opts.report);
  const payload: Record<string, unknown> = {
    from: opts.from,
    to: [opts.to],
    subject: content.subject,
    text: content.text,
    html: content.html,
  };
  if (opts.report.audio) {
    payload.attachments = [
      {
        filename: opts.report.audio.fileName,
        content: opts.report.audio.bytes.toString('base64'),
      },
    ];
  }

  let res: Response;
  try {
    const doFetch = opts.fetchImpl ?? fetch;
    res = await doFetch(opts.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch (err) {
    throw new EmailSendError(`email provider unreachable: ${toError(err).message}`);
  }

  const raw = await res.text().catch(() => '');
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(raw) as { message?: string; error?: { message?: string } };
      detail = parsed.message ?? parsed.error?.message ?? detail;
    } catch {
      // non-JSON error body
    }
    throw new EmailSendError(`email provider rejected the message (${res.status}): ${detail.slice(0, 200)}`);
  }

  let id: string | null = null;
  try {
    id = (JSON.parse(raw) as { id?: string }).id ?? null;
  } catch {
    id = null;
  }
  return { id };
}
