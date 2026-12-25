import { Link } from 'react-router-dom';
import { SOURCE_LANGS, TARGET_DIALECTS } from '@assembly/shared';
import { RoomCodeForm } from '../components/RoomCodeForm';
import {
  IconAudioLines,
  IconBook,
  IconCaptions,
  IconHeadphones,
  IconMic,
  IconShield,
  IconSpark,
  LogoMark,
} from '../components/icons';

const STEPS: ReadonlyArray<{ n: string; title: string; body: string }> = [
  {
    n: '١',
    title: 'المحاضر يفتح جلسة',
    body: 'يختار لغة المتحدث واللهجة العربية، ثم يسمح للميكروفون. يظهر له رمز الجلسة ورمز QR فورًا.',
  },
  {
    n: '٢',
    title: 'المستمعون ينضمّون بالرمز',
    body: 'يمسح المستمع رمز QR بكاميرا هاتفه أو يُدخل الرمز المكوّن من ستة أحرف، ويختار طريقة المتابعة.',
  },
  {
    n: '٣',
    title: 'الترجمة تصل نصًّا وصوتًا',
    body: 'تتحوّل كل جملة إلى ترجمة عربية تظهر على الشاشة، مع صوت عربي مُخلَّق لمن أراد الاستماع.',
  },
];

const LANGS = SOURCE_LANGS.filter((l) => l.code !== 'auto');

