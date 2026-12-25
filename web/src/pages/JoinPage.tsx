import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AUDIO_OUT_SAMPLE_RATE,
  DEFAULT_SETTINGS,
  LISTENER_MODES,
  WS_CLOSE,
  normalizeRoomCode,
  type CaptionEvent,
  type ListenerMode,
  type ServerEvent,
  type SessionInfo,
  type SessionSettings,
} from '@assembly/shared';
import { fetchPublicConfig, fetchSessionInfo, relayWsUrl } from '../lib/api';
import { describeError } from '../lib/errors';
import { PcmPlayer } from '../lib/audio/player';
import { BrowserTts } from '../lib/speech';
import { modeHasAudio, modeHasCaptions } from '../lib/mode';
import { sourceLangLabel, dialectLabel } from '../lib/room';
import { readStored, writeStored, toArabicDigits } from '../lib/format';
import { useRelay } from '../hooks/useRelay';
import type { ReconnectingSocket, RelayConnState, RelayStateInfo } from '../lib/socket';
import { Banner } from '../components/Banner';
import { CaptionsFeed } from '../components/CaptionsFeed';
import { ModeCards, ModeSegmented } from '../components/ModePicker';
import { RoomCodeForm } from '../components/RoomCodeForm';
import {
  IconBook,
  IconCaptions,
  IconGlobe,
  IconHeadphones,
  IconLeave,
  IconMic,
  IconPlay,
  IconUsers,
  IconVolume,
  LogoMark,
} from '../components/icons';

type Phase = 'loading' | 'error' | 'lobby' | 'joining' | 'live' | 'ended';

type EndedKind =
  | 'host-ended'
  | 'host-timeout'
  | 'expired'
  | 'server-shutdown'
  | 'room-full'
  | 'not-found'
  | 'already-ended'
  | 'lost';

const LS_MODE = 'lat.listenerMode';
const LS_FONT = 'lat.fontSize';
const DEFAULT_FONT = 26;
const MIN_FONT = 16;
const MAX_FONT = 44;

function clampFont(value: number): number {
  return Math.max(MIN_FONT, Math.min(MAX_FONT, Math.round(value)));
}

function initialMode(): ListenerMode {
  const stored = readStored(LS_MODE);
  return stored && LISTENER_MODES.some((m) => m.id === stored) ? (stored as ListenerMode) : 'audio_captions';
}

function initialFont(): number {
  const stored = Number(readStored(LS_FONT));
  return Number.isFinite(stored) && stored > 0 ? clampFont(stored) : DEFAULT_FONT;
}

function endedTitle(kind: EndedKind): string {
  switch (kind) {
    case 'room-full':
      return 'الجلسة ممتلئة';
    case 'not-found':
      return 'لم نعثر على الجلسة';
    case 'already-ended':
      return 'انتهت هذه الجلسة';
    default:
      return 'انتهت الجلسة';
  }
}

function endedMessage(kind: EndedKind, detail: string | null): string {
  if (detail) return detail;
  switch (kind) {
    case 'host-timeout':
      return 'انتهت الجلسة لانقطاع اتصال المحاضر مدة أطول من المهلة المسموحة.';
    case 'expired':
      return 'انتهت المدة القصوى المحددة للجلسة.';
    case 'server-shutdown':
      return 'أُعيد تشغيل خادم البث فانتهت الجلسة.';
    case 'room-full':
      return 'بلغت الجلسة الحد الأقصى لعدد المستمعين. حاول بعد قليل.';
    case 'not-found':
      return 'لم نعثر على جلسة بهذا الرمز. ربما انتهت أو أُعيد تشغيل الخادم.';
    case 'already-ended':
      return 'هذه الجلسة انتهت بالفعل. اطلب من المحاضر رمز جلسة جديدة.';
    case 'lost':
      return 'انقطع الاتصال بخادم البث ولم يعد بالإمكان متابعة الجلسة.';
    case 'host-ended':
    default:
      return 'أنهى المحاضر الجلسة. شكرًا لمتابعتك.';
  }
}

