import { useId, useState, type FormEvent } from 'react';
import { GLOSSARY_LIMITS, type GlossaryEntry } from '@assembly/shared';
import { cleanGlossary, hasGlossaryTerm, makeGlossaryEntry } from '../lib/glossary';
import { toArabicDigits } from '../lib/format';
import { IconPlus, IconTrash } from './icons';

export interface GlossaryEditorProps {
  entries: GlossaryEntry[];
  onChange: (entries: GlossaryEntry[]) => void;
  disabled?: boolean;
  /** Tighter layout for the studio side panel. */
  compact?: boolean;
}

/**
 * Host-managed list of recurring speaker terms/names with preferred Arabic
 * renderings. The server forwards it to the translator so names, ministries
 * and key vocabulary stay consistent during the session.
 */
export function GlossaryEditor({ entries, onChange, disabled = false, compact = false }: GlossaryEditorProps) {
  const baseId = useId();
  const errorId = `${baseId}-error`;
  const [term, setTerm] = useState('');
  const [arabic, setArabic] = useState('');
  const [error, setError] = useState<string | null>(null);

  const full = entries.length >= GLOSSARY_LIMITS.maxEntries;
  const locked = disabled || full;
  const canAdd = !disabled && !full && term.trim().length > 0 && arabic.trim().length > 0;

  function handleAdd(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (disabled) return;
    if (full) {
      setError(`بلغت الحد الأقصى (${toArabicDigits(GLOSSARY_LIMITS.maxEntries)} مصطلحًا). احذف واحدًا لإضافة غيره.`);
      return;
    }
    const entry = makeGlossaryEntry(term, arabic);
    if (!entry) {
      setError('اكتب المصطلح وترجمته العربية معًا.');
      return;
    }
    if (hasGlossaryTerm(entries, entry.term)) {
      setError(`«${entry.term}» موجود في القائمة بالفعل — احذفه أولًا إن أردت تعديل ترجمته.`);
      return;
    }
    onChange(cleanGlossary([...entries, entry]));
    setTerm('');
    setArabic('');
    setError(null);
  }

  function handleRemove(index: number): void {
    if (disabled) return;
    onChange(entries.filter((_, i) => i !== index));
    setError(null);
  }

  return (
    <div className={`glossary${compact ? ' is-compact' : ''}`}>
      {entries.length > 0 ? (
        <ul className="glossary-list" aria-label="المصطلحات المضافة">
          {entries.map((entry, index) => (
            <li key={`${entry.term}-${index}`} className="glossary-item">
              <span className="glossary-term" dir="auto">
                {entry.term}
              </span>
              <span className="glossary-arrow" aria-hidden="true">
                ←
              </span>
              <span className="glossary-arabic">{entry.arabic}</span>
              <button
                type="button"
                className="icon-btn glossary-remove"
                aria-label={`حذف «${entry.term}»`}
                onClick={() => handleRemove(index)}
                disabled={disabled}
              >
                <IconTrash size={15} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="glossary-empty">
          لا توجد مصطلحات بعد. أضف الأسماء أو الكلمات المتكررة ليحافظ المترجم على ترجمتها نفسها طوال الجلسة.
        </p>
      )}

      <form className="glossary-form" onSubmit={handleAdd} noValidate>
        <div className="glossary-field">
          <label className="field-label" htmlFor={`${baseId}-term`}>
            المصطلح كما يُنطق
          </label>
          <input
            id={`${baseId}-term`}
            className="input"
            type="text"
            // Empty field defaults to RTL so the Arabic-led placeholder aligns with the
            // label; once text is typed dir="auto" follows the term's first strong character.
            dir={term ? 'auto' : 'rtl'}
            maxLength={GLOSSARY_LIMITS.maxTermLength}
            placeholder="مثال: Pastor John"
            value={term}
            disabled={locked}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => {
              setTerm(e.target.value);
              if (error) setError(null);
            }}
          />
        </div>
        <div className="glossary-field">
          <label className="field-label" htmlFor={`${baseId}-arabic`}>
            الترجمة العربية المفضّلة
          </label>
          <input
            id={`${baseId}-arabic`}
            className="input"
            type="text"
            dir="rtl"
            maxLength={GLOSSARY_LIMITS.maxArabicLength}
            placeholder="مثال: القس يوحنا"
            value={arabic}
            disabled={locked}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => {
              setArabic(e.target.value);
              if (error) setError(null);
            }}
          />
        </div>
        <button type="submit" className="btn btn-secondary glossary-add" disabled={!canAdd}>
          <IconPlus size={16} />
          إضافة
        </button>
      </form>

      {error ? (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      ) : null}

      <p className="glossary-count field-hint">
        {full ? 'بلغت الحد الأقصى للمصطلحات. ' : ''}
        {toArabicDigits(entries.length)} من {toArabicDigits(GLOSSARY_LIMITS.maxEntries)} مصطلحات مضافة
      </p>
    </div>
  );
}
