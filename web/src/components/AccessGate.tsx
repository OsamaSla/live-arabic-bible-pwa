import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, fetchPublicConfig, verifyAccessCode } from '../lib/api';
import {
  ACCESS_REQUIRED_EVENT,
  clearAccessCode,
  getAccessCode,
  normalizeAccessCode,
  setAccessCode,
} from '../lib/access';
import { IconShield, LogoMark } from './icons';

type GateState = 'checking' | 'open' | 'locked';

function accessErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'access_code_invalid' || err.code === 'access_code_required') {
      return 'رمز الدخول غير صحيح. تحقّق منه وأعد المحاولة.';
    }
    if (err.code === 'rate_limited') {
      return 'محاولات كثيرة خلال وقت قصير. انتظر دقيقة ثم أعد المحاولة.';
    }
    if (err.code === 'network') {
      return 'تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت ثم أعد المحاولة.';
    }
  }
  return 'تعذّر التحقق من رمز الدخول. حاول مرة أخرى.';
}

/**
 * Client-side gate for relays configured with ACCESS_CODE. The relay enforces
 * the same code on every API/socket call; this screen simply unlocks the UI
 * and stores the code on the device for later visits.
 */
export function AccessGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>('checking');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const checkStored = useCallback(async () => {
    let required = false;
    try {
      const cfg = await fetchPublicConfig();
      required = cfg.accessCodeRequired === true;
    } catch {
      // Relay unreachable: let the pages show their own network errors.
      setState('open');
      return;
    }
    if (!required) {
      setState('open');
      return;
    }
    const stored = getAccessCode();
    if (!stored) {
      setState('locked');
      return;
    }
    try {
      await verifyAccessCode(stored);
      setState('open');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'network') {
        setError(accessErrorMessage(err));
        setState('locked');
        return;
      }
      clearAccessCode();
      setState('locked');
    }
  }, []);

  useEffect(() => {
    void checkStored();
  }, [checkStored]);

  useEffect(() => {
    const onRequired = () => {
      setCode('');
      setError(null);
      setState('locked');
    };
    window.addEventListener(ACCESS_REQUIRED_EVENT, onRequired);
    return () => window.removeEventListener(ACCESS_REQUIRED_EVENT, onRequired);
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = normalizeAccessCode(code);
    if (!clean) {
      setError('أدخل رمز الدخول للمتابعة.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await verifyAccessCode(clean);
      setAccessCode(clean);
      setCode('');
      setState('open');
    } catch (err) {
      setError(accessErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (state === 'open') return <>{children}</>;
  if (state === 'checking') {
    return (
      <div className="route-fallback" role="status" aria-live="polite">
        <span className="spinner spinner-lg" aria-hidden="true" />
        <span>جارٍ التحقق…</span>
      </div>
    );
  }

  return (
    <div className="page page-centered" dir="rtl" lang="ar">
      <main className="container-narrow">
        <section className="card ended-card stack-md" aria-labelledby="access-title">
          <span className="eyebrow">
            <IconShield size={15} />
            دخول المحاضر
          </span>
          <div>
            <LogoMark size={42} />
          </div>
          <h1 id="access-title">رمز دخول المحاضر</h1>
          <p className="ended-reason">
            هذه المساحة مخصّصة للمحاضر ومحمية برمز دخول لحماية خدمة التعرّف على الصوت. المستمعون لا يحتاجون إلى هذا الرمز.
          </p>
          <form className="stack-md" onSubmit={submit} noValidate>
            <label className="field-label" htmlFor="access-code">
              رمز الدخول
            </label>
            <input
              id="access-code"
              className="code-input"
              dir="ltr"
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={64}
              placeholder="XXXX-XXXX"
              value={code}
              autoFocus
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'access-error' : undefined}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase());
                setError(null);
              }}
            />
            {error ? (
              <p className="field-error" id="access-error" role="alert">
                {error}
              </p>
            ) : null}
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
              {busy ? 'جارٍ التحقق…' : 'دخول'}
            </button>
          </form>
          <p className="field-hint">لا تعرف الرمز؟ اطلبه من منسّق الجلسة أو صاحب التطبيق.</p>
        </section>
      </main>
    </div>
  );
}
