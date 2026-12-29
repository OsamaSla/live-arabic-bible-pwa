import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ApiError,
  fetchEditorStatus,
  updateEditorCode,
  updateSpeakerAccessCode,
  type EditorStatus,
} from '../lib/api';
import {
  clearEditorCode,
  getEditorCode,
  normalizeAccessCode,
  setEditorCode,
} from '../lib/access';
import { IconShield, LogoMark } from '../components/icons';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;

function generateCode(length = 8): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

function editorErrorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'admin_disabled') {
      return 'لوحة المحرر غير مفعّلة على الخادم حاليًا (لم يُضبط رمز المحرر).';
    }
    if (err.code === 'admin_required' || err.code === 'admin_auth_failed') {
      return 'رمز المحرر غير صحيح. تحقّق منه وأعد المحاولة.';
    }
    if (err.code === 'rate_limited') {
      return 'محاولات كثيرة خلال وقت قصير. انتظر دقيقة ثم أعد المحاولة.';
    }
    if (err.code === 'network') {
      return 'تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت ثم أعد المحاولة.';
    }
    if (err.code === 'secret_update_failed') {
      return 'تعذّر حفظ الرمز الجديد في Secret Manager. لم يتغيّر الرمز الحالي؛ حاول مرة أخرى.';
    }
    if (err.code === 'invalid_request') {
      return 'رمز الدخول غير صالح: استخدم من 6 إلى 64 حرفًا/رقمًا (يُسمح بـ - و _).';
    }
  }
  return 'حدث خطأ غير متوقع. حاول مرة أخرى.';
}

const PROVIDER_LABELS: Record<string, string> = {
  browser: 'المتصفح',
  deepgram: 'Deepgram',
  gemini: 'Gemini',
  openai: 'OpenAI',
  elevenlabs: 'ElevenLabs',
  mock: 'تجريبي',
};

/**
 * Owner editor (/editor). Protected by the separate ADMIN_CODE; lets the
 * owner view relay status and rotate the speaker access code and the editor
 * code without a redeploy (persisted to Secret Manager when configured).
 */
