import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { normalizeRoomCode } from '@assembly/shared';

export interface RoomCodeFormProps {
  autoFocus?: boolean;
  compact?: boolean;
}

/** Manual room-code entry: validates locally, then routes to /join?room=CODE. */
export function RoomCodeForm({ autoFocus, compact }: RoomCodeFormProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clean = normalizeRoomCode(code);
    if (!clean) {
      setError('رمز الجلسة ستة أحرف أو أرقام (بدون 0 أو 1 أو O أو I أو L).');
      return;
    }
    navigate(`/join?room=${clean}`);
  };

  return (
    <form className={`code-form${compact ? ' is-compact' : ''}`} onSubmit={submit} noValidate>
      <label className="field-label" htmlFor={compact ? 'room-code-compact' : 'room-code'}>
        أو أدخل رمز الجلسة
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
          انضم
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
