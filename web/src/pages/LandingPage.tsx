import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { SOURCE_LANGS, TARGET_DIALECTS } from '@assembly/shared';
import { RoomCodeForm } from '../components/RoomCodeForm';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { formatVerseRefs } from '../lib/bidi';
import {
  LANDING_STRINGS,
  MODE_TEXTS,
  detectUiLang,
  dialectLabelFor,
  persistUiLang,
  sourceLangLabelFor,
  uiLangDir,
  type UiLang,
} from '../lib/i18n';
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

/** / — landing page: explains the experience and routes to host/listener flows (localized ar/en/de/he). */
export default function LandingPage() {
  const [uiLang, setUiLang] = useState<UiLang>(detectUiLang);
  const t = LANDING_STRINGS[uiLang];
  const LANGS = SOURCE_LANGS.filter((l) => l.code !== 'auto');

  useEffect(() => {
    const root = document.documentElement;
    const prevLang = root.lang;
    const prevDir = root.dir;
    const prevTitle = document.title;
    root.lang = uiLang;
    root.dir = uiLangDir(uiLang);
    document.title = `${t.brandName} — ${t.brandSub}`;
    return () => {
      root.lang = prevLang || 'ar';
      root.dir = prevDir || 'rtl';
      document.title = prevTitle;
    };
  }, [uiLang, t]);

  function changeUiLang(next: UiLang): void {
    setUiLang(next);
    persistUiLang(next);
  }

  const steps = [
    { n: t.stepNumbers[0], title: t.step1Title, body: t.step1Body },
    { n: t.stepNumbers[1], title: t.step2Title, body: t.step2Body },
    { n: t.stepNumbers[2], title: t.step3Title, body: t.step3Body },
  ];

  return (
    <div className="page page-landing">
      <a className="skip-link" href="#main">
        {t.skipToContent}
      </a>

      <header className="topbar container">
        <Link to="/" className="brand" aria-label={t.brandName}>
          <LogoMark size={42} />
          <span className="brand-text">
            <span className="brand-name">{t.brandName}</span>
            <span className="brand-sub">{t.brandSub}</span>
          </span>
        </Link>
        <nav className="topnav" aria-label={t.navAria}>
          <LanguageSwitcher value={uiLang} onChange={changeUiLang} label={t.uiLangLabel} />
          <Link to="/host" className="btn btn-ghost btn-sm">
            <IconMic size={16} />
            <span>{t.forHosts}</span>
          </Link>
          <Link to="/join" className="btn btn-secondary btn-sm">
            <IconHeadphones size={16} />
            <span>{t.forListeners}</span>
          </Link>
        </nav>
      </header>

      <main id="main">
        <section className="hero container">
          <div className="hero-glow" aria-hidden="true" />
          <div className="hero-copy">
            <span className="eyebrow">
              <IconSpark size={15} />
              {t.heroEyebrow}
            </span>
            <h1 className="hero-title">
              {t.heroTitle}
              <span className="hero-title-accent">{t.heroTitleAccent}</span>
            </h1>
            <p className="hero-lead">{t.heroLead}</p>
            <div className="hero-actions">
              <Link to="/host" className="btn btn-primary btn-lg">
                <IconMic size={20} />
                {t.startHost}
              </Link>
              <Link to="/join" className="btn btn-secondary btn-lg">
                <IconHeadphones size={20} />
                {t.joinListener}
              </Link>
            </div>
            <ul className="hero-langs" aria-label={t.heroLangsAria}>
              {LANGS.map((l) => (
                <li key={l.code} className="chip">
                  <span>{sourceLangLabelFor(l.code, uiLang)}</span>
                  {uiLang !== 'en' && uiLang !== 'de' ? (
                    <span className="chip-en" dir="ltr">
                      {l.labelEn}
                    </span>
                  ) : null}
                </li>
              ))}
              <li className="chip chip-teal">
                <IconSpark size={13} />
                <span>{t.autoDetect}</span>
              </li>
            </ul>
          </div>

          <div className="hero-stage" aria-hidden="true">
            <div className="stage-phone">
              <div className="stage-top">
                <span className="stage-live">
                  <span className="status-dot" />
                  {t.stageLive}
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
                  <span className="stage-ref">
                    {t.stageMetaLabel} · {t.stageMetaBook}{' '}
                    <span className="verse-ref">
                      {formatVerseRefs(t.stageMetaRef, uiLangDir(uiLang) === 'rtl')}
                    </span>
                  </span>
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
                  <IconHeadphones size={14} /> {MODE_TEXTS[uiLang].audio_captions.short}
                </span>
                <span className="stage-mode">
                  <IconCaptions size={14} /> {MODE_TEXTS[uiLang].captions_only.short}
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="section container" aria-labelledby="features-title">
          <header className="section-head">
            <span className="eyebrow">{t.featuresEyebrow}</span>
            <h2 id="features-title">{t.featuresTitle}</h2>
          </header>
          <div className="feature-grid">
            <article className="card feature-card">
              <span className="feature-icon">
                <IconAudioLines size={22} />
              </span>
              <h3>{t.feature1Title}</h3>
              <p>{t.feature1Body}</p>
            </article>
            <article className="card feature-card">
              <span className="feature-icon">
                <IconBook size={22} />
              </span>
              <h3>{t.feature2Title}</h3>
              <p>{t.feature2Body}</p>
            </article>
            <article className="card feature-card">
              <span className="feature-icon">
                <IconCaptions size={22} />
              </span>
              <h3>{t.feature3Title}</h3>
              <p>{t.feature3Body}</p>
            </article>
            <article className="card feature-card">
              <span className="feature-icon">
                <IconShield size={22} />
              </span>
              <h3>{t.feature4Title}</h3>
              <p>{t.feature4Body}</p>
            </article>
          </div>
        </section>

        <section className="section container" aria-labelledby="steps-title">
          <header className="section-head">
            <span className="eyebrow">{t.stepsEyebrow}</span>
            <h2 id="steps-title">{t.stepsTitle}</h2>
          </header>
          <ol className="steps">
            {steps.map((step) => (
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
                {t.joinEyebrow}
              </span>
              <h2 id="join-title">{t.joinTitle}</h2>
              <p>{t.joinBody}</p>
              <div className="dialect-row" aria-label={t.dialectsAria}>
                {TARGET_DIALECTS.map((d) => (
                  <span key={d.id} className="chip chip-ghost">
                    {dialectLabelFor(d.id, uiLang)}
                  </span>
                ))}
              </div>
            </div>
            <div className="join-strip-form">
              <RoomCodeForm
                labels={{ label: t.codeFormLabel, button: t.codeFormButton, error: t.codeFormError }}
              />
              <p className="field-hint">{t.joinHint}</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer container">
        <div className="footer-brand">
          <LogoMark size={30} />
          <span>{t.footerBrand}</span>
        </div>
        <p className="footer-note">{t.footerNote}</p>
      </footer>
    </div>
  );
}