/** / — landing page: explains the experience and routes to host/listener flows. */
export default function LandingPage() {
  return (
    <div className="page page-landing">
      <a className="skip-link" href="#main">
        تخطَّ إلى المحتوى
      </a>

      <header className="topbar container">
        <Link to="/" className="brand" aria-label="ترجمة مباشرة — الصفحة الرئيسية">
          <LogoMark size={42} />
          <span className="brand-text">
            <span className="brand-name">ترجمة مباشرة</span>
            <span className="brand-sub">للتعليم الكتابي</span>
          </span>
        </Link>
        <nav className="topnav" aria-label="التنقل الرئيسي">
          <Link to="/host" className="btn btn-ghost btn-sm">
            <IconMic size={16} />
            <span>للمحاضر</span>
          </Link>
          <Link to="/join" className="btn btn-secondary btn-sm">
            <IconHeadphones size={16} />
            <span>للمستمع</span>
          </Link>
        </nav>
      </header>

      <main id="main">
        <section className="hero container">
          <div className="hero-glow" aria-hidden="true" />
          <div className="hero-copy">
            <span className="eyebrow">
              <IconSpark size={15} />
              ترجمة فورية · نص وصوت
            </span>
            <h1 className="hero-title">
              اسمع التعليم بلغته
              <span className="hero-title-accent"> وتابع الترجمة العربية لحظة بلحظة</span>
            </h1>
            <p className="hero-lead">
              تطبيق ويب يعمل من المتصفح مباشرة: المحاضر يتحدّث بالإنجليزية أو الألمانية أو العبرية أو
              الفرنسية، والمستمعون يقرؤون الترجمة العربية ويستمعون إليها صوتًا مُخلَّقًا — دون تثبيت أي
              تطبيق.
            </p>
            <div className="hero-actions">
              <Link to="/host" className="btn btn-primary btn-lg">
                <IconMic size={20} />
                ابدأ جلسة كمحاضر
              </Link>
              <Link to="/join" className="btn btn-secondary btn-lg">
                <IconHeadphones size={20} />
                انضم كمستمع
              </Link>
            </div>
            <ul className="hero-langs" aria-label="اللغات المدعومة للمتحدث">
              {LANGS.map((l) => (
                <li key={l.code} className="chip">
                  <span>{l.labelAr}</span>
                  <span className="chip-en" dir="ltr">
                    {l.labelEn}
                  </span>
                </li>
              ))}
              <li className="chip chip-teal">
                <IconSpark size={13} />
                <span>اكتشاف تلقائي</span>
              </li>
            </ul>
          </div>

          <div className="hero-stage" aria-hidden="true">
            <div className="stage-phone">
              <div className="stage-top">
                <span className="stage-live">
                  <span className="status-dot" />
                  مباشر
                </span>
                <span className="stage-code" dir="ltr">
                  K7M2QX
                </span>
              </div>
              <div className="stage-card">
                <p className="stage-ar" dir="rtl" lang="ar">
                  «لِأَنَّهُ هَكَذَا أَحَبَّ اللهُ الْعَالَمَ حَتَّى بَذَلَ ابْنَهُ الْوَحِيدَ»
                </p>
                <p className="stage-src" dir="ltr" lang="en">
                  “For God so loved the world, that he gave his only begotten Son…”
                </p>
                <div className="stage-meta">
                  <span>فان دايك · يوحنا ٣:١٦</span>
                  <span className="stage-wave">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                </div>
              </div>
              <div className="stage-modes">
                <span className="stage-mode is-on">
                  <IconHeadphones size={14} /> صوت + نص
                </span>
                <span className="stage-mode">
                  <IconCaptions size={14} /> نص فقط
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="section container" aria-labelledby="features-title">
          <header className="section-head">
            <span className="eyebrow">لماذا «ترجمة مباشرة»؟</span>
            <h2 id="features-title">مصمَّم لاجتماعات التعليم والوعظ</h2>
          </header>
          <div className="feature-grid">
            <article className="card feature-card">
              <span className="feature-icon">
                <IconAudioLines size={22} />
              </span>
              <h3>تأخير منخفض أثناء الكلام</h3>
              <p>
                يُرسل صوت المحاضر على شكل مقاطع قصيرة عبر WebSocket، وتظهر الترجمة العربية بعد ثوانٍ
                قليلة من نهاية كل جملة، مع الحفاظ على تزامن الصوت والنص.
              </p>
            </article>
            <article className="card feature-card">
              <span className="feature-icon">
                <IconBook size={22} />
              </span>
              <h3>التزام بترجمة فان دايك</h3>
              <p>
                عند اقتباس آيات الكتاب المقدس تُقدَّم صياغة <strong>ترجمة فان دايك</strong> على أسلوب
                اللهجة، وبقية الكلام يُترجم بأسلوب اللهجة التي يختارها المحاضر.
              </p>
            </article>
            <article className="card feature-card">
              <span className="feature-icon">
                <IconCaptions size={22} />
              </span>
              <h3>ثلاثة أوضاع للمستمع</h3>
              <p>
                «صوت + نص»، «صوت فقط»، أو «نص فقط» — ويمكن للمستمع تبديل الوضع في أي لحظة دون مغادرة
                الجلسة، مع تحكّم بحجم الخط.
              </p>
            </article>
            <article className="card feature-card">
              <span className="feature-icon">
                <IconShield size={22} />
              </span>
              <h3>بثّ مباشر بلا تسجيل</h3>
              <p>
                الصوت والنصوص تمرّ عبر خادم البث فقط ولا تُخزَّن؛ وقاعدة البيانات تحتفظ ببيانات وصفية
                للجلسة (الرمز، اللغة، اللهجة، الحالة) فحسب.
              </p>
            </article>
          </div>
        </section>

        <section className="section container" aria-labelledby="steps-title">
          <header className="section-head">
            <span className="eyebrow">كيف تعمل؟</span>
            <h2 id="steps-title">ثلاث خطوات من الميكروفون إلى الأذن</h2>
          </header>
          <ol className="steps">
            {STEPS.map((step) => (
              <li key={step.n} className="card step-card">
                <span className="step-num" aria-hidden="true">
                  {step.n}
                </span>
                <div>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section className="section container" aria-labelledby="join-title">
          <div className="card join-strip">
            <div className="join-strip-copy">
              <span className="eyebrow">
                <IconHeadphones size={15} />
                للمستمعين
              </span>
              <h2 id="join-title">لديك رمز جلسة؟</h2>
              <p>
                أدخل الرمز المكوّن من ستة أحرف كما يظهر على شاشة المحاضر، أو انضم مباشرة عبر رابط
                الدعوة أو رمز QR.
              </p>
              <div className="dialect-row" aria-label="اللهجات العربية المتاحة">
                {TARGET_DIALECTS.map((d) => (
                  <span key={d.id} className="chip chip-ghost">
                    {d.labelAr}
                  </span>
                ))}
              </div>
            </div>
            <div className="join-strip-form">
              <RoomCodeForm />
              <p className="field-hint">
                لا حاجة إلى حساب للمستمعين، ولا إلى تثبيت تطبيق — التطبيق يعمل من المتصفح، ويمكن
                إضافته إلى الشاشة الرئيسية كتطبيق ويب تقدّمي.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer container">
        <div className="footer-brand">
          <LogoMark size={30} />
          <span>ترجمة مباشرة — للمحاضر والمستمع في اجتماعات التعليم الكتابي.</span>
        </div>
        <p className="footer-note">
          الترجمة الآلية قد تخطئ؛ راجع النص الأصلي عند الحاجة، وخاصة في الاقتباسات الكتابية.
        </p>
      </footer>
    </div>
  );
}
