import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { normalizeRoomCode } from '@assembly/shared';

export interface RoomCodeFormLabels {
  label: string;
  button: string;
  error: string;
}

const DEFAULT_LABELS: RoomCodeFormLabels = {
  label: 'أو أدخل رمز الجلسة',
  button: 'انضم',
  error: 'رمز الجلسة ستة أحرف أو أرقام (بدون 0 أو 1 أو O أو I أو L).',
};

export interface RoomCodeFormProps {
  autoFocus?: boolean;
  compact?: boolean;
  /** Optional localized labels (defaults are Arabic). */
  labels?: RoomCodeFormLabels;
}

/** Manual room-code entry: validates locally, then routes to /join?room=CODE. */
export function RoomCodeForm({ autoFocus, compact, labels = DEFAULT_LABELS }: RoomCodeFormProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = normalizeRoomCode(code);
    if (!clean) {
      setError(labels.error);
      return;
    }
    navigate(`/join?room=${clean}`);
  };

  return (
    <form className={`code-form${compact ? ' is-compact' : ''}`} onSubmit={submit} noValidate>
      <label className="field-label" htmlFor={compact ? 'room-code-compact' : 'room-code'}>
        {labels.label}
      </label>
      <div className="code-row">
        <input
          id={compact ? 'room-code-compact' : 'room-code'}
          className="code-input"
          dir="ltr"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={10}
          placeholder="ABC234"
          value={code}
          autoFocus={autoFocus}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'room-code-error' : undefined}
          onChange={(e) => {
            setCode(e.target.value.toUpperCase());
            setError(null);
          }}
        />
        <button type="submit" className="btn btn-primary">
          {labels.button}
        </button>
      </div>
      {error ? (
        <p className="field-error" id="room-code-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
