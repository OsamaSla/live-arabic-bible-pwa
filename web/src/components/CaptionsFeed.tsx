import { useLayoutEffect, useRef, useState } from 'react';
import { targetLangDir, type CaptionEvent, type TargetDialect, type TargetLang } from '@assembly/shared';
import { detectedLangLabel, translationFor } from '../lib/room';
import { formatVerseRefs } from '../lib/bidi';
import { formatClock } from '../lib/format';
import { IconCaptions } from './icons';

export interface CaptionsFeedLabels {
  aria: string;
  jump: string;
  textOnly: string;
  untranslated: string;
}

const DEFAULT_LABELS: CaptionsFeedLabels = {
  aria: 'الترجمة الفورية',
  jump: 'أحدث الترجمة',
  textOnly: 'نص فقط',
  untranslated: 'النص الأصلي',
};

export interface CaptionsFeedProps {
  captions: readonly CaptionEvent[];
  /** Caption font size in px. */
  fontSize: number;
  /** Show the original-language line under each translation. */
  showSource?: boolean;
  emptyTitle: string;
  emptyHint?: string;
  /** Which target language to display (default Arabic for the host studio). */
  targetLang?: TargetLang;
  /** Arabic dialect variant to prefer when `targetLang === 'ar'` (falls back to default Arabic). */
  arabicDialect?: TargetDialect;
  /** Optional localized labels (listener UI); defaults are Arabic. */
  labels?: CaptionsFeedLabels;
  /** Optional localized label for a detected source language code. */
  langLabel?: (code: string | undefined) => string | null;
  /** Locale for caption timestamps (default 'ar'). */
  locale?: string;
}

/**
 * Captions feed: newest at the bottom, auto-scrolls while the reader is
 * "pinned" near the end, and offers a jump-to-latest button otherwise.
 * Direction follows the displayed target language (RTL for Arabic/Hebrew,
 * LTR for English/German).
 */
export function CaptionsFeed({
  captions,
  fontSize,
  showSource = true,
  emptyTitle,
  emptyHint,
  targetLang = 'ar',
  arabicDialect,
  labels = DEFAULT_LABELS,
  langLabel,
  locale = 'ar',
}: CaptionsFeedProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const lastCountRef = useRef(0);
  const [following, setFollowing] = useState(true);

  const latestId = captions.length > 0 ? (captions[captions.length - 1]?.id ?? 0) : 0;
  const targetDir = targetLangDir(targetLang);

  const scrollToLatest = (smooth: boolean) => {
    const el = scrollRef.current;
    if (!el) return;
    pinnedRef.current = true;
    setFollowing(true);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const pinned = distance < 96;
    pinnedRef.current = pinned;
    setFollowing(pinned);
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const previousCount = lastCountRef.current;
    lastCountRef.current = captions.length;
    if (captions.length === 0) return;
    // Follow new captions when pinned; also jump to the end on first load/history.
    const appended = captions.length > previousCount || previousCount === 0;
    if (appended && (pinnedRef.current || previousCount === 0)) {
      el.scrollTop = el.scrollHeight;
      pinnedRef.current = true;
      setFollowing(true);
    }
  }, [latestId, captions.length, targetLang]);

  return (
    <div className="captions-wrap">
      <div
        className="captions"
        ref={scrollRef}
        onScroll={handleScroll}
        aria-live="polite"
        aria-label={labels.aria}
        tabIndex={0}
      >
        {captions.length === 0 ? (
          <div className="captions-empty">
            <div className="captions-empty-icon">
              <IconCaptions size={30} />
            </div>
            <p className="captions-empty-title">{emptyTitle}</p>
            {emptyHint ? <p className="captions-empty-hint">{emptyHint}</p> : null}
          </div>
        ) : (
          <ol className="captions-list">
            {captions.map((c) => {
              const isLatest = c.id === latestId;
              const lang = (langLabel ?? detectedLangLabel)(c.sourceLang);
              const translated = translationFor(c, targetLang, arabicDialect);
              const fallback = translated === '';
              const text = fallback ? c.source : translated;
              const textDir: 'rtl' | 'ltr' | 'auto' = fallback ? 'auto' : targetDir;
              return (
                <li key={c.id} className={`cap-card${isLatest ? ' is-latest' : ''}`}>
                  <p
                    className="cap-ar"
                    dir={textDir}
                    lang={fallback ? undefined : targetLang}
                    style={{ fontSize: `${fontSize}px` }}
                  >
                    {formatVerseRefs(text, targetDir === 'rtl')}
                  </p>
                  {showSource && !fallback ? (
                    <p
                      className="cap-src"
                      dir="auto"
                      style={{ fontSize: `${Math.max(13, Math.round(fontSize * 0.56))}px` }}
                    >
                      {formatVerseRefs(c.source, /[\u0590-\u06FF]/.test(c.source))}
                    </p>
                  ) : null}
                  <div className="cap-meta">
                    {lang ? <span className="chip chip-ghost">{lang}</span> : null}
                    {fallback ? <span className="chip chip-ghost">{labels.untranslated}</span> : null}
                    {/* Delivered mode is shown once in the feed toolbar; caption.audio only
                        reflects whether the relay attached server TTS (false in browser-TTS mode). */}
                    <span className="cap-time">{formatClock(c.ts, locale)}</span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
      {!following && captions.length > 0 ? (
        <button
          type="button"
          className="captions-jump"
          onClick={() => scrollToLatest(true)}
          aria-label={labels.jump}
        >
          {labels.jump}
        </button>
      ) : null}
    </div>
  );
}
