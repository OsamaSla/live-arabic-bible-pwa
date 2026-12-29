import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  DEFAULT_SETTINGS,
  REPORT_LIMITS,
  SOURCE_LANGS,
  TARGET_DIALECT_IDS,
  WS_CLOSE,
  type CaptionEvent,
  type CreateSessionRequest,
  type CreateSessionResponse,
  type GlossaryEntry,
  type PublicConfig,
  type ServerEvent,
  type SessionContext,
  type SessionSettings,
  type SourceLang,
  type TargetDialect,
} from '@assembly/shared';
import {
  ApiError,
  createSession,
  fetchPublicConfig,
  relayWsUrl,
  sendSessionReport,
  transcribeSessionChunk,
} from '../lib/api';
import { ChunkSttFallback, isAudiblePcm } from '../lib/chunkStt';
import { AppError, describeError } from '../lib/errors';
import { env } from '../env';
import {
  describeAuthError,
  loadFirebase,
  type FirebaseBundle,
  type WebUser,
} from '../lib/firebase';
import { MicCapture } from '../lib/audio/capture';
import { SessionRecorder } from '../lib/audio/recorder';
import { dbToLevel } from '../lib/audio/pcm';
import {
  audioExtensionForMime,
  buildReportPayload,
  downloadBlob,
  formatBytes,
  formatTranscriptText,
  sessionFileBase,
  type EndedReportData,
} from '../lib/report';
import {
  BrowserStt,
  languageCodeForRecognition,
  recognitionLangForSource,
  shouldUseServerSttFirst,
} from '../lib/speech';
import { joinUrlFor } from '../lib/room';
import { readStored, writeStored, toArabicDigits } from '../lib/format';
import { cleanGlossary, glossaryEquals, parseStoredGlossary, serializeGlossary } from '../lib/glossary';
import { useRelay } from '../hooks/useRelay';
import { useWakeLock } from '../hooks/useWakeLock';
import type { ReconnectingSocket, RelayConnState, RelayStateInfo } from '../lib/socket';
import { Banner } from '../components/Banner';
import { CaptionsFeed } from '../components/CaptionsFeed';
import { GlossaryEditor } from '../components/GlossaryEditor';
import {
  DialectChips,
  DialectSelect,
  SourceLangChips,
  SourceLangSelect,
} from '../components/Pickers';
import { QrPanel } from '../components/QrPanel';
import {
  IconBook,
  IconCaptions,
  IconCheck,
  IconCopy,
  IconDownload,
  IconFullscreen,
  IconFullscreenExit,
  IconHeadphones,
  IconLink,
  IconMic,
  IconMicOff,
  IconPause,
  IconPlay,
  IconQr,
  IconRefresh,
  IconSend,
  IconShare,
  IconShield,
  IconSliders,
  IconStop,
  IconUsers,
  IconX,
  LogoMark,
} from '../components/icons';

type Phase = 'setup' | 'starting' | 'studio' | 'ended';

type EndReason =
  | 'host-ended'
  | 'host-timeout'
  | 'expired'
  | 'server-shutdown'
  | 'replaced'
  | 'server-lost';

interface SessionHandle extends CreateSessionResponse {
  joinUrl: string;
  /** True once the Firestore metadata document was created successfully. */
  docMirrored: boolean;
}

interface EndedInfo {
  code: string;
  joinUrl: string;
  reason: EndReason;
}

const LS_NAME = 'lat.host.name';
const LS_LANG = 'lat.host.sourceLang';
const LS_FONT = 'lat.fontSize';
const LS_GLOSSARY = 'lat.host.glossary';
const LS_RECORD = 'lat.host.record';
const LS_SPEAKER_DIALECT = 'lat.host.speakerDialect';
/** Base Arabic dialect for captions/transcripts (listeners pick their own dialect). */
const HOST_DIALECT: TargetDialect = 'msa';

const DEFAULT_FONT = 24;
const MIN_FONT = 16;
const MAX_FONT = 40;

function endReasonText(reason: EndReason): string {
  switch (reason) {
    case 'host-ended':
      return 'أنهيت الجلسة. شكرًا لخدمتك — نراكم في جلسة قادمة.';
    case 'host-timeout':
      return 'انتهت الجلسة لأن اتصال المحاضر انقطع مدة أطول من المهلة المسموحة.';
    case 'expired':
      return 'انتهت المدة القصوى المحددة للجلسة.';
    case 'server-shutdown':
      return 'أُعيد تشغيل خادم البث فانتهت الجلسة.';
    case 'replaced':
      return 'فُتحت هذه الجلسة من جهاز محاضر آخر، فأُوقفت هذه النسخة.';
    case 'server-lost':
    default:
      return 'انقطع الاتصال بخادم البث ولم يعد بالإمكان متابعة الجلسة.';
  }
}

function clampFont(value: number): number {
  return Math.max(MIN_FONT, Math.min(MAX_FONT, Math.round(value)));
}

interface TranscribeFailureInfo {
  code: string;
  status: number | null;
  /** Provider/network hiccups are retried without abandoning chunk mode. */
  transient: boolean;
}

function classifyTranscribeFailure(error: unknown): TranscribeFailureInfo {
  if (error instanceof ApiError) {
    const status = error.status > 0 ? error.status : null;
    const code = error.code || (status ? String(status) : 'network');
    const transient =
      status === null ||
      status === 429 ||
      status >= 500 ||
      code === 'provider_rate_limited' ||
      code === 'provider_unavailable' ||
      code === 'rate_limited' ||
      code === 'network' ||
      code === 'stt_failed';
    return { code, status, transient };
  }
  if (error instanceof Error) {
    return { code: error.name || 'error', status: null, transient: false };
  }
  return { code: 'error', status: null, transient: false };
}

function transcribeFailureNotice(info: TranscribeFailureInfo): string {
  if (info.status === 429 || info.code === 'provider_rate_limited' || info.code === 'rate_limited') {
    return `خدمة التعرّف على الكلام مزدحمة مؤقتًا (${info.code})؛ ستُستأنف الترجمة تلقائيًا مع الجملة التالية.`;
  }
  if (info.status !== null && info.status >= 500) {
    return `خدمة التعرّف على الكلام غير متاحة مؤقتًا (${info.code})؛ ستُستأنف الترجمة تلقائيًا مع الجملة التالية.`;
  }
  return `تعذّر إرسال الجملة إلى الخادم (${info.code})؛ ستُستأنف الترجمة تلقائيًا مع الجملة التالية.`;
}

function initialSourceLang(): SourceLang {
  const stored = readStored(LS_LANG);
  return stored && SOURCE_LANGS.some((l) => l.code === stored)
    ? (stored as SourceLang)
    : DEFAULT_SETTINGS.sourceLang;
}

function initialSpeakerDialect(): TargetDialect {
  const stored = readStored(LS_SPEAKER_DIALECT);
  return stored && (TARGET_DIALECT_IDS as readonly string[]).includes(stored)
    ? (stored as TargetDialect)
    : 'msa';
}

function initialFont(): number {
  const stored = Number(readStored(LS_FONT));
  return Number.isFinite(stored) && stored > 0 ? clampFont(stored) : DEFAULT_FONT;
}

function HostTopBar() {
  return (
    <header className="topbar container-narrow">
      <Link to="/" className="brand brand-sm" aria-label="ترجمة مباشرة — الصفحة الرئيسية">
        <LogoMark size={36} />
        <span className="brand-text">
          <span className="brand-name">ترجمة مباشرة</span>
          <span className="brand-sub">للمحاضر</span>
        </span>
      </Link>
      <Link to="/join" className="btn btn-ghost btn-sm">
        <IconHeadphones size={16} />
        <span>للمستمعين</span>
      </Link>
    </header>
  );
}

/**
 * /host — speaker studio.
 * Setup (language, optional sign-in) -> live studio (room code, QR,
 * captions, mic meter, pause, live language changes, end session).
 * The Arabic translation dialect is chosen per listener on the join page.
 */
type SttDiagSource = 'web-speech' | 'client' | 'relay' | 'chunk';

interface SttDiagnosticEntry {
  id: number;
  at: number;
  source: SttDiagSource;
  type: string;
  code?: string;
  detail?: string;
}

const STT_NO_TRANSCRIPT_TIMEOUT_MS = 4000;

const STT_DIAG_SOURCE_LABELS: Record<SttDiagSource, string> = {
  'web-speech': 'المتصفح',
  client: 'التبديل',
  relay: 'الخادم',
  chunk: 'المقاطع',
};

const formatDiagTime = (at: number): string => new Date(at).toTimeString().slice(0, 8);

