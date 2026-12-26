import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AUDIO_OUT_SAMPLE_RATE,
  DEFAULT_SETTINGS,
  LISTENER_MODES,
  TARGET_DIALECT_IDS,
  TARGET_LANGS,
  WS_CLOSE,
  normalizeRoomCode,
  targetLangDir,
  type CaptionEvent,
  type ListenerMode,
  type ServerEvent,
  type SessionInfo,
  type SessionSettings,
  type TargetDialect,
  type TargetLang,
} from '@assembly/shared';
import { ApiError, fetchPublicConfig, fetchSessionInfo, relayWsUrl } from '../lib/api';
import { PcmPlayer } from '../lib/audio/player';
import { BrowserTts } from '../lib/speech';
import { modeHasAudio, modeHasCaptions } from '../lib/mode';
import { translationFor } from '../lib/room';
import {
  LISTENER_STRINGS,
  MODE_TEXTS,
  detectUiLang,
  dialectLabelFor,
  formatCount,
  persistUiLang,
  sourceLangLabelFor,
  targetLangLabelFor,
  tpl,
  uiLangDir,
  type ListenerStrings,
  type UiLang,
} from '../lib/i18n';
import { readStored, writeStored } from '../lib/format';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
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

type NoticeKey =
  | 'ttsUnsupported'
  | 'modeSwitchDelayed'
  | 'langSwitchDelayed'
  | 'dialectSwitchDelayed'
  | 'rateLimited'
  | 'genericStreamError';
type FetchErrorKind = 'notFound' | 'network' | 'generic';

const LS_MODE = 'lat.listenerMode';
const LS_FONT = 'lat.fontSize';
const LS_LANG = 'lat.listenerLang';
const LS_DIALECT = 'lat.listenerDialect';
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

function initialTargetLang(uiLang: UiLang): TargetLang {
  const stored = readStored(LS_LANG);
  if (stored && TARGET_LANGS.some((l) => l.id === stored)) return stored as TargetLang;
  // No stored target language yet: default to the interface language.
  return uiLang;
}

function initialDialect(): TargetDialect {
  const stored = readStored(LS_DIALECT);
  return stored && (TARGET_DIALECT_IDS as readonly string[]).includes(stored)
    ? (stored as TargetDialect)
    : 'msa';
}

function endedTitle(kind: EndedKind, t: ListenerStrings): string {
  switch (kind) {
    case 'room-full':
      return t.endedTitleRoomFull;
    case 'not-found':
      return t.endedTitleNotFound;
    case 'already-ended':
      return t.endedTitleAlreadyEnded;
    default:
      return t.endedTitleDefault;
  }
}

function endedMessage(kind: EndedKind, t: ListenerStrings): string {
  switch (kind) {
    case 'host-timeout':
      return t.endedHostTimeout;
    case 'expired':
      return t.endedExpired;
    case 'server-shutdown':
      return t.endedServerShutdown;
    case 'room-full':
      return t.endedRoomFull;
    case 'not-found':
      return t.endedNotFound;
    case 'already-ended':
      return t.endedAlreadyEnded;
    case 'lost':
      return t.endedLost;
    case 'host-ended':
    default:
      return t.endedHostEnded;
  }
}

function fetchErrorDetail(kind: FetchErrorKind, t: ListenerStrings): string {
  if (kind === 'notFound') return t.notFoundDetail;
  if (kind === 'network') return t.errorNetwork;
  return t.notFoundDefault;
}

function JoinTopBar({
  t,
  uiLang,
  onUiLangChange,
}: {
  t: ListenerStrings;
  uiLang: UiLang;
  onUiLangChange: (lang: UiLang) => void;
}) {
  return (
    <header className="topbar container-narrow">
      <Link to="/" className="brand brand-sm" aria-label={t.brandName}>
        <LogoMark size={36} />
        <span className="brand-text">
          <span className="brand-name">{t.brandName}</span>
          <span className="brand-sub">{t.brandSub}</span>
        </span>
      </Link>
      <div className="topbar-actions">
        <LanguageSwitcher value={uiLang} onChange={onUiLangChange} label={t.uiLangLabel} />
        <Link to="/host" className="btn btn-ghost btn-sm">
          <IconMic size={16} />
          <span>{t.hostLink}</span>
        </Link>
      </div>
    </header>
  );
}

