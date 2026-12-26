import {
  REPORT_LIMITS,
  SOURCE_LANGS,
  TARGET_DIALECTS,
  type CaptionEvent,
  type SessionReportRequest,
  type SessionSettings,
} from '@assembly/shared';

export interface ReportAudioData {
  blob: Blob;
  /** Base MIME type, e.g. "audio/webm". */
  mimeType: string;
}

/** Everything needed to save or email a finished session (kept in host memory). */
export interface EndedReportData {
  code: string;
  hostName: string;
  settings: SessionSettings;
  startedAt: number;
  endedAt: number;
  listenerCount: number;
  captions: CaptionEvent[];
  audio: ReportAudioData | null;
  /** True while MediaRecorder is still flushing the final chunks. */
  audioPending: boolean;
}

import { formatVerseRefs } from './bidi';

const AUDIO_EXTENSIONS: Record<string, string> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
};

export function audioExtensionForMime(mimeType: string): string {
  return AUDIO_EXTENSIONS[mimeType.toLowerCase()] ?? 'webm';
}

export function sessionFileBase(code: string): string {
  return `session-${code.replace(/[^A-Za-z0-9_-]/g, '')}`;
}

/** True when the recording is small enough to attach to the session email. */
export function audioWithinEmailLimit(bytes: number): boolean {
  return bytes > 0 && bytes <= REPORT_LIMITS.maxAudioBytes;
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

/** Human-friendly file size for the ended-screen buttons. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
}

function sourceLangLabel(code: string): string {
  return SOURCE_LANGS.find((lang) => lang.code === code)?.labelAr ?? code;
}

function captionLangLabel(caption: CaptionEvent, settings: SessionSettings): string {
  const code = caption.sourceLang ?? settings.sourceLang;
  const found = SOURCE_LANGS.find((lang) => lang.code === code);
  if (!found || found.code === 'auto') return '';
  return found.labelEn;
}

function dialectLabel(id: string): string {
  return TARGET_DIALECTS.find((dialect) => dialect.id === id)?.labelAr ?? id;
}

/** Plain-text transcript saved with the "تنزيل النص" button. */
export function formatTranscriptText(data: EndedReportData): string {
  const hostName = data.hostName.trim() || 'غير محدد';
  const lines: string[] = [
    `جلسة ترجمة مباشرة — ${data.code}`,
    '',
    `المحاضر: ${hostName}`,
    `لغة المتحدث: ${sourceLangLabel(data.settings.sourceLang)} (${data.settings.sourceLang})`,
    `اللهجة العربية: ${dialectLabel(data.settings.dialect)} (${data.settings.dialect})`,
    `بداية الجلسة: ${formatUtc(data.startedAt)}`,
    `نهاية الجلسة: ${formatUtc(data.endedAt)}`,
    `المدة: ${formatOffset(data.endedAt - data.startedAt)}`,
    `عدد المقاطع المترجمة: ${data.captions.length}`,
    '',
    '— النص الأصلي والترجمة العربية —',
    '',
  ];
  for (const caption of data.captions) {
    const offset = formatOffset(caption.ts - data.startedAt);
    const lang = captionLangLabel(caption, data.settings);
    lines.push(`[${offset}]${lang ? ` (${lang})` : ''}`);
    lines.push(formatVerseRefs(caption.source, false));
    lines.push(formatVerseRefs(caption.arabic, true));
    lines.push('');
  }
  return lines.join('\n');
}

/** Reads a Blob as base64 (without the data-URL prefix). */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read recording'));
    reader.readAsDataURL(blob);
  });
}

export interface BuiltReportPayload {
  payload: SessionReportRequest;
  audioIncluded: boolean;
  audioTooLarge: boolean;
}

/** Builds the JSON body for POST /api/sessions/:code/report, attaching audio when within the limit. */
export async function buildReportPayload(data: EndedReportData): Promise<BuiltReportPayload> {
  const payload: SessionReportRequest = {
    ...(data.hostName.trim() ? { hostName: data.hostName.trim() } : {}),
    settings: data.settings,
    startedAt: data.startedAt,
    endedAt: data.endedAt,
    listenerCount: data.listenerCount,
    captions: data.captions.map((caption) => ({
      source: formatVerseRefs(caption.source, false),
      arabic: formatVerseRefs(caption.arabic, true),
      dialect: caption.dialect,
      ts: caption.ts,
      ...(caption.sourceLang ? { sourceLang: caption.sourceLang } : {}),
    })),
  };
  const audio = data.audio;
  if (!audio || audio.blob.size <= 0) {
    return { payload, audioIncluded: false, audioTooLarge: false };
  }
  if (!audioWithinEmailLimit(audio.blob.size)) {
    return { payload, audioIncluded: false, audioTooLarge: true };
  }
  const base64 = await blobToBase64(audio.blob);
  return { payload: { ...payload, audio: { mimeType: audio.mimeType, base64 } }, audioIncluded: true, audioTooLarge: false };
}

/** Triggers a browser download for a Blob (browser only; no-op in unit tests). */
export function downloadBlob(blob: Blob, fileName: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
