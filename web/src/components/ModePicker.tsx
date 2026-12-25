import { LISTENER_MODES, type ListenerMode } from '@assembly/shared';
import { IconCaptions, IconCheck, IconHeadphones, IconVolume } from './icons';

const MODE_ICONS: Record<ListenerMode, typeof IconHeadphones> = {
  audio_captions: IconHeadphones,
  audio_only: IconVolume,
  captions_only: IconCaptions,
};

const SHORT_LABELS: Record<ListenerMode, string> = {
  audio_captions: 'صوت + نص',
  audio_only: 'صوت فقط',
  captions_only: 'نص فقط',
};

export interface ModeControlProps {
  value: ListenerMode;
  onChange: (mode: ListenerMode) => void;
  disabled?: boolean;
}

/** Large radio-card picker used on the join screen. */
export function ModeCards({ value, onChange, disabled }: ModeControlProps) {
  return (
    <div className="mode-cards" role="radiogroup" aria-label="اختر طريقة المتابعة">
      {LISTENER_MODES.map((m) => {
        const ModeIcon = MODE_ICONS[m.id];
        const selected = value === m.id;
        return (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            className={`mode-card${selected ? ' is-selected' : ''}`}
            onClick={() => onChange(m.id)}
          >
            <span className="mode-card-icon">
              <ModeIcon size={22} />
            </span>
            <span className="mode-card-body">
              <span className="mode-card-title">{m.labelAr}</span>
              <span className="mode-card-desc">{m.descAr}</span>
            </span>
            <span className="mode-card-radio" aria-hidden="true">
              {selected ? <IconCheck size={13} /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Compact live mode switch shown inside the listener screen. */
export function ModeSegmented({ value, onChange, disabled }: ModeControlProps) {
  return (
    <div className="segmented" role="group" aria-label="وضع المتابعة">
      {LISTENER_MODES.map((m) => {
        const ModeIcon = MODE_ICONS[m.id];
        const selected = value === m.id;
        return (
          <button
            key={m.id}
            type="button"
            aria-pressed={selected}
            disabled={disabled}
            className={`segmented-btn${selected ? ' is-active' : ''}`}
            onClick={() => {
              if (!selected) onChange(m.id);
            }}
          >
            <ModeIcon size={15} />
            <span>{SHORT_LABELS[m.id]}</span>
          </button>
        );
      })}
    </div>
  );
}