function TargetLangChips({
  value,
  onChange,
  label,
}: {
  value: TargetLang;
  onChange: (lang: TargetLang) => void;
  label: string;
}) {
  return (
    <div className="chips" role="radiogroup" aria-label={label}>
      {TARGET_LANGS.map((lang) => {
        const selected = value === lang.id;
        return (
          <button
            key={lang.id}
            type="button"
            role="radio"
            aria-checked={selected}
            lang={lang.id}
            dir={targetLangDir(lang.id)}
            className={`chip-option${selected ? ' is-selected' : ''}`}
            onClick={() => onChange(lang.id)}
          >
            <span className="chip-option-ar">{lang.nativeLabel}</span>
          </button>
        );
      })}
    </div>
  );
}

function TargetDialectChips({
  value,
  onChange,
  label,
  uiLang,
}: {
  value: TargetDialect;
  onChange: (dialect: TargetDialect) => void;
  label: string;
  uiLang: UiLang;
}) {
  return (
    <div className="chips" role="radiogroup" aria-label={label}>
      {TARGET_DIALECT_IDS.map((id) => {
        const selected = value === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`chip-option${selected ? ' is-selected' : ''}`}
            onClick={() => onChange(id)}
          >
            <span className="chip-option-ar">{dialectLabelFor(id, uiLang)}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * /join?room=CODE — listener flow.
 * Validate the room -> lobby with target language + mode pickers (tap unlocks
 * audio) -> live session with localized captions/audio and live mode/language
 * switching. The listener UI can be Arabic, English, German or Hebrew.
 */
export default function JoinPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const rawRoom = searchParams.get('room') ?? '';
  const code = normalizeRoomCode(rawRoom);

  const [uiLang, setUiLang] = useState<UiLang>(detectUiLang);
  const t = LISTENER_STRINGS[uiLang];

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
  const [targetLang, setTargetLang] = useState<TargetLang>(() => initialTargetLang(uiLang));
  const targetLangRef = useRef<TargetLang>(targetLang);
  const [arabicDialect, setArabicDialect] = useState<TargetDialect>(initialDialect);
  const arabicDialectRef = useRef<TargetDialect>(arabicDialect);
  const [joined, setJoined] = useState<{ mode: ListenerMode; lang: TargetLang; dialect: TargetDialect } | null>(null);
  const joinedRef = useRef(false);

  const [endedKind, setEndedKind] = useState<EndedKind>('host-ended');
  const [errorKind, setErrorKind] = useState<FetchErrorKind>('generic');
  const [noticeKey, setNoticeKey] = useState<NoticeKey | null>(null);

  const playerRef = useRef<PcmPlayer | null>(null);
  const ttsRef = useRef<BrowserTts | null>(null);
  const clientTtsRef = useRef(false);
  const lastCaptionIdRef = useRef(0);
  const relaySocketRef = useRef<ReconnectingSocket | null>(null);
  const audioOutRateRef = useRef(AUDIO_OUT_SAMPLE_RATE);

  // Reflect the listener UI language on <html lang/dir> and the document title.
  useEffect(() => {
    const root = document.documentElement;
    const prevLang = root.lang;
    const prevDir = root.dir;
    root.lang = uiLang;
    root.dir = uiLangDir(uiLang);
    document.title = t.pageTitle;
    return () => {
      root.lang = prevLang || 'ar';
      root.dir = prevDir || 'rtl';
    };
  }, [uiLang, t.pageTitle]);

  // ------------------------------------------------------- room validation

  useEffect(() => {
    if (!code) {
      setInfo(null);
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    updatePhase('loading');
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
          setErrorKind('notFound');
          updatePhase('error');
          return;
        }
        if (sessionInfo.status === 'ended') {
          setEndedKind('already-ended');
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
        if (err instanceof ApiError && (err.status === 404 || err.code === 'not_found')) {
          setErrorKind('notFound');
        } else if (err instanceof ApiError && err.code === 'network') {
          setErrorKind('network');
        } else {
          setErrorKind('generic');
        }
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

  // Warn before accidentally closing/refreshing a live listener tab.
  useEffect(() => {
    if (phase !== 'joining' && phase !== 'live') return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [phase]);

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
    (kind: EndedKind) => {
      if (phaseRef.current === 'ended') return;
      playerRef.current?.clear();
      ttsRef.current?.cancel();
      updatePhase('ended');
      setEndedKind(kind);
      setJoined(null);
      joinedRef.current = false;
      setNoticeKey(null);
      setGraceSeconds(undefined);
    },
    [updatePhase],
  );

  const relayUrl = useMemo(
    () =>
      joined && code
        ? relayWsUrl({
            room: code,
            role: 'listener',
            mode: joined.mode,
            lang: joined.lang,
            dialect: joined.dialect,
          })
        : null,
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
    const lang = targetLangRef.current;
    const dialect = arabicDialectRef.current;
    const text = translationFor(caption, lang, dialect);
    if (!text) return;
    if (!ttsRef.current) ttsRef.current = new BrowserTts();
    ttsRef.current.speak(text, {
      targetLang: lang,
      dialect: lang === 'ar' ? dialect : caption.dialect,
    });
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
          setNoticeKey('ttsUnsupported');
        }
        if (phaseRef.current === 'joining' || phaseRef.current === 'live') updatePhase('live');
        // The server keeps the mode, language and dialect per socket; keep them in sync with our latest choice.
        socket.sendJson({ type: 'set-mode', mode: modeRef.current });
        socket.sendJson({ type: 'set-lang', lang: targetLangRef.current });
        socket.sendJson({ type: 'set-dialect', dialect: arabicDialectRef.current });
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
        if (ev.status === 'live') setNoticeKey(null);
        break;
      case 'mode-ack':
      case 'lang-ack':
      case 'dialect-ack':
      case 'hello':
        break;
      case 'room-ended':
        finishEnded(ev.reason);
        break;
      case 'error':
        if (ev.code === 'room_ended') finishEnded('host-ended');
        else if (ev.code === 'room_full') finishEnded('room-full');
        else if (ev.code === 'room_not_found') finishEnded('not-found');
        else if (ev.code === 'rate_limited') setNoticeKey('rateLimited');
        else setNoticeKey('genericStreamError');
        break;
      default:
        break;
    }
  }

  function onState(state: RelayConnState, stateInfo: RelayStateInfo | undefined, socket: ReconnectingSocket): void {
    relaySocketRef.current = socket;
    const current = phaseRef.current;
    if (current === 'lobby' || current === 'loading' || current === 'error' || current === 'ended') return;

    if (state === 'open') {
      // Re-apply the local mode, language and dialect after every (re)connect.
      socket.sendJson({ type: 'set-mode', mode: modeRef.current });
      socket.sendJson({ type: 'set-lang', lang: targetLangRef.current });
      socket.sendJson({ type: 'set-dialect', dialect: arabicDialectRef.current });
    } else if (state === 'reconnecting') {
      playerRef.current?.clear();
      ttsRef.current?.cancel();
    } else if (state === 'fatal') {
      const closeCode = stateInfo?.closeCode ?? 0;
      if (closeCode === WS_CLOSE.ROOM_FULL) finishEnded('room-full');
      else if (closeCode === WS_CLOSE.ROOM_NOT_FOUND) finishEnded('not-found');
      else if (closeCode === WS_CLOSE.ROOM_ENDED) finishEnded('host-ended');
      else finishEnded('lost');
    } else if (state === 'closed') {
      finishEnded('host-ended');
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

  function handleUiLangChange(next: UiLang): void {
    setUiLang(next);
    persistUiLang(next);
    // If the listener has not picked a target language explicitly yet, follow the UI language.
    if (!readStored(LS_LANG)) {
      targetLangRef.current = next;
      setTargetLang(next);
      if (joinedRef.current) {
        relaySocketRef.current?.sendJson({ type: 'set-lang', lang: next });
      }
    }
  }

  function pickMode(next: ListenerMode): void {
    modeRef.current = next;
    setMode(next);
    writeStored(LS_MODE, next);
  }

  function changeDialect(next: TargetDialect): void {
    if (next === arabicDialectRef.current) return;
    arabicDialectRef.current = next;
    setArabicDialect(next);
    writeStored(LS_DIALECT, next);
    ttsRef.current?.cancel();
    setNoticeKey(null);
    if (joinedRef.current) {
      const sent = relaySocketRef.current?.sendJson({ type: 'set-dialect', dialect: next }) ?? false;
      if (!sent && phaseRef.current === 'live') setNoticeKey('dialectSwitchDelayed');
    }
  }

  function changeTargetLang(next: TargetLang): void {
    if (next === targetLangRef.current) return;
    targetLangRef.current = next;
    setTargetLang(next);
    writeStored(LS_LANG, next);
    ttsRef.current?.cancel();
    setNoticeKey(null);
    if (joinedRef.current) {
      const sent = relaySocketRef.current?.sendJson({ type: 'set-lang', lang: next }) ?? false;
      if (!sent && phaseRef.current === 'live') setNoticeKey('langSwitchDelayed');
    }
  }

  function handleJoin(): void {
    if (phaseRef.current !== 'lobby') return;
    setNoticeKey(null);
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
    updatePhase('joining');
    setJoined({ mode: modeRef.current, lang: targetLangRef.current, dialect: arabicDialectRef.current });
  }

  function changeMode(next: ListenerMode): void {
    if (next === modeRef.current) return;
    modeRef.current = next;
    setMode(next);
    writeStored(LS_MODE, next);
    setNoticeKey(null);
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
      setNoticeKey('modeSwitchDelayed');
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
    setNoticeKey(null);
    navigate('/join');
  }

  // ---------------------------------------------------------------- renders

  const targetLabel = targetLangLabelFor(targetLang, uiLang);
  const sourceLabel = sourceLangLabelFor(settings.sourceLang, uiLang);
  const uiDigitsSign = uiLang === 'ar' ? 'أ' : 'A';
  const codeFormLabels = { label: t.codeFormLabel, button: t.codeFormButton, error: t.codeFormError };

  let body: ReactNode;

  if (!code) {
    body = (
      <section className="card stack-md">
        <div className="center-icon">
          <IconHeadphones size={28} />
        </div>
        <h1 className="card-heading">{t.joinTitle}</h1>
        <p className="page-lead">{t.joinLead}</p>
        {rawRoom && rawRoom.trim() !== '' ? (
          <p className="field-error" role="alert">
            {tpl(t.invalidCode, { code: rawRoom.trim().slice(0, 16) })}
          </p>
        ) : null}
        <RoomCodeForm autoFocus labels={codeFormLabels} />
        <p className="field-hint center">{t.noInstallHint}</p>
      </section>
    );
  } else if (phase === 'loading') {
    body = (
      <section className="card center-card" aria-busy="true">
        <span className="spinner spinner-lg" aria-hidden="true" />
        <p>{t.verifying}</p>
      </section>
    );
  } else if (phase === 'error') {
    body = (
      <>
        <Banner tone="error" title={t.notFoundTitle} detail={fetchErrorDetail(errorKind, t)} />
        <section className="card stack-md">
          <h2 className="card-title">{t.tryAnotherTitle}</h2>
          <RoomCodeForm labels={codeFormLabels} />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            {tpl(t.retryCurrent, { code })}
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
        <h1>{endedTitle(endedKind, t)}</h1>
        <p className="ended-reason">{endedMessage(endedKind, t)}</p>
        {code ? (
          <p className="ended-meta">
            {t.endedSessionCode} <strong dir="ltr">{code}</strong>
          </p>
        ) : null}
        <div className="ended-actions">
          <button type="button" className="btn btn-primary btn-lg" onClick={tryAnotherCode}>
            {t.joinAnother}
          </button>
          <Link to="/" className="btn btn-ghost btn-lg">
            {t.backHome}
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
            {t.liveSessionEyebrow}
          </span>
          <h1 className="card-heading">
            {hostName ? tpl(t.sessionWithHost, { name: hostName }) : t.liveSessionTitle}
          </h1>
          <div className="room-meta">
            <span className="chip chip-teal">
              <IconGlobe size={14} />
              {tpl(t.fromTo, { source: sourceLabel, target: targetLabel })}
            </span>
            <span className="chip">
              <IconBook size={14} />
              {dialectLabelFor(settings.dialect, uiLang)}
            </span>
            <span className="chip">
              <IconUsers size={14} />
              {tpl(t.listenersNow, { n: formatCount(info0?.listeners ?? 0, uiLang) })}
            </span>
            {demoMode ? <span className="chip chip-amber">{t.demoMode}</span> : null}
          </div>
          <p className="code-hint">
            {t.codeLabel} <strong dir="ltr">{code}</strong>
          </p>
        </div>

        <div className="field">
          <span className="field-label">{t.targetLangLabel}</span>
          <TargetLangChips value={targetLang} onChange={changeTargetLang} label={t.targetLangLabel} />
          <p className="field-hint">{t.targetLangHint}</p>
        </div>

        {targetLang === 'ar' ? (
          <div className="field">
            <span className="field-label">{t.targetDialectLabel}</span>
            <TargetDialectChips
              value={arabicDialect}
              onChange={changeDialect}
              label={t.targetDialectLabel}
              uiLang={uiLang}
            />
            <p className="field-hint">{t.targetDialectHint}</p>
          </div>
        ) : null}

        <div className="field">
          <span className="field-label">{t.howFollow}</span>
          <ModeCards
            value={mode}
            onChange={pickMode}
            uiLang={uiLang}
            modeTexts={MODE_TEXTS[uiLang]}
            cardsAriaLabel={t.modeCardsAria}
          />
          <p className="field-hint">{t.modeSwitchHint}</p>
        </div>

        <button type="button" className="btn btn-primary btn-lg btn-block" onClick={handleJoin}>
          <IconPlay size={18} />
          {t.joinNow}
        </button>
        <p className="field-hint center">
          {modeHasAudio(mode) ? t.audioUnlockHint : t.textOnlyHint}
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
              {phase === 'joining' ? t.joining : liveStatus === 'live' ? t.live : t.hostOffline}
            </span>
            {demoMode ? <span className="pill pill-amber">{t.demoMode}</span> : null}
          </div>
          <div className="listener-head-actions">
            <span className="pill">
              <IconUsers size={14} />
              {formatCount(listeners, uiLang)}
            </span>
            <select
              className="lang-select"
              aria-label={t.targetLangLabel}
              title={t.targetLangLabel}
              value={targetLang}
              onChange={(e) => changeTargetLang(e.target.value as TargetLang)}
            >
              {TARGET_LANGS.map((lang) => (
                <option key={lang.id} value={lang.id} lang={lang.id}>
                  {lang.nativeLabel}
                </option>
              ))}
            </select>
            {targetLang === 'ar' ? (
              <select
                className="lang-select"
                aria-label={t.targetDialectLabel}
                title={t.targetDialectLabel}
                value={arabicDialect}
                onChange={(e) => changeDialect(e.target.value as TargetDialect)}
              >
                {TARGET_DIALECT_IDS.map((id) => (
                  <option key={id} value={id}>
                    {dialectLabelFor(id, uiLang)}
                  </option>
                ))}
              </select>
            ) : null}
            <button type="button" className="btn btn-ghost btn-sm" onClick={leave}>
              <IconLeave size={16} />
              {t.leave}
            </button>
          </div>
        </div>

        {phase === 'joining' && connected ? (
          <Banner tone="info" spinner title={t.joiningBanner} />
        ) : null}
        {relay.state === 'reconnecting' ? (
          <Banner tone="warn" spinner title={t.reconnectingTitle} detail={t.reconnectingDetail} />
        ) : null}
        {liveStatus === 'host-disconnected' && phase === 'live' && relay.state === 'open' ? (
          <Banner
            tone="warn"
            title={t.hostDisconnectedTitle}
            detail={
              graceSeconds
                ? tpl(t.waitingHostSeconds, { seconds: formatCount(graceSeconds, uiLang) })
                : t.waitingHost
            }
          />
        ) : null}
        {noticeKey ? (
          <Banner tone="warn" title={t.noticeTitle} detail={t[noticeKey]}>
            <button type="button" className="banner-action" onClick={() => setNoticeKey(null)}>
              {t.dismiss}
            </button>
          </Banner>
        ) : null}

        <div className="listener-mode-bar">
          <ModeSegmented
            value={mode}
            onChange={changeMode}
            uiLang={uiLang}
            modeTexts={MODE_TEXTS[uiLang]}
            segmentedAriaLabel={t.modeSegmentedAria}
          />
        </div>

        {showCaptions ? (
          <section className="listener-feed" aria-label={t.captionsSectionAria}>
            <div className="feed-toolbar">
              <span className="feed-toolbar-title">
                <IconCaptions size={16} />
                {tpl(t.captionsToolbarTitle, { lang: targetLabel })}
              </span>
              <div className="feed-toolbar-actions">
                <span className="chip chip-ghost feed-mode-chip" data-mode={mode}>
                  {MODE_TEXTS[uiLang][mode].short}
                </span>
                <div className="font-controls" role="group" aria-label={t.fontGroupAria}>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => changeFont(-2)}
                    aria-label={t.fontSmallerAria}
                  >
                    {uiDigitsSign}−
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => changeFont(2)}
                    aria-label={t.fontLargerAria}
                  >
                    {uiDigitsSign}+
                  </button>
                </div>
              </div>
            </div>
            <CaptionsFeed
              captions={captions}
              fontSize={fontSize}
              showSource={false}
              targetLang={targetLang}
              arabicDialect={arabicDialect}
              locale={uiLang}
              labels={{
                aria: t.captionsAria,
                jump: t.latestCaption,
                textOnly: t.textOnlyChip,
                untranslated: t.untranslatedChip,
              }}
              langLabel={(langCode) =>
                langCode && langCode !== 'auto' ? sourceLangLabelFor(langCode, uiLang) : null
              }
              emptyTitle={phase === 'joining' ? t.emptyJoining : t.emptyWaiting}
              emptyHint={
                modeHasAudio(mode)
                  ? tpl(t.emptyHintAudio, { lang: targetLabel })
                  : t.emptyHintText
              }
            />
          </section>
        ) : (
          <section className="listener-audio-only" aria-label={t.audioSectionAria}>
            <div className="audio-orb" aria-hidden="true">
              <IconVolume size={34} />
            </div>
            <h2>{mode === 'audio_only' ? t.audioOnlyNow : t.audioReady}</h2>
            <p className="field-hint">{mode === 'audio_only' ? t.audioOnlyHint : t.audioReadyHint}</p>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className={`page page-join phase-${phase}`}>
      <JoinTopBar t={t} uiLang={uiLang} onUiLangChange={handleUiLangChange} />
      <main className={phase === 'joining' || phase === 'live' ? 'join-main container-narrow' : 'container-narrow stack-lg'}>
        {body}
      </main>
    </div>
  );
}
