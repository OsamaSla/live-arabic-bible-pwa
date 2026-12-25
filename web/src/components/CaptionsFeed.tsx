import { useLayoutEffect, useRef, useState } from 'react';
import type { CaptionEvent } from '@assembly/shared';
import { detectedLangLabel } from '../lib/room';
import { formatClock } from '../lib/format';
import { IconCaptions } from './icons';

export interface CaptionsFeedProps {
  captions: readonly CaptionEvent[];
  /** Arabic caption font size in px. */
  fontSize: number;
  /** Show the original-language line under each translation. */
  showSource?: boolean;
  emptyTitle: string;
  emptyHint?: string;
}

/**
 * RTL captions feed: newest at the bottom, auto-scrolls while the reader is
 * "pinned" near the end, and offers a jump-to-latest button otherwise.
 */
export function CaptionsFeed({
  captions,
  fontSize,
  showSource = true,
  emptyTitle,
  emptyHint,
}: CaptionsFeedProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const lastCountRef = useRef(0);
  const [following, setFollowing] = useState(true);

  const latestId = captions.length > 0 ? (captions[captions.length - 1]?.id ?? 0) : 0;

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
  }, [latestId, captions.length]);

  return (
    <div className="captions-wrap">
      <div
        className="captions"
        ref={scrollRef}
        onScroll={handleScroll}
        aria-live="polite"
        aria-label="الترجمة الفورية"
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
              const lang = detectedLangLabel(c.sourceLang);
              return (
                <li key={c.id} className={`cap-card${isLatest ? ' is-latest' : ''}`}>
                  <p className="cap-ar" dir="rtl" lang="ar" style={{ fontSize: `${fontSize}px` }}>
                    {c.arabic}
                  </p>
                  {showSource ? (
                    <p
                      className="cap-src"
                      dir="auto"
                      style={{ fontSize: `${Math.max(13, Math.round(fontSize * 0.56))}px` }}
                    >
                      {c.source}
                    </p>
                  ) : null}
                  <div className="cap-meta">
                    {lang ? <span className="chip chip-ghost">{lang}</span> : null}
                    {c.audio === false ? <span className="chip chip-ghost">نص فقط</span> : null}
                    <span className="cap-time">{formatClock(c.ts)}</span>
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
          aria-label="الانتقال إلى أحدث ترجمة"
        >
          أحدث الترجمة
        </button>
      ) : null}
    </div>
  );
}