export default function EditorPage() {
  const [adminCode, setAdminCode] = useState('');
  const [unlocked, setUnlocked] = useState(false);
  const [checking, setChecking] = useState(true);
  const [status, setStatus] = useState<EditorStatus | null>(null);
  const [newCode, setNewCode] = useState('');
  const [newEditorCode, setNewEditorCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorNotice, setEditorNotice] = useState<string | null>(null);
  const [editorCopied, setEditorCopied] = useState(false);

  const load = useCallback(async (code: string): Promise<boolean> => {
    setBusy(true);
    setLoadError(null);
    try {
      const data = await fetchEditorStatus(code);
      setStatus(data);
      setUnlocked(true);
      setEditorCode(code);
      return true;
    } catch (err) {
      setUnlocked(false);
      setStatus(null);
      setLoadError(editorErrorMessage(err));
      if (
        err instanceof ApiError &&
        (err.code === 'admin_auth_failed' || err.code === 'admin_required')
      ) {
        clearEditorCode();
      }
      return false;
    } finally {
      setBusy(false);
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    const stored = getEditorCode();
    if (stored) void load(stored);
    else setChecking(false);
  }, [load]);

  const unlock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = normalizeAccessCode(adminCode);
    if (!clean) {
      setLoadError('أدخل رمز المحرر للمتابعة.');
      return;
    }
    setNotice(null);
    setError(null);
    const ok = await load(clean);
    if (ok) setAdminCode('');
  };

  const persist = async (candidate: string) => {
    const clean = normalizeAccessCode(candidate);
    if (!CODE_PATTERN.test(clean)) {
      setNotice(null);
      setError('رمز الدخول يجب أن يكون من 6 إلى 64 حرفًا/رقمًا (يُسمح بـ - و _).');
      return;
    }
    const editorCode = getEditorCode() ?? adminCode;
    if (!editorCode) {
      setUnlocked(false);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await updateSpeakerAccessCode(editorCode, clean);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              accessCode: result.accessCode,
              accessCodeRequired: true,
              persistence: result.persistence,
            }
          : prev,
      );
      setNewCode('');
      setNotice('تم حفظ رمز الدخول الجديد للمحاضر. سيُطلب الرمز الجديد عند الدخول إلى صفحة المحاضر.');
    } catch (err) {
      setError(editorErrorMessage(err));
      if (
        err instanceof ApiError &&
        (err.code === 'admin_auth_failed' || err.code === 'admin_required')
      ) {
        clearEditorCode();
        setUnlocked(false);
        setStatus(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const persistEditor = async (candidate: string) => {
    const clean = normalizeAccessCode(candidate);
    if (!CODE_PATTERN.test(clean)) {
      setEditorNotice(null);
      setEditorError('رمز المحرر يجب أن يكون من 6 إلى 64 حرفًا/رقمًا (يُسمح بـ - و _).');
      return;
    }
    const currentEditorCode = getEditorCode() ?? adminCode;
    if (!currentEditorCode) {
      setUnlocked(false);
      return;
    }
    setBusy(true);
    setEditorError(null);
    setEditorNotice(null);
    try {
      const result = await updateEditorCode(currentEditorCode, clean);
      setEditorCode(result.editorCode);
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              editorCode: result.editorCode,
              persistence: result.persistence,
            }
          : prev,
      );
      setNewEditorCode('');
      setEditorNotice('تم حفظ رمز المحرر الجديد. استخدم الرمز الجديد في الدخول القادم إلى لوحة التحكم.');
    } catch (err) {
      setEditorError(editorErrorMessage(err));
      if (
        err instanceof ApiError &&
        (err.code === 'admin_auth_failed' || err.code === 'admin_required')
      ) {
        clearEditorCode();
        setUnlocked(false);
        setStatus(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const copyCurrent = async () => {
    if (!status?.accessCode) return;
    try {
      await navigator.clipboard.writeText(status.accessCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard unavailable; user can select the text manually
    }
  };

  const copyCurrentEditor = async () => {
    if (!status?.editorCode) return;
    try {
      await navigator.clipboard.writeText(status.editorCode);
      setEditorCopied(true);
      window.setTimeout(() => setEditorCopied(false), 1600);
    } catch {
      // clipboard unavailable; user can select the text manually
    }
  };

  const logout = () => {
    clearEditorCode();
    setUnlocked(false);
    setStatus(null);
    setNewCode('');
    setNewEditorCode('');
    setNotice(null);
    setError(null);
    setLoadError(null);
    setEditorNotice(null);
    setEditorError(null);
  };

  if (checking) {
    return (
      <div className="route-fallback" role="status" aria-live="polite">
        <span className="spinner spinner-lg" aria-hidden="true" />
        <span>جارٍ التحقق…</span>
      </div>
    );
  }

  if (!unlocked || !status) {
    return (
      <div className="page page-centered" dir="rtl" lang="ar">
        <main className="container-narrow">
          <section className="card ended-card stack-md" aria-labelledby="editor-title">
            <span className="eyebrow">
              <IconShield size={15} />
              لوحة المالك
            </span>
            <div>
              <LogoMark size={42} />
            </div>
            <h1 id="editor-title">دخول المحرر</h1>
            <p className="ended-reason">
              لوحة التحكم مخصّصة لمالك التطبيق وتتطلب رمز المحرر (منفصل عن رمز دخول المحاضر).
            </p>
            <form className="stack-md" onSubmit={unlock} noValidate>
              <label className="field-label" htmlFor="editor-code">
                رمز المحرر
              </label>
              <input
                id="editor-code"
                className="code-input"
                dir="ltr"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={64}
                placeholder="EDITOR CODE"
                value={adminCode}
                autoFocus
                disabled={busy}
                aria-invalid={loadError ? true : undefined}
                aria-describedby={loadError ? 'editor-code-error' : undefined}
                onChange={(e) => {
                  setAdminCode(e.target.value.toUpperCase());
                  setLoadError(null);
                }}
              />
              {loadError ? (
                <p className="field-error" id="editor-code-error" role="alert">
                  {loadError}
                </p>
              ) : null}
              <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>
                {busy ? 'جارٍ التحقق…' : 'دخول المحرر'}
              </button>
            </form>
            <p className="field-hint">
              <Link to="/">العودة إلى الصفحة الرئيسية</Link>
            </p>
          </section>
        </main>
      </div>
    );
  }

  const persistenceIsSecret = status.persistence === 'secret-manager';

  return (
    <div className="page editor-page" dir="rtl" lang="ar">
      <main className="container-narrow stack-lg">
        <header className="editor-head">
          <Link to="/" className="brand" aria-label="العودة إلى الصفحة الرئيسية">
            <LogoMark size={40} />
            <span className="brand-text">
              <span className="brand-name">لوحة تحكم التطبيق</span>
              <span className="brand-sub">إعدادات المالك</span>
            </span>
          </Link>
          <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>
            خروج المحرر
          </button>
        </header>

        <section className="card stack-md" aria-labelledby="speaker-code-title">
          <span className="eyebrow">
            <IconShield size={15} />
            رمز دخول المحاضر
          </span>
          <h1 id="speaker-code-title" className="card-title">
            رمز دخول المحاضر
          </h1>
          <p className="ended-reason">
            يُطلب هذا الرمز فقط للمحاضر عند إنشاء جلسة أو بدء البث. المستمعون ينضمّون برمز الجلسة وحده دون أي رمز دخول.
          </p>

          {status.accessCode ? (
            <div className="editor-current-code">
              <span className="field-label">الرمز الحالي</span>
              <div className="editor-code-row">
                <code className="editor-code-value" dir="ltr">
                  {status.accessCode}
                </code>
                <button type="button" className="btn btn-secondary btn-sm" onClick={copyCurrent}>
                  {copied ? 'تم النسخ' : 'نسخ'}
                </button>
              </div>
            </div>
          ) : (
            <p className="field-hint">رمز دخول المحاضر غير مفعّل حاليًا؛ التطبيق مفتوح للمحاضرين.</p>
          )}

          <form
            className="stack-md"
            onSubmit={(event) => {
              event.preventDefault();
              void persist(newCode);
            }}
            noValidate
          >
            <label className="field-label" htmlFor="new-speaker-code">
              تعيين رمز جديد
            </label>
            <div className="editor-code-row">
              <input
                id="new-speaker-code"
                className="code-input"
                dir="ltr"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={64}
                placeholder="رمز جديد (6–64 حرفًا)"
                value={newCode}
                disabled={busy}
                onChange={(e) => {
                  setNewCode(e.target.value.toUpperCase());
                  setError(null);
                  setNotice(null);
                }}
              />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => {
                  setNewCode(generateCode());
                  setError(null);
                  setNotice(null);
                }}
              >
                توليد تلقائي
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy || !newCode.trim()}>
                {busy ? 'جارٍ الحفظ…' : 'حفظ الرمز'}
              </button>
            </div>
            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}
            {notice ? (
              <p className="field-hint" role="status">
                {notice}
              </p>
            ) : null}
            <p className="field-hint">
              {persistenceIsSecret
                ? 'يُحفظ الرمز الجديد في Secret Manager تلقائيًا ويستمر بعد إعادة التشغيل. المحاضرون الحاليون بحاجة إلى إدخال الرمز الجديد في المرة القادمة.'
                : 'الحفظ مؤقت في ذاكرة الخادم فقط (لم يُضبط GCP_PROJECT_ID على الخادم).'}
            </p>
          </form>
        </section>

        <section className="card stack-md" aria-labelledby="editor-code-title">
          <span className="eyebrow">
            <IconShield size={15} />
            أمان لوحة التحكم
          </span>
          <h2 id="editor-code-title" className="card-title">
            رمز المحرر
          </h2>
          <p className="ended-reason">
            رمز الدخول إلى لوحة التحكم هذه فقط. لا يؤثر تغييره على المحاضرين أو المستمعين، ويسري الرمز الجديد فورًا.
          </p>

          {status.editorCode ? (
            <div className="editor-current-code">
              <span className="field-label">الرمز الحالي</span>
              <div className="editor-code-row">
                <code className="editor-code-value" dir="ltr">
                  {status.editorCode}
                </code>
                <button type="button" className="btn btn-secondary btn-sm" onClick={copyCurrentEditor}>
                  {editorCopied ? 'تم النسخ' : 'نسخ'}
                </button>
              </div>
            </div>
          ) : null}

          <form
            className="stack-md"
            onSubmit={(event) => {
              event.preventDefault();
              void persistEditor(newEditorCode);
            }}
            noValidate
          >
            <label className="field-label" htmlFor="new-editor-code">
              تعيين رمز محرر جديد
            </label>
            <div className="editor-code-row">
              <input
                id="new-editor-code"
                className="code-input"
                dir="ltr"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={64}
                placeholder="رمز محرر جديد (6–64 حرفًا)"
                value={newEditorCode}
                disabled={busy}
                onChange={(e) => {
                  setNewEditorCode(e.target.value.toUpperCase());
                  setEditorError(null);
                  setEditorNotice(null);
                }}
              />
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => {
                  setNewEditorCode(generateCode(12));
                  setEditorError(null);
                  setEditorNotice(null);
                }}
              >
                توليد تلقائي
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy || !newEditorCode.trim()}>
                {busy ? 'جارٍ الحفظ…' : 'حفظ رمز المحرر'}
              </button>
            </div>
            {editorError ? (
              <p className="field-error" role="alert">
                {editorError}
              </p>
            ) : null}
            {editorNotice ? (
              <p className="field-hint" role="status">
                {editorNotice}
              </p>
            ) : null}
            <p className="field-hint">
              {persistenceIsSecret
                ? 'يُحفظ الرمز الجديد في Secret Manager تلقائيًا ويستمر بعد إعادة التشغيل. ستحتاج إلى الرمز الجديد في الدخول القادم، ويمكن استرجاعه من السر assembly-admin-code.'
                : 'الحفظ مؤقت في ذاكرة الخادم فقط (لم يُضبط GCP_PROJECT_ID على الخادم).'}
            </p>
          </form>
        </section>

        <section className="card stack-md" aria-labelledby="status-title">
          <h2 id="status-title" className="card-title">
            حالة الخادم
          </h2>
          <dl className="editor-status-grid">
            <div>
              <dt>التعرّف على الكلام (STT)</dt>
              <dd>{PROVIDER_LABELS[status.providers.stt] ?? status.providers.stt}</dd>
            </div>
            <div>
              <dt>الترجمة (MT)</dt>
              <dd>{PROVIDER_LABELS[status.providers.mt] ?? status.providers.mt}</dd>
            </div>
            <div>
              <dt>الصوت (TTS)</dt>
              <dd>{PROVIDER_LABELS[status.providers.tts] ?? status.providers.tts}</dd>
            </div>
            <div>
              <dt>الوضع</dt>
              <dd>{status.demoMode ? 'تجريبي' : 'مباشر'}</dd>
            </div>
            <div>
              <dt>إرسال الجلسات بالبريد</dt>
              <dd>{status.reporting.email ? 'مفعّل' : 'غير مفعّل'}</dd>
            </div>
            <div>
              <dt>الجلسات النشطة الآن</dt>
              <dd>{status.activeRooms}</dd>
            </div>
            <div>
              <dt>حفظ رمز الدخول</dt>
              <dd>{persistenceIsSecret ? 'Secret Manager' : 'الذاكرة فقط'}</dd>
            </div>
            <div>
              <dt>حد المستمعين للجلسة</dt>
              <dd>{status.limits.maxListenersPerRoom}</dd>
            </div>
          </dl>
        </section>

        <p className="field-hint">
          <Link to="/">العودة إلى الصفحة الرئيسية</Link>
        </p>
      </main>
    </div>
  );
}
