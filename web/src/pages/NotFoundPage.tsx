import { Link } from 'react-router-dom';
import { IconAlert, IconArrowForward, LogoMark } from '../components/icons';

/** * — unknown routes. */
export default function NotFoundPage() {
  return (
    <div className="page page-centered">
      <header className="topbar topbar-bare">
        <Link to="/" className="brand brand-sm" aria-label="ترجمة مباشرة — الصفحة الرئيسية">
          <LogoMark size={36} />
          <span className="brand-text">
            <span className="brand-name">ترجمة مباشرة</span>
          </span>
        </Link>
      </header>
      <main className="container-narrow stack-lg">
        <section className="card ended-card stack-md">
          <div className="ended-icon is-warn">
            <IconAlert size={26} />
          </div>
          <p className="eyebrow">خطأ ٤٠٤</p>
          <h1>الصفحة غير موجودة</h1>
          <p className="ended-reason">
            الرابط الذي فتحته غير صحيح أو تغيّر. يمكنك العودة إلى الرئيسية أو الانضمام برمز جلسة.
          </p>
          <div className="ended-actions">
            <Link to="/" className="btn btn-primary btn-lg">
              <IconArrowForward size={18} />
              الصفحة الرئيسية
            </Link>
            <Link to="/join" className="btn btn-secondary btn-lg">
              الانضمام بجلسة
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
