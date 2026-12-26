import {
  SOURCE_LANGS,
  TARGET_DIALECTS,
  type SourceLang,
  type TargetDialect,
} from '@assembly/shared';

export interface SourceLangControlProps {
  value: SourceLang;
  onChange: (value: SourceLang) => void;
  disabled?: boolean;
}

export interface DialectControlProps {
  value: TargetDialect;
  onChange: (value: TargetDialect) => void;
  disabled?: boolean;
  /** Optional custom label (defaults to the Arabic translation dialect label). */
  label?: string;
}

/** Chip-style source language picker for the host setup screen. */
export function SourceLangChips({ value, onChange, disabled }: SourceLangControlProps) {
  return (
    <div className="chips" role="radiogroup" aria-label="لغة المتحدث">
      {SOURCE_LANGS.map((l) => {
        const selected = value === l.code;
        return (
          <button
            key={l.code}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            className={`chip-option${selected ? ' is-selected' : ''}`}
            onClick={() => onChange(l.code)}
          >
            <span className="chip-option-ar">{l.labelAr}</span>
            {l.code !== 'auto' ? (
              <span className="chip-option-en" dir="ltr">
                {l.labelEn}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Chip-style Arabic dialect picker for the host setup screen. */
export function DialectChips({ value, onChange, disabled }: DialectControlProps) {
  return (
    <div className="chips" role="radiogroup" aria-label="اللهجة العربية">
      {TARGET_DIALECTS.map((d) => {
        const selected = value === d.id;
        return (
          <button
            key={d.id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            className={`chip-option${selected ? ' is-selected' : ''}`}
            onClick={() => onChange(d.id)}
          >
            <span className="chip-option-ar">{d.labelAr}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Compact select for live changes inside the host studio. */
export function SourceLangSelect({ value, onChange, disabled, id = 'source-lang' }: SourceLangControlProps & { id?: string }) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        لغة المتحدث
      </label>
      <div className="select-wrap">
        <select
          id={id}
          className="select"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value as SourceLang)}
        >
          {SOURCE_LANGS.map((l) => (
            <option key={l.code} value={l.code}>
              {l.code === 'auto' ? l.labelAr : `${l.labelAr} — ${l.labelEn}`}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function DialectSelect({
  value,
  onChange,
  disabled,
  label = 'اللهجة العربية',
  id = 'dialect',
}: DialectControlProps & { id?: string }) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="select-wrap">
        <select
          id={id}
          className="select"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value as TargetDialect)}
        >
          {TARGET_DIALECTS.map((d) => (
            <option key={d.id} value={d.id}>
              {d.labelAr}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
