import { useCallback, useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

function getWakeLockApi(): WakeLockLike | null {
  if (typeof navigator === 'undefined') return null;
  const api = (navigator as unknown as { wakeLock?: WakeLockLike }).wakeLock;
  return api && typeof api.request === 'function' ? api : null;
}

export interface WakeLockStatus {
  /** True while the screen wake lock is held. */
  active: boolean;
  /** False on browsers without the Screen Wake Lock API (e.g. older iOS Safari). */
  supported: boolean;
  /** Re-request after a user gesture (some browsers require this after errors). */
  reacquire: () => void;
}

/**
 * Keeps the host's screen awake while a session is live. The lock is released
 * automatically when the tab is hidden and re-acquired when it becomes visible
 * again (browsers drop wake locks on visibility change).
 */
export function useWakeLock(enabled: boolean): WakeLockStatus {
  const supported = getWakeLockApi() !== null;
  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const enabledRef = useRef(enabled);
  const [token, setToken] = useState(0);

  const reacquire = useCallback(() => setToken((t) => t + 1), []);

  useEffect(() => {
    enabledRef.current = enabled;
    const api = getWakeLockApi();
    let cancelled = false;

    const release = () => {
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      setActive(false);
      if (sentinel && !sentinel.released) void sentinel.release().catch(() => undefined);
    };

    const acquire = async () => {
      if (!api || !enabledRef.current || cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const existing = sentinelRef.current;
      if (existing && !existing.released) return;
      try {
        const sentinel = await api.request('screen');
        if (cancelled || !enabledRef.current) {
          void sentinel.release().catch(() => undefined);
          return;
        }
        sentinelRef.current = sentinel;
        setActive(true);
        sentinel.addEventListener('release', () => {
          if (sentinelRef.current === sentinel) {
            sentinelRef.current = null;
            setActive(false);
          }
        });
      } catch {
        if (!cancelled) setActive(false);
      }
    };

    if (enabled) void acquire();
    else release();

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && enabledRef.current) void acquire();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, token]);

  // Always release on unmount.
  useEffect(
    () => () => {
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      if (sentinel && !sentinel.released) void sentinel.release().catch(() => undefined);
    },
    [],
  );

  return { active, supported, reacquire };
}