export default function HostPage() {
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [cfgError, setCfgError] = useState<string | null>(null);

  const [phase, setPhase] = useState<Phase>('setup');
  const phaseRef = useRef<Phase>('setup');
  const updatePhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const [firebase, setFirebase] = useState<FirebaseBundle | null>(null);
  const firebaseRef = useRef<FirebaseBundle | null>(null);
  const [user, setUser] = useState<WebUser | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [hostName, setHostName] = useState(() => readStored(LS_NAME) ?? '');
  const [sourceLang, setSourceLang] = useState<SourceLang>(initialSourceLang);
  /** Spoken Arabic dialect of the speaker (recognition locale + echo/restyle hint). */
  const [speakerDialect, setSpeakerDialect] = useState<TargetDialect>(initialSpeakerDialect);
  const [glossary, setGlossary] = useState<GlossaryEntry[]>(() =>
    parseStoredGlossary(readStored(LS_GLOSSARY)),
  );
  const [appliedGlossary, setAppliedGlossary] = useState<GlossaryEntry[]>([]);
  const [startError, setStartError] = useState<string | null>(null);
  const [cfgLoaded, setCfgLoaded] = useState(false);

  const [session, setSession] = useState<SessionHandle | null>(null);
  const sessionRef = useRef<SessionHandle | null>(null);
  const [settings, setSettings] = useState<SessionSettings>({ ...DEFAULT_SETTINGS });
  const [captions, setCaptions] = useState<CaptionEvent[]>([]);
  const [listeners, setListeners] = useState(0);
  const [demoMode, setDemoMode] = useState(false);
  const [sessionContext, setSessionContext] = useState<SessionContext | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [copied, setCopied] = useState<'link' | 'code' | null>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const [level, setLevel] = useState(0);
  const [fontSize, setFontSize] = useState(initialFont);
  const [notice, setNotice] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const endingRef = useRef(false);
  const [endedInfo, setEndedInfo] = useState<EndedInfo | null>(null);

  const captureRef = useRef<MicCapture | null>(null);
  const sttRef = useRef<BrowserStt | null>(null);
  const chunkSttRef = useRef<ChunkSttFallback | null>(null);
  const clientSttRef = useRef(false);
  const sttFallbackAvailableRef = useRef(false);
  const sttFallbackActiveRef = useRef(false);
  const serverSttDirectRef = useRef(false);
  const wsRelayFallbackRef = useRef(false);
  const wsPcmStreamRef = useRef(false);
  const previewOnlyRef = useRef(false);
  const pendingSttErrorRef = useRef<string | null>(null);
  const pendingChunkReasonRef = useRef<string | null>(null);
  const noTranscriptTimerRef = useRef<number | null>(null);
  const chunkFailuresRef = useRef(0);
  const previewTimerRef = useRef<number | null>(null);
  const lastSttActivityRef = useRef(0);
  const relaySocketRef = useRef<ReconnectingSocket | null>(null);
  const wake = useWakeLock(phase === 'studio');

  // Host-only fast preview (optional browser Web Speech) and listening/translating state.
  const [previewText, setPreviewText] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [segmentSttActive, setSegmentSttActive] = useState(false);
  const [wsFallbackActive, setWsFallbackActive] = useState(false);
  const [lastSttErrorCode, setLastSttErrorCode] = useState<string | null>(null);

  // STT diagnostics shown in the studio (state transitions + exact error codes;
  // never transcript text or audio).
  const [sttDiagnostics, setSttDiagnostics] = useState<SttDiagnosticEntry[]>([]);
  const [sttDiagOpen, setSttDiagOpen] = useState(false);
  const sttDiagIdRef = useRef(0);

  // Optional local recording + saved-session report state.
  const [recordAudio, setRecordAudio] = useState<boolean>(() => readStored(LS_RECORD) !== '0');
  const [recording, setRecording] = useState(false);
  const recorderRef = useRef<SessionRecorder | null>(null);
  const hostTokenRef = useRef<string | null>(null);
  const transcriptRef = useRef<Map<number, CaptionEvent>>(new Map());
  const startedAtRef = useRef(0);
  const metaRef = useRef<{ hostName: string; settings: SessionSettings; listeners: number }>({
    hostName: '',
    settings: { ...DEFAULT_SETTINGS },
    listeners: 0,
  });
  const [endedReport, setEndedReport] = useState<EndedReportData | null>(null);
  const [reportStatus, setReportStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [reportMessage, setReportMessage] = useState<string | null>(null);
  const [emailedTo, setEmailedTo] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const canFullscreen =
    typeof document !== 'undefined' &&
    typeof document.documentElement.requestFullscreen === 'function';

  useEffect(() => {
    metaRef.current = { hostName, settings, listeners };
  }, [hostName, settings, listeners]);

  // Track Fullscreen API state (focus mode button in the studio).
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Close the studio details panel with Escape.
  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPanelOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [panelOpen]);

  // Warn before accidentally closing/refreshing an active studio tab.
  useEffect(() => {
    if (phase !== 'studio') return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [phase]);

  // Mobile browsers can suspend the AudioContext while hidden; resume it on return.
  useEffect(() => {
    if (phase !== 'studio') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void captureRef.current?.resumeContext();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [phase]);

  const FALLBACK_SWITCH_NOTICE =
    'تعذّر التعرّف على الكلام داخل المتصفح. تم التبديل تلقائيًا إلى التعرّف على الكلام عبر الخادم؛ ستظهر الترجمة بعد لحظات.';
  const SERVER_STT_NOTICE =
    'يعمل التعرّف على الكلام على هذا الجهاز على شكل جمل كاملة؛ ستظهر الترجمة بعد توقّفك عن الكلام.';

  function clearPreview(): void {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    setPreviewText('');
  }

  function showPreview(text: string): void {
    const clean = text.trim();
    if (!clean) return;
    setPreviewText(clean);
    if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null;
      setPreviewText('');
    }, 4500);
  }

  function handleFlushSegment(): void {
    const fallback = chunkSttRef.current;
    if (!fallback) return;
    const sent = fallback.flush();
    pushSttDiag('client', 'manual-flush', { detail: sent ? 'sent' : 'empty' });
  }

  function handleResetSessionContext(): void {
    const sent = relaySocketRef.current?.sendJson({ type: 'reset-session-context' }) ?? false;
    if (!sent) {
      setNotice('تعذّر إعادة ضبط السياق الآن لأن الاتصال غير مستقر. أعد المحاولة بعد عودة الاتصال.');
      return;
    }
    setSessionContext(null);
  }

  function pushSttDiag(
    source: SttDiagSource,
    type: string,
    extra?: { code?: string; detail?: string },
  ): void {
    const entry: SttDiagnosticEntry = {
      id: (sttDiagIdRef.current += 1),
      at: Date.now(),
      source,
      type,
      ...(extra?.code ? { code: extra.code } : {}),
      ...(extra?.detail ? { detail: extra.detail } : {}),
    };
    try {
      // Safe diagnostics only: never log transcript text, audio or tokens.
      // eslint-disable-next-line no-console
      console.info('[stt]', source, type, entry.code ?? '-', entry.detail ?? '');
    } catch {
      // ignore
    }
    if (
      extra?.code &&
      (type === 'error' ||
        type === 'chunk-error' ||
        type === 'start-failed' ||
        type === 'relay-fallback' ||
        type === 'preview-error')
    ) {
      setLastSttErrorCode(extra.code);
    }
    setSttDiagnostics((prev) => {
      const next = [...prev, entry];
      return next.length > 60 ? next.slice(next.length - 60) : next;
    });
    if (
      type.includes('fallback') ||
      type.includes('timeout') ||
      type === 'error' ||
      type === 'chunk-error' ||
      type === 'start-failed'
    ) {
      setSttDiagOpen(true);
    }
  }

  function stopNoTranscriptWatchdog(): void {
    if (noTranscriptTimerRef.current !== null) {
      window.clearTimeout(noTranscriptTimerRef.current);
      noTranscriptTimerRef.current = null;
    }
  }

  /** Arms the 4 s desktop watchdog once audible speech starts without a transcript. */
  function armNoTranscriptWatchdog(): void {
    if (noTranscriptTimerRef.current !== null) return;
    if (!clientSttRef.current || sttFallbackActiveRef.current || pausedRef.current) return;
    if (!sttFallbackAvailableRef.current || !sttRef.current) return;
    noTranscriptTimerRef.current = window.setTimeout(() => {
      noTranscriptTimerRef.current = null;
      if (phaseRef.current !== 'studio' || pausedRef.current) return;
      if (sttFallbackActiveRef.current || !clientSttRef.current) return;
      if (!sttFallbackAvailableRef.current) return;
      pushSttDiag('client', 'no-transcript-timeout', { detail: `${STT_NO_TRANSCRIPT_TIMEOUT_MS}ms` });
      activateServerFallback('no-transcript');
    }, STT_NO_TRANSCRIPT_TIMEOUT_MS);
  }

  function stopChunkStt(): void {
    const fallback = chunkSttRef.current;
    chunkSttRef.current = null;
    if (fallback) fallback.stop();
  }

  /**
   * Primary server transcription: complete utterance segments cut at pauses
   * (≤ 15 s, manual flush) from the mic's PCM frames. Audio segments go to the
   * relay STT endpoint, which pushes STT → translation → broadcast.
   */
  function startChunkStt(reason: string): boolean {
    if (chunkSttRef.current) return true;
    if (!sttFallbackAvailableRef.current) return false;
    const active = sessionRef.current;
    const token = hostTokenRef.current;
    if (!active || !token || !captureRef.current || !ChunkSttFallback.isSupported()) return false;
    stopNoTranscriptWatchdog();
    chunkFailuresRef.current = 0;
    const fallback = new ChunkSttFallback({
      onChunk: async (pcm) => {
        const retryDelays = [0, 2000, 5000];
        let lastError: unknown = null;
        for (let attempt = 0; attempt < retryDelays.length; attempt += 1) {
          if (phaseRef.current !== 'studio' || chunkSttRef.current !== fallback) return;
          const delay = retryDelays[attempt] ?? 0;
          if (delay > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
          if (phaseRef.current !== 'studio' || chunkSttRef.current !== fallback) return;
          try {
            const result = await transcribeSessionChunk(active.code, token, pcm);
            chunkFailuresRef.current = 0;
            setLastSttErrorCode(null);
            setNotice((current) =>
              current &&
              (current.startsWith('خدمة التعرّف') ||
                current.startsWith('تعذّر إرسال الجملة') ||
                current.startsWith('خدمة الترجمة'))
                ? null
                : current,
            );
            if (phaseRef.current === 'studio' && chunkSttRef.current === fallback) {
              pushSttDiag('relay', 'chunk-result', {
                detail: result.text.trim() ? 'text' : 'empty',
              });
            }
            return;
          } catch (err) {
            lastError = err;
            const info = classifyTranscribeFailure(err);
            if (!info.transient) break;
            if (attempt < retryDelays.length - 1) {
              pushSttDiag('client', 'chunk-retry', {
                code: info.code,
                detail: `${retryDelays[attempt + 1]}ms`,
              });
              setLastSttErrorCode(info.code);
              setNotice(transcribeFailureNotice(info).replace('ستُستأنف الترجمة تلقائيًا مع الجملة التالية.', 'تجري إعادة المحاولة تلقائيًا…'));
              continue;
            }
            // Provider rate-limit/overload: keep chunk mode (WS streaming uses
            // the same provider) and let the next utterance try again.
            pushSttDiag('relay', 'chunk-error', {
              code: info.code,
              detail: 'retries-exhausted',
            });
            setLastSttErrorCode(info.code);
            setNotice(transcribeFailureNotice(info));
            return;
          }
        }
        // Non-transient error (e.g. old relay without /transcribe): let the
        // fallback handler count it and switch to WS streaming after 2 failures.
        if (lastError) throw lastError;
      },
      onDiagnostic: (event) => {
        pushSttDiag('chunk', event.type, {
          ...(event.type === 'chunk-error' ? { code: event.detail ?? 'error' } : {}),
          ...(event.detail && event.type !== 'chunk-error' ? { detail: event.detail } : {}),
        });
      },
      onSpeechChange: (nextSpeaking) => setSpeaking(nextSpeaking),
      onPendingChange: (pending) => setTranslating(pending > 0),
      onError: (error) => {
        if (chunkSttRef.current !== fallback) return;
        chunkFailuresRef.current += 1;
        const info = classifyTranscribeFailure(error);
        pushSttDiag('chunk', 'chunk-error', {
          code: info.code,
          detail: error.message.slice(0, 120),
        });
        if (chunkFailuresRef.current >= 2) {
          startRelayWsFallback('chunk-failed');
        } else {
          setNotice(`تعذّر إرسال الجملة إلى الخادم (${info.code})؛ تجري إعادة المحاولة تلقائيًا.`);
        }
      },
      segmenter: {
        // Record until the speaker pauses (~1.4 s), capped at 15 s; manual flush sends sooner.
        endSilenceMs: 1400,
        maxSegmentMs: 15_000,
        minSpeechMs: 220,
        preRollMs: 200,
        trailingSilenceMs: 150,
      },
    });
    if (!fallback.start()) {
      pushSttDiag('chunk', 'chunk-error', { code: 'unsupported', detail: 'PCM' });
      return false;
    }
    chunkSttRef.current = fallback;
    setSegmentSttActive(true);
    setWsFallbackActive(false);
    sttFallbackActiveRef.current = true;
    wsRelayFallbackRef.current = false;
    wsPcmStreamRef.current = false;
    fallback.setPaused(pausedRef.current);
    pushSttDiag('client', 'utterance-stt', { code: reason });
    if (reason === 'mobile' || reason === 'unsupported') setNotice(SERVER_STT_NOTICE);
    else if (reason !== 'utterance') setNotice(FALLBACK_SWITCH_NOTICE);
    return true;
  }

  /** Relay WS streaming fallback (continuous PCM buffer on the relay). */
  function startRelayWsFallback(reason: string): boolean {
    if (!sttFallbackAvailableRef.current) return false;
    stopBrowserStt();
    clearPreview();
    const chunk = chunkSttRef.current;
    chunkSttRef.current = null;
    if (chunk) chunk.stop();
    setSegmentSttActive(false);
    setWsFallbackActive(true);
    setSpeaking(false);
    setTranslating(false);
    stopNoTranscriptWatchdog();
    sttFallbackActiveRef.current = true;
    wsRelayFallbackRef.current = true;
    wsPcmStreamRef.current = true;
    const sent = relaySocketRef.current?.sendJson({ type: 'browser-stt-error', code: reason }) ?? false;
    if (!sent) pendingSttErrorRef.current = reason;
    pushSttDiag('client', 'relay-fallback', { code: reason });
    setNotice(FALLBACK_SWITCH_NOTICE);
    return true;
  }

  /**
   * Moves to server transcription: complete-utterance REST segments when
   * supported, otherwise the relay's PCM streaming fallback.
   */
  function activateServerFallback(reason: string): boolean {
    if (chunkSttRef.current) return true;
    if (!sttFallbackAvailableRef.current) return false;
    stopNoTranscriptWatchdog();
    stopBrowserStt();
    if (ChunkSttFallback.isSupported() && captureRef.current) {
      if (startChunkStt(reason)) return true;
    }
    return startRelayWsFallback(reason);
  }

  /** Creates (once) the host-side Web Speech recognition helper. */
  function ensureBrowserStt(source: SourceLang, dialect: TargetDialect): BrowserStt | null {
    if (sttRef.current) return sttRef.current;
    if (!BrowserStt.isSupported()) return null;
    const stt = new BrowserStt(recognitionLangForSource(source, dialect), {
      onFinal: (text) => {
        stopNoTranscriptWatchdog();
        if (previewOnlyRef.current) {
          // Optional fast preview only: never broadcast; the complete utterance
          // segment goes through server STT → translation → relay broadcast.
          showPreview(text);
          return;
        }
        if (sttFallbackActiveRef.current) return;
        const language = languageCodeForRecognition(stt.lang);
        relaySocketRef.current?.sendJson({ type: 'transcript', text, ...(language ? { language } : {}) });
      },
      onInterim: (text) => {
        if (previewOnlyRef.current) showPreview(text);
      },
      onActivity: () => {
        if (previewOnlyRef.current) {
          stopNoTranscriptWatchdog();
          return;
        }
        if (sttFallbackActiveRef.current || !sttFallbackAvailableRef.current) return;
        stopNoTranscriptWatchdog();
        const now = Date.now();
        if (now - lastSttActivityRef.current < 500) return;
        lastSttActivityRef.current = now;
        relaySocketRef.current?.sendJson({ type: 'browser-stt-activity' });
      },
      onDiagnostic: (event) => {
        pushSttDiag('web-speech', event.type, {
          ...(event.code ? { code: event.code } : {}),
          ...(event.detail ? { detail: event.detail } : {}),
        });
        if (event.type === 'result') stopNoTranscriptWatchdog();
      },
      onError: (_message, code) => {
        const errorCode = code ?? 'unknown';
        if (previewOnlyRef.current) {
          // Preview is optional; server STT keeps working regardless of Web Speech errors.
          pushSttDiag('client', 'preview-error', { code: errorCode });
          return;
        }
        // Any Web Speech failure (including a silent Android recognizer) can
        // fall back to server transcription of the same microphone stream.
        if (activateServerFallback(errorCode)) return;
        // Some mobile browsers cannot share the microphone between getUserMedia
        // (meter/recorder) and the system speech recognizer. Release our capture
        // so recognition can continue; translation matters more than recording.
        if (code === 'audio-capture' && captureRef.current) {
          const capture = captureRef.current;
          captureRef.current = null;
          discardRecorder();
          setLevel(0);
          void capture.stop().then(() => {
            if (phaseRef.current === 'studio' && !pausedRef.current && sttRef.current) {
              setNotice(
                'تم إيقاف التسجيل ومقياس الميكروفون لأن المتصفح لا يسمح باستخدام الميكروفون للتعرّف والتسجيل معًا. الترجمة تعمل الآن.',
              );
              sttRef.current.start();
            }
          });
          return;
        }
        setNotice(`${_message} (${errorCode})`);
      },
    });
    sttRef.current = stt;
    return stt;
  }

  function stopBrowserStt(): void {
    stopNoTranscriptWatchdog();
    sttRef.current?.stop();
    sttRef.current = null;
  }

  // Host glossary edits are kept on this device until a session starts (or is
  // applied live), so recurring names do not need retyping each week.
  const updateGlossaryDraft = useCallback((next: GlossaryEntry[]) => {
    const cleaned = cleanGlossary(next);
    setGlossary(cleaned);
    writeStored(LS_GLOSSARY, serializeGlossary(cleaned));
  }, []);

  /** Server-confirmed glossary (room-state / glossary broadcast) wins. */
  const syncGlossaryFromServer = useCallback((next: GlossaryEntry[]) => {
    const cleaned = cleanGlossary(next);
    setGlossary(cleaned);
    setAppliedGlossary(cleaned);
    writeStored(LS_GLOSSARY, serializeGlossary(cleaned));
  }, []);

  // ------------------------------------------------------------- lifecycle

  useEffect(() => {
    const controller = new AbortController();
    fetchPublicConfig(controller.signal)
      .then((c) => {
        setCfg(c);
        setDemoMode(c.demoMode);
        clientSttRef.current = c.providers.stt === 'browser';
        sttFallbackAvailableRef.current = c.sttFallback === true;
        setCfgError(null);
        setCfgLoaded(true);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setCfgError(describeError(err));
        setCfgLoaded(true);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!env.firebase) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    loadFirebase()
      .then((fb) => {
        if (!active || !fb) return;
        setFirebase(fb);
        firebaseRef.current = fb;
        setUser(fb.currentUser());
        unsubscribe = fb.onChange((next) => {
          if (active) setUser(next);
        });
      })
      .catch(() => undefined);
    return () => {
      active = false;
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Stop the microphone, browser speech recognition and local recorder if the page unmounts mid-session.
  useEffect(
    () => () => {
      const capture = captureRef.current;
      captureRef.current = null;
      if (capture) void capture.stop();
      const stt = sttRef.current;
      sttRef.current = null;
      stt?.stop();
      const chunk = chunkSttRef.current;
      chunkSttRef.current = null;
      if (chunk) chunk.stop();
      stopNoTranscriptWatchdog();
      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder) void recorder.stop();
    },
    [],
  );

  // -------------------------------------------------------------- firebase

  async function handleGoogleSignIn(): Promise<void> {
    if (!firebase || authBusy) return;
    setAuthBusy(true);
    setAuthNotice(null);
    try {
      await firebase.signInGoogle(); // resolves null when it falls back to a redirect
    } catch (err) {
      setAuthNotice(describeAuthError(err) ?? 'تعذّر إكمال تسجيل الدخول. حاول مرة أخرى.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleGuestSignIn(): Promise<void> {
    if (!firebase || authBusy) return;
    setAuthBusy(true);
    setAuthNotice(null);
    try {
      await firebase.signInGuest();
    } catch (err) {
      setAuthNotice(describeAuthError(err) ?? 'تعذّر إكمال الدخول كضيف. حاول مرة أخرى.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleSignOut(): Promise<void> {
    if (!firebase) return;
    try {
      await firebase.signOut();
    } catch {
      // ignore
    }
  }

  // ---------------------------------------------------------- relay wiring

  const relayUrl = useMemo(
    () => (session ? relayWsUrl({ room: session.code, role: 'host', token: session.hostToken }) : null),
    [session],
  );

  const finishSession = useCallback(
    (reason: EndReason) => {
      if (phaseRef.current === 'ended') return;
      const active = sessionRef.current;
      const capture = captureRef.current;
      captureRef.current = null;
      if (capture) void capture.stop();
      stopBrowserStt();
      stopChunkStt();
      stopNoTranscriptWatchdog();
      clearPreview();
      setSegmentSttActive(false);
      setWsFallbackActive(false);
      setLastSttErrorCode(null);
      setSpeaking(false);
      setTranslating(false);
      previewOnlyRef.current = false;
      sttFallbackActiveRef.current = false;
      serverSttDirectRef.current = false;
      wsRelayFallbackRef.current = false;
      wsPcmStreamRef.current = false;
      pendingSttErrorRef.current = null;
      pendingChunkReasonRef.current = null;
      chunkFailuresRef.current = 0;
      lastSttActivityRef.current = 0;
      setSessionContext(null);
      const recorder = recorderRef.current;
      recorderRef.current = null;
      setRecording(false);
      const endedAt = Date.now();
      if (active) {
        const meta = metaRef.current;
        const captions = [...transcriptRef.current.values()].sort((a, b) => a.id - b.id);
        setEndedReport({
          code: active.code,
          hostName: meta.hostName,
          settings: meta.settings,
          startedAt: startedAtRef.current || active.createdAt || endedAt,
          endedAt,
          listenerCount: meta.listeners,
          captions,
          audio: null,
          audioPending: recorder !== null,
        });
        setReportStatus('idle');
        setReportMessage(null);
        setEmailedTo(null);
        if (recorder) {
          void recorder.stop().then((result) => {
            setEndedReport((prev) => {
              if (!prev || prev.code !== active.code) return prev;
              return {
                ...prev,
                audio: result ? { blob: result.blob, mimeType: result.mimeType } : null,
                audioPending: false,
              };
            });
          });
        }
      } else {
        setEndedReport(null);
      }
      if (active && active.docMirrored && firebaseRef.current) {
        void firebaseRef.current.markSessionEnded(active.code);
      }
      sessionRef.current = null;
      updatePhase('ended');
      setEndedInfo(active ? { code: active.code, joinUrl: active.joinUrl, reason } : null);
      setSession(null);
      setEnding(false);
      endingRef.current = false;
      setNotice(null);
      setPaused(false);
      pausedRef.current = false;
      setLevel(0);
      setPanelOpen(false);
      setAppliedGlossary([]);
    },
    [updatePhase],
  );

  function handleSocketState(state: RelayConnState, info: RelayStateInfo | undefined, socket: ReconnectingSocket): void {
    relaySocketRef.current = socket;
    if (phaseRef.current !== 'studio') return;
    if (state === 'open') {
      // Resume streaming microphone audio unless the host paused intentionally.
      captureRef.current?.setPaused(pausedRef.current);
      chunkSttRef.current?.setPaused(pausedRef.current);
      if (clientSttRef.current) {
        if (wsRelayFallbackRef.current) {
          // Relay-side streaming transcription already owns this microphone stream.
          stopBrowserStt();
          stopChunkStt();
          const pending = pendingSttErrorRef.current;
          pendingSttErrorRef.current = null;
          if (pending) socket.sendJson({ type: 'browser-stt-error', code: pending });
        } else if (chunkSttRef.current) {
          // Utterance segment STT is primary; optional Web Speech preview may keep running.
          if (!previewOnlyRef.current) stopBrowserStt();
          else if (!pausedRef.current && sttRef.current && !sttRef.current.active) {
            sttRef.current.start();
          }
        } else if (pausedRef.current) {
          stopBrowserStt();
        } else if (pendingChunkReasonRef.current) {
          const reason = pendingChunkReasonRef.current;
          pendingChunkReasonRef.current = null;
          if (!startChunkStt(reason)) startRelayWsFallback(reason);
        } else if (previewOnlyRef.current && sttRef.current) {
          sttRef.current.start();
        } else if (!previewOnlyRef.current) {
          ensureBrowserStt(settings.sourceLang, settings.speakerDialect ?? speakerDialect)?.start();
        }
      }
      if (endingRef.current) finishSession('host-ended');
    } else if (state === 'connecting' || state === 'reconnecting') {
      captureRef.current?.setPaused(true);
      chunkSttRef.current?.setPaused(true);
      stopNoTranscriptWatchdog();
      // Keep browser speech recognition running across the initial connect and
      // reconnects: restarting it later from socket/timer callbacks runs outside
      // the tap's user activation, which mobile browsers silently reject.
    } else if (state === 'fatal') {
      const code = info?.closeCode ?? 0;
      if (code === WS_CLOSE.REPLACED) finishSession('replaced');
      else if (code === WS_CLOSE.ROOM_ENDED) finishSession('host-ended');
      else finishSession('server-lost');
    } else if (state === 'closed') {
      finishSession(endingRef.current ? 'host-ended' : 'server-lost');
    }
  }

  function handleServerEvent(ev: ServerEvent): void {
    if (phaseRef.current !== 'studio') return;
    switch (ev.type) {
      case 'room-state':
        setSettings(ev.settings);
        setCaptions(ev.history);
        setListeners(ev.listeners);
        setDemoMode(ev.demoMode);
        setSessionContext(ev.sessionContext ?? null);
        syncGlossaryFromServer(ev.glossary ?? []);
        startedAtRef.current = ev.startedAt;
        for (const caption of ev.history) transcriptRef.current.set(caption.id, caption);
        // Browser STT is authoritative from the room state; keep recognition in sync.
        clientSttRef.current = ev.clientStt;
        if (typeof ev.sttFallbackAvailable === 'boolean') {
          sttFallbackAvailableRef.current = ev.sttFallbackAvailable;
        }
        if (ev.settings.speakerDialect) setSpeakerDialect(ev.settings.speakerDialect);
        if (ev.sttFallbackActive) {
          pendingSttErrorRef.current = null;
          if (chunkSttRef.current) {
            // Our own utterance segment STT is what made the relay report active.
            sttFallbackActiveRef.current = true;
            wsRelayFallbackRef.current = false;
            setWsFallbackActive(false);
            if (!previewOnlyRef.current) stopBrowserStt();
          } else {
            sttFallbackActiveRef.current = true;
            wsRelayFallbackRef.current = true;
            wsPcmStreamRef.current = true;
            setWsFallbackActive(true);
            setLastSttErrorCode(ev.sttFallbackActive ? 'room-state' : null);
            pendingChunkReasonRef.current = null;
            stopBrowserStt();
            stopNoTranscriptWatchdog();
            setNotice(FALLBACK_SWITCH_NOTICE);
          }
          pushSttDiag('relay', 'fallback-active', { detail: 'room-state' });
        }
        if (ev.clientStt) {
          if (chunkSttRef.current) {
            // Segment STT is primary; keep optional preview alive on desktop.
            if (previewOnlyRef.current && !pausedRef.current && sttRef.current && !sttRef.current.active) {
              sttRef.current.start();
            }
          } else if (!sttFallbackActiveRef.current && phaseRef.current === 'studio' && !pausedRef.current) {
            const spokenDialect = ev.settings.speakerDialect ?? 'msa';
            const stt = ensureBrowserStt(ev.settings.sourceLang, spokenDialect);
            stt?.setLanguage(recognitionLangForSource(ev.settings.sourceLang, spokenDialect));
            stt?.start();
          } else if (sttFallbackActiveRef.current && !previewOnlyRef.current) {
            stopBrowserStt();
          }
        } else {
          stopBrowserStt();
        }
        break;
      case 'stt-fallback':
        sttFallbackActiveRef.current = true;
        pendingSttErrorRef.current = null;
        pendingChunkReasonRef.current = null;
        stopBrowserStt();
        clearPreview();
        // The relay's 3 s watchdog can fire before browser Web Speech reports
        // activity. Prefer complete-utterance REST segments (1.4 s pause /
        // 15 s cap + glossary keyterms) over the relay's raw WS stream, which
        // finalises on short pauses and splits Arabic phrases.
        if (
          !chunkSttRef.current &&
          sttFallbackAvailableRef.current &&
          ChunkSttFallback.isSupported() &&
          captureRef.current &&
          startChunkStt(ev.reason)
        ) {
          break;
        }
        stopChunkStt();
        wsRelayFallbackRef.current = true;
        wsPcmStreamRef.current = true;
        setSegmentSttActive(false);
        setWsFallbackActive(true);
        setLastSttErrorCode(ev.reason);
        setSpeaking(false);
        setTranslating(false);
        setNotice(FALLBACK_SWITCH_NOTICE);
        pushSttDiag('relay', 'stt-fallback', { code: ev.reason });
        break;
      case 'session-context':
        setSessionContext(ev.context);
        break;
      case 'caption':
        clearPreview();
        if (!transcriptRef.current.has(ev.id)) transcriptRef.current.set(ev.id, ev);
        setCaptions((prev) => {
          if (prev.some((c) => c.id === ev.id)) return prev;
          const next = [...prev, ev];
          return next.length > 80 ? next.slice(next.length - 80) : next;
        });
        break;
      case 'settings': {
        setSettings(ev.settings);
        const spokenDialect = ev.settings.speakerDialect ?? speakerDialect;
        if (ev.settings.speakerDialect) setSpeakerDialect(spokenDialect);
        if (clientSttRef.current && (previewOnlyRef.current || !sttFallbackActiveRef.current)) {
          ensureBrowserStt(ev.settings.sourceLang, spokenDialect)?.setLanguage(
            recognitionLangForSource(ev.settings.sourceLang, spokenDialect),
          );
        }
        break;
      }
      case 'glossary':
        syncGlossaryFromServer(ev.glossary);
        if (notice?.includes('القاموس')) setNotice(null);
        break;
      case 'listener-count':
        setListeners(ev.listeners);
        break;
      case 'room-ended':
        finishSession(ev.reason);
        break;
      case 'error':
        pushSttDiag('relay', 'error', { code: ev.code });
        if (ev.code === 'replaced') {
          finishSession('replaced');
        } else if (ev.code === 'pipeline_unavailable') {
          setNotice('تعذّر تشغيل خط الترجمة على الخادم. تحقّق من إعدادات مزوّدات الخدمة ثم أعد إنشاء الجلسة.');
        } else if (ev.code === 'mt_error') {
          setNotice('تعذّرت ترجمة أحد المقاطع. إن تكرّر ذلك فتحقّق من إعدادات مزوّد الترجمة على الخادم.');
        } else if (ev.code === 'mt_rate_limited' || ev.code === 'mt_unavailable') {
          setNotice(
            ev.code === 'mt_rate_limited'
              ? 'خدمة الترجمة مزدحمة مؤقتًا (mt_rate_limited)؛ قد تتأخر بعض الترجمات. ستُستأنف تلقائيًا مع الجمل التالية.'
              : 'خدمة الترجمة غير متاحة مؤقتًا (mt_unavailable)؛ ستُستأنف تلقائيًا مع الجمل التالية.',
          );
        } else if (ev.code === 'stt_rate_limited' || ev.code === 'stt_unavailable') {
          setNotice(
            ev.code === 'stt_rate_limited'
              ? 'خدمة التعرّف على الكلام مزدحمة مؤقتًا (stt_rate_limited)؛ ستُستأنف الترجمة تلقائيًا مع الجملة التالية.'
              : 'خدمة التعرّف على الكلام غير متاحة مؤقتًا (stt_unavailable)؛ ستُستأنف الترجمة تلقائيًا مع الجملة التالية.',
          );
        } else if (ev.code === 'tts_error') {
          setNotice('تعذّر توليد الصوت لأحد المقاطع، لكن الترجمة النصية ما زالت تصل للمستمعين.');
        } else if (ev.code === 'stt_error') {
          setNotice('تعذّر تفريغ أحد المقاطع الصوتية. تحدّث بوضوح وقرب الهاتف.');
        } else if (ev.code === 'rate_limited') {
          setNotice('أُرسلت بيانات كثيرة خلال وقت قصير؛ خفّف الضجيج حول الميكروفون.');
        } else {
          setNotice('حدث خطأ أثناء الجلسة. الجلسة ما زالت مستمرة إن أمكن.');
        }
        break;
      default:
        break;
    }
  }

  const relay = useRelay({
    enabled: phase === 'studio' && session !== null,
    url: relayUrl,
    onEvent: (ev, socket) => {
      relaySocketRef.current = socket;
      handleServerEvent(ev);
    },
    onState: handleSocketState,
  });

  useEffect(() => {
    relaySocketRef.current = relay.socket;
  }, [relay.socket]);

  // ---------------------------------------------------------------- actions

  async function handleStart(): Promise<void> {
    if (phaseRef.current === 'starting' || !cfgLoaded) return;
    setStartError(null);
    setAuthNotice(null);

    if (cfg?.auth.required && !firebase) {
      setStartError(
        env.firebaseIssue ??
          'يتطلب هذا الخادم تسجيل دخول المحاضر لإنشاء جلسة، لكن إعدادات Firebase غير متاحة في نسخة التطبيق.',
      );
      return;
    }

    const useBrowserStt = cfg?.providers.stt === 'browser' || clientSttRef.current;
    const fallbackAvailable = cfg?.sttFallback === true || sttFallbackAvailableRef.current;
    sttFallbackAvailableRef.current = fallbackAvailable;
    if (useBrowserStt && !BrowserStt.isSupported() && !fallbackAvailable) {
      setStartError('متصفحك لا يدعم التعرّف على الكلام (Web Speech API). استخدم Chrome أو Edge أو Safari.');
      return;
    }

    updatePhase('starting');
    endingRef.current = false;
    setEnding(false);
    setNotice(null);
    setSttDiagnostics([]);
    setSttDiagOpen(false);
    clientSttRef.current = useBrowserStt;
    sttFallbackActiveRef.current = false;
    serverSttDirectRef.current = false;
    wsRelayFallbackRef.current = false;
    wsPcmStreamRef.current = false;
    previewOnlyRef.current = false;
    pendingSttErrorRef.current = null;
    pendingChunkReasonRef.current = null;
    chunkFailuresRef.current = 0;
    lastSttActivityRef.current = 0;
    clearPreview();
    setSegmentSttActive(false);
    setWsFallbackActive(false);
    setLastSttErrorCode(null);
    setSpeaking(false);
    setTranslating(false);
    setSessionContext(null);
    const mobileDirect = shouldUseServerSttFirst();
    // Desktop with an explicit source language uses the browser's streaming
    // SpeechRecognition as authoritative (better Arabic accuracy, no extra
    // Gemini quota). Auto-detect and mobile use server utterance STT with
    // sticky language detection; browser STT on desktop auto is preview only.
    const useServerUtterance =
      useBrowserStt &&
      fallbackAvailable &&
      (mobileDirect || sourceLang === 'auto' || !BrowserStt.isSupported());
    transcriptRef.current = new Map();
    startedAtRef.current = 0;

    // 1) Microphone first, while still inside the tap's user activation (audio unlock).
    const capture = new MicCapture({
      onFrame: (pcm) => {
        // Primary server STT: feed every mic frame to the utterance segmenter.
        chunkSttRef.current?.pushFrame(pcm);
        // Server-STT rooms stream straight to the pipeline. Browser-STT rooms
        // stream PCM only when using the relay's WS streaming fallback.
        if (!clientSttRef.current || wsPcmStreamRef.current) {
          relaySocketRef.current?.sendBinary(pcm);
        }
        // Legacy desktop watchdog (only when browser STT is authoritative and a
        // server fallback is available): audible speech with no transcript for 4 s.
        if (
          clientSttRef.current &&
          !previewOnlyRef.current &&
          !sttFallbackActiveRef.current &&
          !pausedRef.current &&
          sttRef.current &&
          noTranscriptTimerRef.current === null &&
          isAudiblePcm(pcm)
        ) {
          armNoTranscriptWatchdog();
        }
      },
      onLevel: (db) => {
        setLevel(dbToLevel(db));
      },
    });
    try {
      await capture.start();
    } catch (err) {
      setStartError(describeError(err));
      updatePhase('setup');
      return;
    }
    capture.setPaused(true); // silent until the host socket is open

    // Start local recording inside the same tap so the audio survives for saving.
    if (recordAudio) {
      const stream = capture.getMediaStream();
      const recorder = new SessionRecorder();
      const started = stream
        ? recorder.start(stream, {
            onError: () => setNotice('تعذّر تسجيل الصوت؛ سيُحفظ النص فقط.'),
          })
        : false;
      if (started) {
        recorderRef.current = recorder;
        setRecording(true);
      } else {
        setNotice('متصفحك لا يدعم تسجيل الصوت؛ سيُحفظ النص فقط.');
      }
    }

    // STT strategy:
    //  - Server fallback available: complete utterance segments (VAD pause / 15 s
    //    cap / manual flush) are the primary STT; optional Web Speech is a
    //    host-only fast preview on desktop when available.
    //  - No server fallback: browser Web Speech remains authoritative as before.
    //  - Server STT mode: stream PCM straight to the relay pipeline.
    if (useServerUtterance) {
      sttFallbackActiveRef.current = true;
      serverSttDirectRef.current = mobileDirect;
      pendingChunkReasonRef.current = 'utterance';
      wsPcmStreamRef.current = false;
      if (!mobileDirect && BrowserStt.isSupported()) {
        previewOnlyRef.current = true;
        ensureBrowserStt(sourceLang, speakerDialect)?.start();
      } else {
        previewOnlyRef.current = false;
        stopBrowserStt();
      }
      if (mobileDirect) setNotice(SERVER_STT_NOTICE);
    } else if (useBrowserStt) {
      // Explicit desktop source language: Web Speech is authoritative and the
      // mic also streams to the relay so the watchdog fallback has audio ready.
      previewOnlyRef.current = false;
      wsPcmStreamRef.current = fallbackAvailable;
      ensureBrowserStt(sourceLang, speakerDialect)?.start();
    } else {
      previewOnlyRef.current = false;
      wsPcmStreamRef.current = true;
      stopBrowserStt();
    }

    // 2) Identity token when the relay requires auth (or the host chose to sign in).
    let idToken: string | null = null;
    let actingUser: WebUser | null = firebase?.currentUser() ?? user;
    try {
      if (cfg?.auth.required) {
        const fb = await loadFirebase();
        if (!fb) {
          throw new AppError('يتطلب الخادم تسجيل الدخول، لكن إعدادات Firebase غير مكتملة في التطبيق.');
        }
        let signedIn = fb.currentUser();
        if (!signedIn) signedIn = await fb.signInGuest();
        actingUser = signedIn;
        setUser(signedIn);
        idToken = await fb.idToken();
        if (!idToken) throw new AppError('تعذّر الحصول على رمز الدخول. أعد المحاولة.');
      } else if (firebase && actingUser) {
        idToken = await firebase.idToken();
      }
    } catch (err) {
      void capture.stop();
      stopBrowserStt();
      discardRecorder();
      if (err instanceof AppError) setStartError(err.message);
      else setStartError(describeAuthError(err) ?? 'تعذّر التحقق من حسابك. حاول مرة أخرى.');
      updatePhase('setup');
      return;
    }

    // 3) Reserve the room on the relay.
    const nextSettings: SessionSettings = { sourceLang, dialect: HOST_DIALECT, speakerDialect };
    const nextGlossary = cleanGlossary(glossary);
    const payload: CreateSessionRequest = {
      settings: nextSettings,
      hostName: hostName.trim() || undefined,
      ...(nextGlossary.length > 0 ? { glossary: nextGlossary } : {}),
    };
    let created: CreateSessionResponse | null = null;
    try {
      created = await createSession(payload, idToken);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && firebase) {
        const fresh = await firebase.idToken().catch(() => null);
        if (fresh && fresh !== idToken) {
          try {
            created = await createSession(payload, fresh);
          } catch (retryErr) {
            setStartError(describeError(retryErr));
          }
        } else {
          setStartError(describeError(err));
        }
      } else {
        setStartError(describeError(err));
      }
    }
    if (!created) {
      void capture.stop();
      stopBrowserStt();
      discardRecorder();
      updatePhase('setup');
      return;
    }

    hostTokenRef.current = created.hostToken;
    writeStored(LS_NAME, hostName.trim());
    writeStored(LS_LANG, nextSettings.sourceLang);
    writeStored(LS_SPEAKER_DIALECT, speakerDialect);
    writeStored(LS_GLOSSARY, serializeGlossary(nextGlossary));

    const handle: SessionHandle = { ...created, joinUrl: joinUrlFor(created.code), docMirrored: false };
    captureRef.current = capture;
    sessionRef.current = handle;
    setSession(handle);
    setSettings(nextSettings);
    setAppliedGlossary(nextGlossary);
    setCaptions([]);
    setListeners(0);
    setDemoMode(cfg?.demoMode ?? demoMode);
    setPaused(false);
    pausedRef.current = false;
    setLevel(0);
    setPanelOpen(false);
    setCopied(null);
    setNotice(null);
    setEnding(false);
    endingRef.current = false;
    updatePhase('studio');

    const pendingChunkReason = pendingChunkReasonRef.current;
    if (pendingChunkReason) {
      pendingChunkReasonRef.current = null;
      if (!startChunkStt(pendingChunkReason)) startRelayWsFallback(pendingChunkReason);
    }

    // 4) Mirror metadata to Firestore (best effort; never blocks the session).
    const fb = firebaseRef.current;
    if (fb && actingUser) {
      const uid = actingUser.uid;
      void fb
        .saveSession(created.code, uid, hostName.trim() || null, nextSettings, created.expiresAt)
        .then((ok) => {
          handle.docMirrored = ok;
        });
    }
  }

  function discardRecorder(): void {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    setRecording(false);
    if (recorder) void recorder.stop();
  }

  function toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined);
      return;
    }
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  function handleToggleRecord(next: boolean): void {
    setRecordAudio(next);
    writeStored(LS_RECORD, next ? '1' : '0');
  }

  async function handleSendReport(): Promise<void> {
    const report = endedReport;
    const token = hostTokenRef.current;
    if (!report || !token || reportStatus === 'sending') return;
    setReportStatus('sending');
    setReportMessage(null);
    try {
      const { payload, audioIncluded, audioTooLarge } = await buildReportPayload(report);
      const result = await sendSessionReport(report.code, token, payload);
      setReportStatus('sent');
      setEmailedTo(result.emailedTo);
      let message = result.audioAttached
        ? 'تم إرسال النص والتسجيل الصوتي إلى بريدك.'
        : 'تم إرسال النص إلى بريدك.';
      if (audioTooLarge) {
        message += ' لم يُرفق التسجيل لأنه يتجاوز الحد المسموح (20 م.ب) — نزّله من الزر أدناه.';
      } else if (!audioIncluded) {
        message += ' لم يُسجَّل صوت في هذه الجلسة.';
      }
      setReportMessage(message);
    } catch (err) {
      setReportStatus('error');
      setReportMessage(describeError(err));
    }
  }

  function handleDownloadText(): void {
    const report = endedReport;
    if (!report) return;
    const blob = new Blob(['\ufeff', formatTranscriptText(report)], {
      type: 'text/plain;charset=utf-8',
    });
    downloadBlob(blob, `${sessionFileBase(report.code)}.txt`);
  }

  function handleDownloadAudio(): void {
    const report = endedReport;
    if (!report?.audio) return;
    downloadBlob(
      report.audio.blob,
      `${sessionFileBase(report.code)}.${audioExtensionForMime(report.audio.mimeType)}`,
    );
  }

  function applySettings(next: SessionSettings): void {
    setSettings(next);
    const spokenDialect = next.speakerDialect ?? speakerDialect;
    if (clientSttRef.current && (previewOnlyRef.current || !sttFallbackActiveRef.current)) {
      stopNoTranscriptWatchdog();
      ensureBrowserStt(next.sourceLang, spokenDialect)?.setLanguage(
        recognitionLangForSource(next.sourceLang, spokenDialect),
      );
    }
    const sent = relaySocketRef.current?.sendJson({ type: 'update-settings', settings: next }) ?? false;
    if (!sent) setNotice('سيتعذّر تطبيق التغيير الآن لأن الاتصال غير مستقر؛ ستُعتمد إعدادات الجلسة الحالية.');
    const active = sessionRef.current;
    if (sent && active && active.docMirrored && firebaseRef.current) {
      void firebaseRef.current.updateSessionSettings(active.code, next);
    }
  }

  function applyGlossary(): void {
    const next = cleanGlossary(glossary);
    updateGlossaryDraft(next);
    const sent = relaySocketRef.current?.sendJson({ type: 'update-glossary', glossary: next }) ?? false;
    if (!sent) {
      setNotice('تعذّر إرسال القاموس الآن لأن الاتصال غير مستقر. أعد المحاولة بعد عودة الاتصال.');
    }
  }

  function togglePause(): void {
    const next = !pausedRef.current;
    pausedRef.current = next;
    setPaused(next);
    // While offline the capture stays paused; it resumes when the socket reopens.
    captureRef.current?.setPaused(next || relay.state !== 'open');
    chunkSttRef.current?.setPaused(next || relay.state !== 'open');
    if (next) recorderRef.current?.pause();
    else recorderRef.current?.resume();
    if (next) {
      setLevel(0);
      setSpeaking(false);
      clearPreview();
      pushSttDiag('client', 'manual-pause');
    } else {
      pushSttDiag('client', 'manual-resume');
    }
    if (clientSttRef.current) {
      if (next) {
        stopBrowserStt();
      } else if (relay.state === 'open') {
        if (previewOnlyRef.current || !sttFallbackActiveRef.current) {
          ensureBrowserStt(settings.sourceLang, settings.speakerDialect ?? speakerDialect)?.start();
        }
      }
    }
  }

  function applySpeakerDialect(next: TargetDialect): void {
    setSpeakerDialect(next);
    writeStored(LS_SPEAKER_DIALECT, next);
    applySettings({ ...settings, speakerDialect: next });
  }

  function handleEndSession(): void {
    if (endingRef.current) return;
    endingRef.current = true;
    setEnding(true);
    const sent = relaySocketRef.current?.sendJson({ type: 'end-session' }) ?? false;
    if (!sent) {
      finishSession('host-ended');
      return;
    }
    // Safety net if the confirmation never arrives.
    window.setTimeout(() => {
      if (phaseRef.current === 'studio' && endingRef.current) finishSession('host-ended');
    }, 3000);
  }

  function startAnother(): void {
    setEndedInfo(null);
    setEndedReport(null);
    setReportStatus('idle');
    setReportMessage(null);
    setEmailedTo(null);
    hostTokenRef.current = null;
    setSession(null);
    sessionRef.current = null;
    setCaptions([]);
    setListeners(0);
    setAppliedGlossary([]);
    setNotice(null);
    setStartError(null);
    setAuthNotice(null);
    sttFallbackActiveRef.current = false;
    serverSttDirectRef.current = false;
    wsRelayFallbackRef.current = false;
    wsPcmStreamRef.current = false;
    previewOnlyRef.current = false;
    pendingSttErrorRef.current = null;
    pendingChunkReasonRef.current = null;
    chunkFailuresRef.current = 0;
    lastSttActivityRef.current = 0;
    clearPreview();
    setSegmentSttActive(false);
    setWsFallbackActive(false);
    setLastSttErrorCode(null);
    setSpeaking(false);
    setTranslating(false);
    setSessionContext(null);
    setSttDiagnostics([]);
    setSttDiagOpen(false);
    updatePhase('setup');
  }

  async function copyText(text: string, which: 'link' | 'code'): Promise<void> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(which);
      window.setTimeout(() => {
        setCopied((current) => (current === which ? null : current));
      }, 1800);
    } catch {
      setNotice('تعذّر النسخ التلقائي. انسخ النص يدويًا.');
    }
  }

  async function shareLink(): Promise<void> {
    const active = sessionRef.current;
    if (!active) return;
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'انضم إلى جلسة ترجمة مباشرة',
          text: `رمز الجلسة: ${active.code}`,
          url: active.joinUrl,
        });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    await copyText(active.joinUrl, 'link');
  }

  function changeFont(delta: number): void {
    setFontSize((prev) => {
      const next = clampFont(prev + delta);
      writeStored(LS_FONT, String(next));
      return next;
    });
  }

  // ---------------------------------------------------------------- renders

  if (phase === 'setup' || phase === 'starting') {
    const starting = phase === 'starting';
    const authRequiredButMissing = !!cfg?.auth.required && !firebase;
    const showAuthBox = env.firebase !== null;
    return (
      <div className="page page-host">
        <HostTopBar />
        <main className="container-narrow stack-lg">
          <header className="page-head">
            <span className="eyebrow">
              <IconMic size={15} />
              للمحاضر
            </span>
            <h1>ابدأ جلسة ترجمة</h1>
            <p className="page-lead">
              اختر لغة المتحدث ثم اسمح للميكروفون. يظهر رمز QR للمستمعين فور بدء الجلسة، وكل مستمع يختار
              لغة الترجمة واللهجة العربية التي تناسبه.
            </p>
          </header>

          {cfgError ? (
            <Banner
              tone="error"
              title="تعذّر الاتصال بخادم البث"
              detail={`${cfgError} شغّل الخادم المحلي (npm run dev) أو تحقّق من VITE_API_URL.`}
            />
          ) : null}

          {env.firebaseIssue ? (
            <Banner tone="warn" title="إعدادات Firebase غير مكتملة" detail={env.firebaseIssue} />
          ) : null}

          {authRequiredButMissing ? (
            <Banner
              tone="error"
              title="الخادم يتطلب تسجيل الدخول"
              detail="يتطلب هذا الخادم تسجيل دخول المحاضر لإنشاء جلسة، لكن إعدادات Firebase غير موجودة في نسخة التطبيق. أضف متغيّرات VITE_FIREBASE_* ثم أعد البناء."
            />
          ) : null}

          <section className="card stack-md" aria-labelledby="host-setup-title">
            <h2 id="host-setup-title" className="card-title">
              <IconMic size={18} />
              بيانات الجلسة
            </h2>

            <div className="field">
              <label className="field-label" htmlFor="host-name">
                اسم المحاضر <span className="field-optional">(اختياري)</span>
              </label>
              <input
                id="host-name"
                className="input"
                type="text"
                maxLength={40}
                placeholder="مثال: الأخ يوسف"
                autoComplete="name"
                value={hostName}
                disabled={starting}
                onChange={(e) => setHostName(e.target.value)}
              />
            </div>

            <div className="field">
              <span className="field-label">لغة المتحدث</span>
              <SourceLangChips value={sourceLang} onChange={setSourceLang} disabled={starting} />
              <p className="field-hint">
                مع «اكتشاف تلقائي» يتعرّف النظام على لغة كل جملة: العربية، الإنجليزية، الألمانية، العبرية أو
                الفرنسية. لأفضل دقة وسرعة في التعرّف على العربية من الحاسوب، اختر «العربية» بدلًا من الاكتشاف
                التلقائي.
              </p>
              <p className="field-hint field-hint-icon">
                <IconBook size={15} />
                <span>
                  عند الترجمة إلى العربية تُقدَّم صياغة ترجمة فان دايك لاقتباسات الكتاب المقدس. لكل مستمع أن
                  يختار لغة الترجمة (العربية أو الإنجليزية أو الألمانية أو العبرية) واللهجة العربية التي
                  يفضّلها.
                </span>
              </p>
            </div>

            {sourceLang === 'ar' ? (
              <div className="field">
                <span className="field-label">لهجة المتحدث العربية (للتعرّف على الكلام)</span>
                <DialectChips
                  value={speakerDialect}
                  onChange={(next) => {
                    setSpeakerDialect(next);
                    writeStored(LS_SPEAKER_DIALECT, next);
                  }}
                  disabled={starting}
                />
                <p className="field-hint">
                  تخبر المتصفح باللهجة التي يتحدّث بها المحاضر ليضبط التعرّف على الكلام (فصحى/خليجية ←
                  ar-SA، مصرية ← ar-EG، شامية ← ar-LB، مغاربية ← ar-MA). أما لهجة الترجمة فيختارها كل
                  مستمع من صفحته.
                </p>
              </div>
            ) : null}

            <label className="record-option">
              <input
                type="checkbox"
                checked={recordAudio}
                disabled={starting}
                onChange={(e) => handleToggleRecord(e.target.checked)}
              />
              <span className="record-option-text">
                <span className="record-option-title">تسجيل صوت الجلسة لحفظها</span>
                <span className="field-hint">
                  يُسجَّل صوتك على هذا الجهاز فقط داخل المتصفح ليُرفَق مع النص عند حفظ الجلسة أو إرسالها إلى
                  بريدك. لا يُرسَل التسجيل تلقائيًا. إن فعّلت التسجيل فأخبر المستمعين بذلك.
                </span>
              </span>
            </label>

            {showAuthBox ? (
              <div className="auth-box">
                <div className="auth-row">
                  <span className="auth-who">
                    <span className={`auth-dot${user ? ' is-on' : ''}`} />
                    {user
                      ? `مسجّل الدخول: ${user.displayName ?? (user.isAnonymous ? 'ضيف' : (user.email ?? 'مستخدم'))}`
                      : 'لم تسجّل الدخول بعد'}
                  </span>
                  {user && !user.isAnonymous ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={starting}
                      onClick={() => void handleSignOut()}
                    >
                      خروج
                    </button>
                  ) : null}
                </div>
                {(!user || user.isAnonymous) && (
                  <div className="auth-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={authBusy || starting}
                      onClick={() => void handleGoogleSignIn()}
                    >
                      {user?.isAnonymous ? 'ربط الحساب عبر Google' : 'المتابعة عبر Google'}
                    </button>
                    {!user ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={authBusy || starting}
                        onClick={() => void handleGuestSignIn()}
                      >
                        متابعة كضيف
                      </button>
                    ) : null}
                  </div>
                )}
                <p className="field-hint">
                  {cfg?.auth.required
                    ? 'هذا الخادم يتطلب تسجيل الدخول لإنشاء جلسة. إن بدأت دون اختيار فسيتم الدخول تلقائيًا كضيف.'
                    : 'تسجيل الدخول اختياري: يربط ملكية الجلسة بحسابك في Firebase (بيانات وصفية فقط، دون صوت أو نصوص).'}
                </p>
                {authNotice ? (
                  <p className="field-error" role="alert">
                    {authNotice}
                  </p>
                ) : null}
              </div>
            ) : null}

            {startError ? <Banner tone="error" title="تعذّر بدء الجلسة" detail={startError} /> : null}

            <button
              type="button"
              className="btn btn-primary btn-lg btn-block"
              onClick={() => void handleStart()}
              disabled={starting || authRequiredButMissing || !cfgLoaded}
            >
              {starting ? (
                <>
                  <span className="spinner" aria-hidden="true" />
                  جارٍ تجهيز الجلسة…
                </>
              ) : (
                <>
                  <IconMic size={20} />
                  ابدأ الجلسة الآن
                </>
              )}
            </button>
            <p className="field-hint center">
              {recordAudio
                ? 'سيُطلب منك السماح باستخدام الميكروفون. يُسجَّل صوتك على هذا الجهاز لحفظ الجلسة، ولا يُرسَل إلى بريدك إلا عند ضغطك على زر الإرسال.'
                : 'سيُطلب منك السماح باستخدام الميكروفون. الصوت يُبَثّ للمستمعين مباشرة ولا يُسجَّل.'}
            </p>
          </section>

          <section className="card stack-md" aria-labelledby="host-glossary-title">
            <h2 id="host-glossary-title" className="card-title">
              <IconBook size={18} />
              قاموس المصطلحات والأسماء
              <span className="field-optional">(اختياري)</span>
            </h2>
            <p className="field-hint">
              أضف الأسماء أو المصطلحات المتكررة — مثل اسم المحاضر أو الخدمة أو مصطلح يتكرر في التعليم — مع ترجمتها
              العربية المفضّلة، وسيحافظ المترجم عليها طوال الجلسة. يمكنك تعديل القائمة لاحقًا أثناء البث، وتُحفظ على
              هذا الجهاز فقط.
            </p>
            <GlossaryEditor entries={glossary} onChange={updateGlossaryDraft} disabled={starting} />
          </section>

          <div className="info-strip">
            <Link to="/join" className="link-inline">
              <IconHeadphones size={16} />
              هل أنت مستمع؟ انضم برمز الجلسة
            </Link>
          </div>
        </main>
      </div>
    );
  }

  if (phase === 'ended') {
    const info = endedInfo;
    const warn = info?.reason === 'replaced' || info?.reason === 'server-lost';
    const report = endedReport;
    const emailEnabled = cfg?.reporting?.email === true;
    const hasCaptions = !!report && report.captions.length > 0;
    const audioSize = report?.audio?.blob.size ?? 0;
    const audioTooLarge = audioSize > REPORT_LIMITS.maxAudioBytes;
    return (
      <div className="page page-host">
        <HostTopBar />
        <main className="container-narrow stack-lg">
          <section className="card ended-card stack-md">
            <div className={`ended-icon${warn ? ' is-warn' : ''}`}>
              <IconStop size={26} />
            </div>
            <h1>انتهت الجلسة</h1>
            {info ? <p className="ended-reason">{endReasonText(info.reason)}</p> : null}
            {info ? (
              <p className="ended-meta">
                رمز الجلسة: <strong dir="ltr">{info.code}</strong>
              </p>
            ) : null}
            <p className="field-hint">
              لم يعد المستمعون يستقبلون الترجمة. يمكنك بدء جلسة جديدة برمز جديد فورًا.
            </p>
            <div className="ended-actions">
              <button type="button" className="btn btn-primary btn-lg" onClick={startAnother}>
                <IconRefresh size={18} />
                بدء جلسة جديدة
              </button>
              <Link to="/" className="btn btn-ghost btn-lg">
                العودة للرئيسية
              </Link>
            </div>
          </section>

          {report ? (
            <section className="card report-card stack-md" aria-labelledby="host-report-title">
              <h2 id="host-report-title" className="card-title">
                <IconBook size={18} />
                حفظ الجلسة
              </h2>
              {hasCaptions ? (
                <>
                  <p className="field-hint">
                    احفظ نص الجلسة الأصلي مع الترجمة العربية
                    {audioSize > 0 ? ' والتسجيل الصوتي' : ''} على جهازك، أو أرسلها إلى بريدك.
                  </p>
                  {emailEnabled ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-lg btn-block"
                      onClick={() => void handleSendReport()}
                      disabled={reportStatus === 'sending' || report.audioPending}
                    >
                      {reportStatus === 'sending' ? (
                        <>
                          <span className="spinner" aria-hidden="true" />
                          جارٍ إرسال الجلسة…
                        </>
                      ) : (
                        <>
                          <IconSend size={18} />
                          {audioSize > 0 && !audioTooLarge
                            ? 'إرسال النص والتسجيل إلى بريدي'
                            : 'إرسال النص إلى بريدي'}
                        </>
                      )}
                    </button>
                  ) : (
                    <p className="field-hint">
                      إرسال الجلسة إلى البريد غير مفعّل على الخادم حاليًا. يمكنك تنزيل النص
                      {audioSize > 0 ? ' والتسجيل' : ''} أدناه.
                    </p>
                  )}
                  {reportMessage ? (
                    <p
                      className={reportStatus === 'error' ? 'field-error' : 'report-status'}
                      role={reportStatus === 'error' ? 'alert' : 'status'}
                    >
                      {reportMessage}
                      {reportStatus === 'sent' && emailedTo ? ` (${emailedTo})` : ''}
                    </p>
                  ) : null}
                  <div className="report-actions">
                    <button type="button" className="btn btn-secondary" onClick={handleDownloadText}>
                      <IconDownload size={16} />
                      تنزيل النص (.txt)
                    </button>
                    {audioSize > 0 ? (
                      <button type="button" className="btn btn-secondary" onClick={handleDownloadAudio}>
                        <IconDownload size={16} />
                        تنزيل التسجيل ({formatBytes(audioSize)})
                      </button>
                    ) : null}
                  </div>
                  {report.audioPending ? (
                    <p className="field-hint">جارٍ إنهاء التسجيل الصوتي…</p>
                  ) : audioTooLarge ? (
                    <p className="field-hint">
                      التسجيل أكبر من الحد المسموح لإرفاقه بالبريد ({formatBytes(REPORT_LIMITS.maxAudioBytes)})؛
                      سيُرسَل النص فقط. نزّل التسجيل للاحتفاظ به.
                    </p>
                  ) : audioSize === 0 && recordAudio ? (
                    <p className="field-hint">لم يُسجَّل صوت في هذه الجلسة؛ سيُحفظ النص فقط.</p>
                  ) : null}
                </>
              ) : (
                <p className="field-hint">لم تُسجَّل أي ترجمة في هذه الجلسة، لذا لا يوجد ما يُحفظ.</p>
              )}
            </section>
          ) : null}
        </main>
      </div>
    );
  }

  // ---- studio ----
  const activeSession = session;
  if (!activeSession) return null;

  const online = relay.state === 'open';
  const glossaryDirty = !glossaryEquals(glossary, appliedGlossary);
  const statusClass = online ? 'is-live' : relay.state === 'reconnecting' || relay.state === 'connecting' ? 'is-warn' : 'is-off';
  const statusLabel = online
    ? 'مباشر'
    : relay.state === 'connecting'
      ? 'جارٍ الاتصال…'
      : relay.state === 'reconnecting'
        ? 'إعادة الاتصال…'
        : 'غير متصل';
  const meterLabel = paused
    ? 'الميكروفون متوقف مؤقتًا'
    : !online
      ? 'بانتظار الاتصال…'
      : level > 0.58
        ? 'الصوت مرتفع'
        : level > 0.14
          ? 'الصوت واضح'
          : 'تحدّث الآن…';
  const sttUiState = paused
    ? 'paused'
    : !online
      ? 'waiting'
      : translating
        ? 'translating'
        : wsFallbackActive
          ? 'fallback'
          : speaking
            ? 'speaking'
            : 'listening';
  const sttUiLabel =
    sttUiState === 'paused'
      ? 'الميكروفون متوقف مؤقتًا'
      : sttUiState === 'waiting'
        ? 'بانتظار الاتصال…'
        : sttUiState === 'translating'
          ? 'جارٍ الترجمة…'
          : sttUiState === 'fallback'
            ? 'وضع الاحتياطي مفعّل'
            : sttUiState === 'speaking'
              ? 'يستمع إلى كلامك…'
              : 'يستمع…';
  const sttUiTone =
    sttUiState === 'translating' || sttUiState === 'fallback'
      ? 'pill-amber'
      : sttUiState === 'speaking' || sttUiState === 'listening'
        ? 'pill-teal'
        : '';

  return (
    <div className="page page-host page-studio">
      <header className="studio-top">
        <div className="studio-top-row container-narrow">
          <Link to="/" className="brand brand-sm" aria-label="ترجمة مباشرة — الصفحة الرئيسية">
            <LogoMark size={34} />
          </Link>
          <span className="studio-top-spacer" aria-hidden="true" />
          <button
            type="button"
            className={`icon-btn studio-panel-toggle${panelOpen ? ' is-active' : ''}`}
            onClick={() => setPanelOpen((v) => !v)}
            aria-expanded={panelOpen}
            aria-controls="studio-panel"
            aria-label={panelOpen ? 'إغلاق لوحة المعلومات والإعدادات' : 'فتح لوحة المعلومات والإعدادات'}
            title={panelOpen ? 'إغلاق اللوحة' : 'المعلومات والإعدادات'}
          >
            {panelOpen ? <IconX size={18} /> : <IconSliders size={18} />}
          </button>
        </div>
      </header>

      <main className="studio-main container-narrow">
        {relay.state === 'reconnecting' ? (
          <Banner
            tone="warn"
            spinner
            title="انقطع الاتصال بالخادم — جارٍ إعادة المحاولة"
            detail={
              relay.info?.retryInMs
                ? `المحاولة القادمة خلال ${toArabicDigits(Math.max(1, Math.round(relay.info.retryInMs / 1000)))} ثانية تقريبًا. الصوت متوقف مؤقتًا حتى يعود الاتصال.`
                : 'الصوت متوقف مؤقتًا حتى يعود الاتصال.'
            }
          />
        ) : null}
        {relay.state === 'connecting' ? (
          <Banner tone="info" spinner title="جارٍ الاتصال بغرفة البث…" />
        ) : null}
        {notice ? (
          <Banner tone="warn" title="تنبيه" detail={notice}>
            <button type="button" className="banner-action" onClick={() => setNotice(null)}>
              إخفاء
            </button>
          </Banner>
        ) : null}

        <section className="studio-feed" aria-label="الترجمة الفورية">
          {previewText && !paused ? (
            <p className="stt-preview" dir="auto" aria-label="معاينة سريعة للتعرّف على الكلام">
              <span className="stt-preview-label">معاينة سريعة</span>
              <span className="stt-preview-text">{previewText}</span>
            </p>
          ) : null}
          <CaptionsFeed
            captions={captions}
            fontSize={fontSize}
            showSource
            emptyTitle="بانتظار كلام المحاضر…"
            emptyHint={
              paused
                ? 'الميكروفون متوقف مؤقتًا. اضغط زر المتابعة لاستئناف الإرسال.'
                : segmentSttActive
                  ? 'تحدّث بصوت واضح؛ تُرسَل الجملة كاملة عندما تتوقّف لحظة (أو اضغط «ترجمة الجملة الآن» من لوحة المعلومات).'
                  : 'تحدّث بصوت واضح قرب الهاتف، وستظهر الترجمة العربية هنا بعد لحظات.'
            }
          />
        </section>

        <div className="studio-dock" role="group" aria-label="أدوات المحاضر السريعة">
          <div
            className={`studio-mic${paused ? ' is-paused' : ''}${!online ? ' is-waiting' : ''}`}
            role="meter"
            aria-label="مستوى صوت الميكروفون"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(level * 100)}
            title={meterLabel}
          >
            <span className="studio-mic-icon">
              {paused ? <IconMicOff size={24} /> : <IconMic size={24} />}
            </span>
            <div className="mic-meter-bars" aria-hidden="true">
              {Array.from({ length: 14 }, (_, i) => {
                const threshold = ((i + 1) / 14) * 0.92;
                const lit = !paused && online && level >= threshold;
                return (
                  <span
                    key={i}
                    className={`mic-bar${lit ? ' is-lit' : ''}${i >= 11 ? ' is-hot' : ''}`}
                  />
                );
              })}
            </div>
            <span className="studio-mic-label">{meterLabel}</span>
          </div>

          <div className="studio-rail" role="group" aria-label="أزرار التحكم">
            <button
              type="button"
              className="studio-rail-btn"
              onClick={() => setPanelOpen(true)}
              aria-label="دعوة المستمعين ورمز QR"
              title="دعوة المستمعين"
            >
              <IconQr size={15} />
            </button>
            <button
              type="button"
              className={`studio-rail-btn${paused ? ' is-active' : ''}`}
              onClick={togglePause}
              disabled={ending}
              aria-label={paused ? 'متابعة البث' : 'إيقاف مؤقت'}
              title={paused ? 'متابعة البث' : 'إيقاف مؤقت'}
            >
              {paused ? <IconPlay size={15} /> : <IconPause size={15} />}
            </button>
            <button
              type="button"
              className="studio-rail-btn is-danger"
              onClick={handleEndSession}
              disabled={ending}
              aria-label={ending ? 'جارٍ إنهاء الجلسة' : 'إنهاء الجلسة'}
              title="إنهاء الجلسة"
            >
              {ending ? <span className="spinner spinner-sm" aria-hidden="true" /> : <IconStop size={15} />}
            </button>
          </div>
        </div>
      </main>

      {panelOpen ? (
        <>
          <div
            className="studio-panel-backdrop"
            aria-hidden="true"
            onClick={() => setPanelOpen(false)}
          />
          <aside id="studio-panel" className="studio-panel" aria-label="معلومات الجلسة والإعدادات">
            <div className="studio-panel-head">
              <h2 className="card-title">
                <IconSliders size={17} />
                معلومات الجلسة والإعدادات
              </h2>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPanelOpen(false)}
                aria-label="إغلاق اللوحة"
              >
                <IconX size={18} />
              </button>
            </div>

            <div className="studio-panel-body">
              <section className="studio-panel-section" aria-label="حالة الجلسة">
                <span className="field-label">رمز الجلسة</span>
                <div className="studio-panel-code-row">
                  <button
                    type="button"
                    className="room-code room-code-sm"
                    onClick={() => void copyText(activeSession.code, 'code')}
                    aria-label={`رمز الجلسة ${activeSession.code}. اضغط للنسخ`}
                    title="انسخ رمز الجلسة"
                  >
                    <span dir="ltr">{activeSession.code}</span>
                    {copied === 'code' ? <IconCheck size={16} /> : <IconCopy size={16} />}
                  </button>
                </div>
                <div className="studio-badges">
                  <span className={`status-pill ${statusClass}`}>
                    <span className="status-dot" />
                    {statusLabel}
                  </span>
                  <span
                    className={`pill stt-status-pill ${sttUiTone}`}
                    role="status"
                    aria-live="polite"
                    data-state={sttUiState}
                  >
                    {translating ? (
                      <span className="spinner spinner-sm" aria-hidden="true" />
                    ) : (
                      <span className="stt-listen-dot" aria-hidden="true" />
                    )}
                    <span>{sttUiLabel}</span>
                    {wsFallbackActive && lastSttErrorCode ? (
                      <code className="stt-inline-code" dir="ltr">
                        {lastSttErrorCode}
                      </code>
                    ) : null}
                  </span>
                  <span className="pill">
                    <IconUsers size={14} />
                    المستمعون: {toArabicDigits(listeners)}
                  </span>
                  {sessionContext ? (
                    <span
                      className="pill pill-teal biblical-context-pill"
                      title={sessionContext.summary || sessionContext.topic || sessionContext.passage}
                    >
                      <IconBook size={14} />
                      <span className="biblical-context-pill-text" dir="auto">
                        {[sessionContext.topic, sessionContext.passage].filter(Boolean).join(' — ') ||
                          'سياق الكتاب المقدس'}
                      </span>
                    </span>
                  ) : null}
                  {demoMode ? (
                    <span
                      className="pill pill-amber"
                      title="لم تُضبط مفاتيح مزوّدات حقيقية على الخادم"
                    >
                      وضع تجريبي
                    </span>
                  ) : null}
                  {wake.supported ? (
                    <span className={`pill${wake.active ? ' pill-teal' : ''}`}>
                      <IconShield size={14} />
                      {wake.active ? 'الشاشة تبقى مضاءة' : 'إبقاء الشاشة غير مفعّل'}
                    </span>
                  ) : null}
                  {recording ? (
                    <span
                      className="pill pill-red"
                      title="يُسجَّل صوت هذه الجلسة على هذا الجهاز لحفظها"
                    >
                      <span className="rec-dot" aria-hidden="true" />
                      جارٍ التسجيل
                    </span>
                  ) : null}
                  {canFullscreen ? (
                    <button
                      type="button"
                      className="pill pill-button"
                      onClick={toggleFullscreen}
                      title="ملء الشاشة لتقليل التشتيت (وضع التركيز)"
                    >
                      {fullscreen ? <IconFullscreenExit size={14} /> : <IconFullscreen size={14} />}
                      {fullscreen ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'}
                    </button>
                  ) : null}
                </div>
              </section>

              <section className="card invite-card" aria-labelledby="invite-panel-title">
                <h3 id="invite-panel-title" className="card-title">
                  <IconQr size={17} />
                  دعوة المستمعين
                </h3>
                <QrPanel url={activeSession.joinUrl} code={activeSession.code} />
                <div className="invite-actions">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void copyText(activeSession.joinUrl, 'link')}
                  >
                    {copied === 'link' ? <IconCheck size={16} /> : <IconLink size={16} />}
                    {copied === 'link' ? 'تم نسخ الرابط' : 'انسخ الرابط'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void shareLink()}
                  >
                    <IconShare size={16} />
                    مشاركة
                  </button>
                </div>
              </section>

              <section className="studio-panel-section" aria-label="حجم خط الترجمة">
                <span className="field-label">
                  <IconCaptions size={15} />
                  حجم خط الترجمة
                </span>
                <div className="font-controls" role="group" aria-label="حجم خط الترجمة">
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => changeFont(-2)}
                    aria-label="تصغير خط الترجمة"
                  >
                    أ−
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => changeFont(2)}
                    aria-label="تكبير خط الترجمة"
                  >
                    أ+
                  </button>
                </div>
              </section>

              {segmentSttActive ? (
                <section className="studio-panel-section" aria-label="إرسال الجملة الحالية">
                  <button
                    type="button"
                    className="btn btn-secondary btn-block"
                    onClick={handleFlushSegment}
                    disabled={paused || !online || ending || !speaking}
                    title={
                      speaking
                        ? 'أرسل الجملة الحالية فورًا'
                        : 'ابدأ الكلام أولًا؛ تُرسَل الجملة تلقائيًا عند السكوت'
                    }
                  >
                    <IconSend size={16} />
                    ترجمة الجملة الآن
                  </button>
                  <p className="field-hint">
                    يسجّل النظام جملتك حتى تتوقّف عن الكلام لنحو ثانية ونصف (بحد أقصى ١٥ ثانية) ثم يرسل
                    الجملة كاملة للتعرّف على الكلام والترجمة والبث، لتحسين الدقة وتقليل استهلاك الخدمة.
                    اضغط «ترجمة الجملة الآن» لإرسال ما سجّلته فورًا.
                  </p>
                </section>
              ) : null}

              <section className="studio-panel-section" aria-label="إعدادات الترجمة">
                <div className="controls-settings">
                  <SourceLangSelect
                    value={settings.sourceLang}
                    onChange={(value) => applySettings({ ...settings, sourceLang: value })}
                    disabled={!online || ending}
                  />
                  {settings.sourceLang === 'ar' ? (
                    <DialectSelect
                      id="speaker-dialect"
                      label="لهجة المتحدث (للتعرّف على الكلام)"
                      value={settings.speakerDialect ?? speakerDialect}
                      onChange={applySpeakerDialect}
                      disabled={!online || ending}
                    />
                  ) : null}
                </div>
                <p className="field-hint field-hint-icon">
                  <IconBook size={15} />
                  <span>
                    التغييرات تُطبَّق فورًا على الجمل التالية دون قطع الجلسة. اقتباسات الكتاب المقدس تتبع
                    ترجمة فان دايك عند الترجمة إلى العربية، ولكل مستمع اختيار لغة الترجمة واللهجة العربية
                    من صفحته.
                    {settings.sourceLang === 'ar'
                      ? ' وعند تحدّث المحاضر بلهجة عربية مختلفة عن لهجة المستمع يُعاد صياغة النص وفق لهجة المستمع.'
                      : ''}
                  </span>
                </p>
              </section>

              <section className="biblical-context" aria-label="السياق الكتابي للجلسة">
                <div className="biblical-context-head">
                  <span className="field-label">
                    <IconBook size={15} />
                    السياق الكتابي
                  </span>
                  {sessionContext ? (
                    <button
                      type="button"
                      className="pill pill-button biblical-context-reset"
                      onClick={handleResetSessionContext}
                      disabled={!online || ending}
                      title="مسح السياق الحالي وإعادة اكتشافه من الجمل القادمة"
                    >
                      إعادة ضبط
                    </button>
                  ) : null}
                </div>
                {sessionContext ? (
                  <details className="biblical-context-details">
                    <summary>
                      <span className="biblical-context-topic" dir="auto">
                        {sessionContext.topic || 'سياق الكتاب المقدس'}
                      </span>
                      {sessionContext.passage ? (
                        <span className="biblical-context-passage" dir="auto">
                          {sessionContext.passage}
                        </span>
                      ) : null}
                    </summary>
                    {sessionContext.keyTerms.length > 0 ? (
                      <div className="biblical-context-terms">
                        {sessionContext.keyTerms.map((term, index) => (
                          <span key={`${term}-${index}`} className="chip chip-ghost" dir="auto">
                            {term}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {sessionContext.summary ? (
                      <p className="field-hint biblical-context-summary" dir="auto">
                        {sessionContext.summary}
                      </p>
                    ) : null}
                    <p className="field-hint">
                      يُستخدم الموضوع والفقرة والمفردات لتوجيه الترجمة تلقائيًا، ولا يظهر للمستمعين.
                    </p>
                  </details>
                ) : (
                  <p className="field-hint">
                    يُكتشف الموضوع والفقرة والمفردات تلقائيًا من أول جُمل المحاضر ويُحدَّث دوريًا.
                  </p>
                )}
              </section>

              <div className="studio-glossary">
                <div className="studio-glossary-head">
                  <span className="field-label">
                    <IconBook size={15} />
                    قاموس المصطلحات والأسماء
                  </span>
                  <span className={`pill${glossaryDirty ? ' pill-amber' : ' pill-teal'}`}>
                    {glossaryDirty ? 'غير مطبَّق' : 'مطبَّق'}
                  </span>
                </div>
                <GlossaryEditor
                  entries={glossary}
                  onChange={updateGlossaryDraft}
                  disabled={ending}
                  compact
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm btn-block"
                  onClick={applyGlossary}
                  disabled={!online || ending || !glossaryDirty}
                >
                  {glossaryDirty ? 'تطبيق القاموس على الترجمة' : 'القاموس مطبَّق على الترجمة'}
                </button>
                <p className="field-hint">
                  تُستخدم المصطلحات في الجمل التالية دون قطع الجلسة، وتبقى اقتباسات الكتاب المقدس وفق
                  ترجمة فان دايك.
                </p>
              </div>

              <details
                className="focus-card stt-diag"
                open={sttDiagOpen}
                onToggle={(e) => setSttDiagOpen(e.currentTarget.open)}
              >
                <summary>
                  <IconMic size={15} />
                  <span>تشخيص التعرّف على الكلام</span>
                </summary>
                <p className="field-hint">
                  آخر أحداث التعرّف على الكلام ورموز أخطاء المتصفح والخادم كما وصلت للتطبيق (دون تسجيل
                  أي نصوص أو صوت).
                </p>
                {sttDiagnostics.length === 0 ? (
                  <p className="field-hint">لا توجد أحداث بعد.</p>
                ) : (
                  <ol className="stt-diag-list">
                    {sttDiagnostics.map((entry) => (
                      <li key={entry.id} className="stt-diag-item">
                        <span className="stt-diag-time" dir="ltr">
                          {formatDiagTime(entry.at)}
                        </span>
                        <span className="stt-diag-source">{STT_DIAG_SOURCE_LABELS[entry.source]}</span>
                        <code className="stt-diag-type" dir="ltr">
                          {entry.type}
                        </code>
                        {entry.code ? (
                          <code className="stt-diag-code" dir="ltr">
                            {entry.code}
                          </code>
                        ) : null}
                        {entry.detail ? (
                          <span className="stt-diag-detail" dir="ltr">
                            {entry.detail}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                )}
              </details>

              <details className="focus-card">
                <summary>
                  <IconShield size={15} />
                  <span>وضع التركيز للمحاضر</span>
                </summary>
                <p className="field-hint">
                  التطبيق لا يستطيع منع المكالمات أو الإشعارات نيابةً عنك؛ فعّل وضع التركيز من إعدادات
                  جهازك قبل بدء الجلسة:
                </p>
                <ul className="focus-list">
                  <li>شغّل «عدم الإزعاج» أو «التركيز» وأوقف الإشعارات والمكالمات قدر الإمكان.</li>
                  <li>
                    افتح التطبيق في Chrome أو Edge مباشرة، لا من داخل واتساب أو فيسبوك أو إنستغرام
                    (متصفحاتها المدمجة توقف الميكروفون والتعرّف على الكلام).
                  </li>
                  <li>
                    ثبّت التطبيق على الشاشة الرئيسية (Add to Home Screen) وافتحه منه؛ يعمل كتطبيق
                    مستقل.
                  </li>
                  <li>
                    أبقِ الشاشة مضاءة (شعار «الشاشة تبقى مضاءة» في معلومات الجلسة) ووصّل الجهاز
                    بالشاحن.
                  </li>
                  <li>
                    أوقف «توفير الطاقة» إن أمكن؛ فبعض الهواتف توقف الميكروفون عند إطفاء الشاشة أو تبديل
                    التطبيقات.
                  </li>
                  <li>
                    استخدم Wi‑Fi ثابتًا وأغلق التطبيقات الثقيلة، واستعمل زر «ملء الشاشة» أعلاه لتقليل
                    التشتيت.
                  </li>
                  <li>أبقِ «تسجيل صوت الجلسة» مفعّلًا كنسخة احتياطية إن انقطعت الجلسة.</li>
                </ul>
              </details>
            </div>
          </aside>
        </>
      ) : null}
    </div>
  );
}