function JoinTopBar() {
  return (
    <header className="topbar container-narrow">
      <Link to="/" className="brand brand-sm" aria-label="ترجمة مباشرة — الصفحة الرئيسية">
        <LogoMark size={36} />
        <span className="brand-text">
          <span className="brand-name">ترجمة مباشرة</span>
          <span className="brand-sub">للمستمع</span>
        </span>
      </Link>
      <Link to="/host" className="btn btn-ghost btn-sm">
        <IconMic size={16} />
        <span>أنا محاضر</span>
      </Link>
    </header>
  );
}

/**
 * /join?room=CODE — listener flow.
 * Validate the room -> lobby with mode picker (tap unlocks audio) -> live
 * session with captions feed, synthesized audio and live mode switching.
 */
export default function JoinPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const rawRoom = searchParams.get('room') ?? '';
  const code = normalizeRoomCode(rawRoom);

  const [reloadNonce, setReloadNonce] = useState(0);
  const [phase, setPhase] = useState<Phase>('loading');
  const phaseRef = useRef<Phase>('loading');
  const updatePhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [settings, setSettings] = useState<SessionSettings>({ ...DEFAULT_SETTINGS });
  const [hostName, setHostName] = useState<string | null>(null);
  const [captions, setCaptions] = useState<CaptionEvent[]>([]);
  const [listeners, setListeners] = useState(0);
  const [liveStatus, setLiveStatus] = useState<'live' | 'host-disconnected'>('live');
  const [graceSeconds, setGraceSeconds] = useState<number | undefined>(undefined);
  const [demoMode, setDemoMode] = useState(false);
  const [fontSize, setFontSize] = useState(initialFont);

  const [mode, setMode] = useState<ListenerMode>(initialMode);
  const modeRef = useRef<ListenerMode>(mode);
  const [joined, setJoined] = useState<{ mode: ListenerMode } | null>(null);
  const joinedRef = useRef(false);

  const [endedKind, setEndedKind] = useState<EndedKind>('host-ended');
  const [endedDetail, setEndedDetail] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const playerRef = useRef<PcmPlayer | null>(null);
  const ttsRef = useRef<BrowserTts | null>(null);
  const clientTtsRef = useRef(false);
  const lastCaptionIdRef = useRef(0);
  const relaySocketRef = useRef<ReconnectingSocket | null>(null);
  const audioOutRateRef = useRef(AUDIO_OUT_SAMPLE_RATE);

  // ------------------------------------------------------- room validation

  useEffect(() => {
    if (!code) {
      setInfo(null);
      setErrorMsg(null);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    updatePhase('loading');
    setErrorMsg(null);
    setInfo(null);
    setCaptions([]);
    setJoined(null);
    joinedRef.current = false;
    lastCaptionIdRef.current = 0;
    ttsRef.current?.cancel();

    Promise.all([fetchPublicConfig(controller.signal), fetchSessionInfo(code, controller.signal)])
      .then(([cfg, sessionInfo]) => {
        if (cancelled) return;
        setDemoMode(cfg.demoMode);
        clientTtsRef.current = cfg.providers.tts === 'browser';
        setInfo(sessionInfo);
        if (sessionInfo.status === 'not_found') {
          setErrorMsg('لم نعثر على جلسة بهذا الرمز. تأكّد من الرمز أو اطلب من المحاضر رابط الدعوة.');
          updatePhase('error');
          return;
        }
        if (sessionInfo.status === 'ended') {
          setEndedKind('already-ended');
          setEndedDetail(null);
          updatePhase('ended');
          return;
        }
        setSettings(sessionInfo.settings ?? { ...DEFAULT_SETTINGS });
        setHostName(sessionInfo.hostName ?? null);
        setListeners(sessionInfo.listeners ?? 0);
        updatePhase('lobby');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setErrorMsg(describeError(err));
        updatePhase('error');
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [code, reloadNonce, updatePhase]);

  // Dispose the audio context / stop browser speech when leaving the page.
  useEffect(
    () => () => {
      playerRef.current?.dispose();
      playerRef.current = null;
      const tts = ttsRef.current;
      ttsRef.current = null;
      tts?.cancel();
    },
    [],
  );

  // Mobile browsers may suspend audio while backgrounded; resume on return.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && modeHasAudio(modeRef.current)) {
        void playerRef.current?.resume();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // -------------------------------------------------------------- lifecycle

  const finishEnded = useCallback(
    (kind: EndedKind, detail: string | null) => {
      if (phaseRef.current === 'ended') return;
      playerRef.current?.clear();
      ttsRef.current?.cancel();
      updatePhase('ended');
      setEndedKind(kind);
      setEndedDetail(detail);
      setJoined(null);
      joinedRef.current = false;
      setNotice(null);
      setGraceSeconds(undefined);
    },
    [updatePhase],
  );

  function relayUrlFor(target: { room: string; role: 'listener'; mode: ListenerMode }): string {
    return relayWsUrl(target);
  }

  const relayUrl = useMemo(
    () => (joined && code ? relayUrlFor({ room: code, role: 'listener', mode: joined.mode }) : null),
    [joined, code],
  );

  function onAudio(pcm: Int16Array): void {
    if (clientTtsRef.current) return;
    if (phaseRef.current !== 'live' && phaseRef.current !== 'joining') return;
    if (!modeHasAudio(modeRef.current)) return;
    playerRef.current?.enqueue(pcm, audioOutRateRef.current);
  }

  function speakCaption(caption: CaptionEvent): void {
    if (!clientTtsRef.current) return;
    if (!modeHasAudio(modeRef.current)) return;
    if (phaseRef.current !== 'live' && phaseRef.current !== 'joining') return;
    if (!BrowserTts.isSupported()) return;
    if (!ttsRef.current) ttsRef.current = new BrowserTts();
    ttsRef.current.speak(caption.arabic, caption.dialect);
  }

  function onEvent(ev: ServerEvent, socket: ReconnectingSocket): void {
    relaySocketRef.current = socket;
    if (phaseRef.current === 'ended') return;
    switch (ev.type) {
      case 'room-state':
        setSettings(ev.settings);
        setCaptions(ev.history);
        setListeners(ev.listeners);
        setDemoMode(ev.demoMode);
        setHostName(ev.hostName ?? null);
        setLiveStatus(ev.status);
        setGraceSeconds(undefined);
        if (ev.audio.sampleRate > 0) audioOutRateRef.current = ev.audio.sampleRate;
        clientTtsRef.current = ev.clientTts;
        if (ev.history.length > 0) {
          lastCaptionIdRef.current = Math.max(
            lastCaptionIdRef.current,
            ...ev.history.map((caption) => caption.id),
          );
        }
        if (ev.clientTts && !BrowserTts.isSupported()) {
          setNotice('متصفحك لا يدعم تحويل النص إلى صوت؛ ستعمل الترجمة النصية فقط.');
        }
        if (phaseRef.current === 'joining' || phaseRef.current === 'live') updatePhase('live');
        // The server keeps the mode per socket; make sure it matches our latest choice.
        socket.sendJson({ type: 'set-mode', mode: modeRef.current });
        break;
      case 'caption': {
        const isNew = ev.id > lastCaptionIdRef.current;
        if (isNew) lastCaptionIdRef.current = ev.id;
        setCaptions((prev) => {
          if (prev.some((c) => c.id === ev.id)) return prev;
          const next = [...prev, ev];
          return next.length > 80 ? next.slice(next.length - 80) : next;
        });
        if (isNew) speakCaption(ev);
        break;
      }
      case 'settings':
        setSettings(ev.settings);
        break;
      case 'listener-count':
        setListeners(ev.listeners);
        break;
      case 'status':
        setLiveStatus(ev.status);
        setGraceSeconds(ev.status === 'host-disconnected' ? ev.graceSeconds : undefined);
        if (ev.status === 'live') setNotice(null);
        break;
      case 'mode-ack':
      case 'hello':
        break;
      case 'room-ended':
        finishEnded(
          ev.reason,
          ev.reason === 'host-ended'
            ? 'أنهى المحاضر الجلسة. شكرًا لمتابعتك.'
            : endedMessage(ev.reason, null),
        );
        break;
      case 'error':
        if (ev.code === 'room_ended') finishedFromServer('host-ended', 'انتهت هذه الجلسة.');
        else if (ev.code === 'room_full') finishedFromServer('room-full', 'بلغت الجلسة الحد الأقصى لعدد المستمعين. حاول بعد قليل.');
        else if (ev.code === 'room_not_found') finishedFromServer('not-found', 'لم نعثر على هذه الجلسة. ربما انتهت.');
        else if (ev.code === 'rate_limited') setNotice('أُرسلت رسائل كثيرة في وقت قصير. انتظر لحظة ثم أعد المحاولة.');
        else setNotice('حدث خطأ غير متوقع أثناء البث.');
        break;
      default:
        break;
    }
  }

  function finishedFromServer(kind: EndedKind, detail: string): void {
    finishEnded(kind, detail);
  }

  function onState(state: RelayConnState, stateInfo: RelayStateInfo | undefined, socket: ReconnectingSocket): void {
    relaySocketRef.current = socket;
    const current = phaseRef.current;
    if (current === 'lobby' || current === 'loading' || current === 'error' || current === 'ended') return;

    if (state === 'open') {
      // Re-apply the local mode after every (re)connect.
      socket.sendJson({ type: 'set-mode', mode: modeRef.current });
    } else if (state === 'reconnecting') {
      playerRef.current?.clear();
      ttsRef.current?.cancel();
    } else if (state === 'fatal') {
      const closeCode = stateInfo?.closeCode ?? 0;
      if (closeCode === WS_CLOSE.ROOM_FULL) {
        finishEnded('room-full', 'بلغت الجلسة الحد الأقصى لعدد المستمعين. حاول بعد قليل.');
      } else if (closeCode === WS_CLOSE.ROOM_NOT_FOUND) {
        finishEnded('not-found', 'لم نعثر على الجلسة. ربما انتهت أو أُعيد تشغيل الخادم.');
      } else if (closeCode === WS_CLOSE.ROOM_ENDED) {
        finishEnded('host-ended', 'انتهت هذه الجلسة.');
      } else {
        finishEnded('lost', 'رفض الخادم الاتصال بهذه الجلسة. أعد المحاولة أو اطلب رمزًا جديدًا.');
      }
    } else if (state === 'closed') {
      finishEnded('host-ended', 'أُغلقت الجلسة.');
    }
  }

  const relay = useRelay({
    enabled: joined !== null,
    url: relayUrl,
    onEvent,
    onAudio,
    onState,
  });

  useEffect(() => {
    relaySocketRef.current = relay.socket;
  }, [relay.socket]);

  // ---------------------------------------------------------------- actions

  function pickMode(next: ListenerMode): void {
    modeRef.current = next;
    setMode(next);
    writeStored(LS_MODE, next);
  }

  function handleJoin(): void {
    if (phaseRef.current !== 'lobby') return;
    setNotice(null);
    // Unlock audio inside the tap: iOS only lets an AudioContext start from a gesture.
    if (modeHasAudio(modeRef.current)) {
      let player = playerRef.current;
      if (!player) {
        player = new PcmPlayer();
        playerRef.current = player;
      }
      void player.resume();
    }
    joinedRef.current = true;
    setEndedDetail(null);
    updatePhase('joining');
    setJoined({ mode: modeRef.current });
  }

  function changeMode(next: ListenerMode): void {
    if (next === modeRef.current) return;
    modeRef.current = next;
    setMode(next);
    writeStored(LS_MODE, next);
    setNotice(null);
    if (modeHasAudio(next)) {
      let player = playerRef.current;
      if (!player) {
        player = new PcmPlayer();
        playerRef.current = player;
      }
      void player.resume();
    } else {
      playerRef.current?.clear();
      ttsRef.current?.cancel();
    }
    const sent = relaySocketRef.current?.sendJson({ type: 'set-mode', mode: next }) ?? false;
    if (!sent && phaseRef.current === 'live') {
      setNotice('سيتأخر تبديل الوضع حتى يعود الاتصال بالخادم.');
    }
  }

  function leave(): void {
    ttsRef.current?.cancel();
    relaySocketRef.current?.sendJson({ type: 'leave' });
    navigate('/');
  }

  function changeFont(delta: number): void {
    setFontSize((prev) => {
      const next = clampFont(prev + delta);
      writeStored(LS_FONT, String(next));
      return next;
    });
  }

  function tryAnotherCode(): void {
    playerRef.current?.clear();
    ttsRef.current?.cancel();
    setJoined(null);
    joinedRef.current = false;
    setNotice(null);
    setEndedDetail(null);
    navigate('/join');
  }

  // ---------------------------------------------------------------- renders

  let body: ReactNode;

  if (!code) {
    body = (
      <section className="card stack-md">
        <div className="center-icon">
          <IconHeadphones size={28} />
        </div>
        <h1 className="card-heading">انضم إلى جلسة ترجمة</h1>
        <p className="page-lead">
          أدخل رمز الجلسة المكوّن من ستة أحرف، أو امسح رمز QR الذي يعرضه المحاضر على شاشته.
        </p>
        {rawRoom && rawRoom.trim() !== '' ? (
          <p className="field-error" role="alert">
            الرمز «{rawRoom.trim().slice(0, 16)}» غير صالح: الرمز يتكوّن من ٦ أحرف أو أرقام (بدون 0 أو 1 أو O أو I أو L).
          </p>
        ) : null}
        <RoomCodeForm autoFocus />
        <p className="field-hint center">
          لا تحتاج إلى تثبيت أي تطبيق — يعمل من المتصفح مباشرة.
        </p>
      </section>
    );
  } else if (phase === 'loading') {
    body = (
      <section className="card center-card" aria-busy="true">
        <span className="spinner spinner-lg" aria-hidden="true" />
        <p>جارٍ التحقق من الجلسة…</p>
      </section>
    );
  } else if (phase === 'error') {
    body = (
      <>
        <Banner
          tone="error"
          title="تعذّر العثور على الجلسة"
          detail={errorMsg ?? 'تحقّق من الرمز أو من اتصالك بالإنترنت.'}
        />
        <section className="card stack-md">
          <h2 className="card-title">جرّب رمزًا آخر</h2>
          <RoomCodeForm />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            إعادة المحاولة بالرمز الحالي ({code})
          </button>
        </section>
      </>
    );
  } else if (phase === 'ended') {
    body = (
      <section className="card ended-card stack-md">
        <div className={`ended-icon${endedKind === 'host-ended' || endedKind === 'already-ended' ? '' : ' is-warn'}`}>
          <IconHeadphones size={26} />
        </div>
        <h1>{endedTitle(endedKind)}</h1>
        <p className="ended-reason">{endedMessage(endedKind, endedDetail)}</p>
        {code ? (
          <p className="ended-meta">
            رمز الجلسة: <strong dir="ltr">{code}</strong>
          </p>
        ) : null}
        <div className="ended-actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={tryAnotherCode}>
            الانضمام برمز آخر
          </button>
          <Link to="/" className="btn btn-ghost btn-lg">
            العودة للرئيسية
          </Link>
        </div>
      </section>
    );
  } else if (phase === 'lobby') {
    const info0 = info;
    body = (
      <section className="card stack-md">
        <div className="room-head">
          <span className="eyebrow">
            <span className="status-dot-live" />
            جلسة مباشرة
          </span>
          <h1 className="card-heading">{hostName ? `جلسة ${hostName}` : 'جلسة ترجمة مباشرة'}</h1>
          <div className="room-meta">
            <span className="chip chip-teal">
              <IconGlobe size={14} />
              من {sourceLangLabel(settings.sourceLang)} إلى العربية
            </span>
            <span className="chip">
              <IconBook size={14} />
              {dialectLabel(settings.dialect)}
            </span>
            <span className="chip">
              <IconUsers size={14} />
              {toArabicDigits(info0?.listeners ?? 0)} مستمع الآن
            </span>
            {demoMode ? <span className="chip chip-amber">وضع تجريبي</span> : null}
          </div>
          <p className="code-hint">
            رمز الجلسة: <strong dir="ltr">{code}</strong>
          </p>
        </div>

        <div className="field">
          <span className="field-label">كيف تريد المتابعة؟</span>
          <ModeCards value={mode} onChange={pickMode} />
          <p className="field-hint">يمكنك تبديل الوضع في أي وقت أثناء الجلسة.</p>
        </div>

        <button type="button" className="btn btn-primary btn-lg btn-block" onClick={handleJoin}>
          <IconPlay size={18} />
          انضم الآن
        </button>
        <p className="field-hint center">
          {modeHasAudio(mode)
            ? 'اضغط «انضم الآن» لتفعيل الصوت — استخدم السماعات إن أمكن.'
            : 'وضع النص فقط لا يحتاج إلى إذن الصوت.'}
        </p>
      </section>
    );
  } else {
    // joining | live
    const showCaptions = modeHasCaptions(mode);
    const connected = relay.state === 'open' || relay.state === 'connecting';
    body = (
      <div className="listener-live">
        <div className="listener-head">
          <div className="listener-head-main">
            <span className="room-code room-code-sm" dir="ltr">
              {code}
            </span>
            <span className={`status-pill ${liveStatus === 'live' ? 'is-live' : 'is-warn'}`}>
              <span className="status-dot" />
              {phase === 'joining' ? 'جارٍ الانضمام…' : liveStatus === 'live' ? 'مباشر' : 'المحاضر غير متصل'}
            </span>
            {demoMode ? <span className="pill pill-amber">وضع تجريبي</span> : null}
          </div>
          <div className="listener-head-actions">
            <span className="pill">
              <IconUsers size={14} />
              {toArabicDigits(listeners)}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={leave}>
              <IconLeave size={16} />
              مغادرة
            </button>
          </div>
        </div>

        {phase === 'joining' && connected ? (
          <Banner tone="info" spinner title="جارٍ الانضمام إلى الجلسة…" />
        ) : null}
        {relay.state === 'reconnecting' ? (
          <Banner
            tone="warn"
            spinner
            title="انقطع الاتصال — جارٍ إعادة المحاولة"
            detail="سيُستأنف البث تلقائيًا بمجرد عودة الشبكة."
          />
        ) : null}
        {liveStatus === 'host-disconnected' && phase === 'live' && relay.state === 'open' ? (
          <Banner
            tone="warn"
            title="انقطع اتصال المحاضر مؤقتًا"
            detail={
              graceSeconds
                ? `ننتظر عودة المحاضر خلال ${toArabicDigits(graceSeconds)} ثانية تقريبًا…`
                : 'ننتظر عودة المحاضر…'
            }
          />
        ) : null}
        {notice ? (
          <Banner tone="warn" title="تنبيه" detail={notice}>
            <button type="button" className="banner-action" onClick={() => setNotice(null)}>
              إخفاء
            </button>
          </Banner>
        ) : null}

        <div className="listener-mode-bar">
          <ModeSegmented value={mode} onChange={changeMode} />
        </div>

        {showCaptions ? (
          <section className="listener-feed" aria-label="الترجمة الفورية">
            <div className="feed-toolbar">
              <span className="feed-toolbar-title">
                <IconCaptions size={16} />
                الترجمة العربية المباشرة
              </span>
              <div className="font-controls" role="group" aria-label="حجم خط الترجمة">
                <button type="button" className="icon-btn" onClick={() => changeFont(-2)} aria-label="تصغير خط الترجمة">
                  أ−
                </button>
                <button type="button" className="icon-btn" onClick={() => changeFont(2)} aria-label="تكبير خط الترجمة">
                  أ+
                </button>
              </div>
            </div>
            <CaptionsFeed
              captions={captions}
              fontSize={fontSize}
              showSource={false}
              emptyTitle={phase === 'joining' ? 'جارٍ الاتصال بالجلسة…' : 'بانتظار بدء الكلام…'}
              emptyHint={
                modeHasAudio(mode)
                  ? 'ستظهر الترجمة المكتوبة هنا، وستسمع الصوت العربي في الوقت نفسه.'
                  : 'ستظهر الترجمة المكتوبة هنا فور بدء المحاضر بالكلام.'
              }
            />
          </section>
        ) : (
          <section className="listener-audio-only" aria-label="البث الصوتي">
            <div className="audio-orb" aria-hidden="true">
              <IconVolume size={34} />
            </div>
            <h2>{mode === 'audio_only' ? 'تستمع الآن إلى الترجمة الصوتية' : 'الترجمة الصوتية جاهزة'}</h2>
            <p className="field-hint">
              {mode === 'audio_only'
                ? 'الوضع الحالي «صوت فقط». بدّل إلى «صوت + نص» لرؤية الترجمة المكتوبة أيضًا.'
                : 'بدّل إلى «صوت + نص» أو «نص فقط» لرؤية الترجمة المكتوبة.'}
            </p>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className={`page page-join phase-${phase}`}>
      <JoinTopBar />
      <main className={phase === 'joining' || phase === 'live' ? 'join-main container-narrow' : 'container-narrow stack-lg'}>
        {body}
      </main>
    </div>
  );
}
