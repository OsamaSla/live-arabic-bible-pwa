import { UI_LANGS, uiLangOption, type UiLang } from '../lib/i18n';
import { IconGlobe } from './icons';

export interface LanguageSwitcherProps {
  value: UiLang;
  onChange: (lang: UiLang) => void;
  /** Accessible label ("Interface language" in the active language). */
  label: string;
  className?: string;
}

/**
 * Visible UI-language button (globe + language name) used on the landing page
 * and the listener flow. Shows endonyms: العربية / English / Deutsch / עברית.
 */
export function LanguageSwitcher({ value, onChange, label, className }: LanguageSwitcherProps) {
  return (
    <label className={`lang-switch${className ? ` ${className}` : ''}`} title={label}>
      <IconGlobe size={15} />
      <select
        className="lang-select"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as UiLang)}
      >
        {UI_LANGS.map((lang) => (
          <option key={lang} value={lang} lang={lang}>
            {uiLangOption(lang)?.nativeLabel ?? lang}
          </option>
        ))}
      </select>
    </label>
  );
}
