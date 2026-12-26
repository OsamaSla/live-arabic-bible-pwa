import { LISTENER_MODES, type ListenerMode } from '@assembly/shared';
import { MODE_TEXTS, type ModeText, type UiLang } from '../lib/i18n';
import { IconCaptions, IconCheck, IconHeadphones, IconVolume } from './icons';

const MODE_ICONS: Record<ListenerMode, typeof IconHeadphones> = {
  audio_captions: IconHeadphones,
  audio_only: IconVolume,
  captions_only: IconCaptions,
};

export interface ModeControlProps {
  value: ListenerMode;
  onChange: (mode: ListenerMode) => void;
  disabled?: boolean;
  /** UI language for labels (defaults to Arabic). */
  uiLang?: UiLang;
  /** Accessible group labels (localized). */
  cardsAriaLabel?: string;
  segmentedAriaLabel?: string;
  modeTexts?: Record<ListenerMode, ModeText>;
}

/** Large radio-card picker used on the join screen. */
export function ModeCards({
  value,
  onChange,
  disabled,
  uiLang = 'ar',
  cardsAriaLabel,
  modeTexts,
}: ModeControlProps) {
  const texts = modeTexts ?? MODE_TEXTS[uiLang];
  return (
    <div
      className="mode-cards"
      role="radiogroup"
      aria-label={cardsAriaLabel ?? MODE_TEXTS.ar.audio_captions.title}
    >
      {LISTENER_MODES.map((m) => {
        const ModeIcon = MODE_ICONS[m.id];
        const selected = value === m.id;
        const text = texts[m.id];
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
              <span className="mode-card-title">{text.title}</span>
              <span className="mode-card-desc">{text.desc}</span>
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
export function ModeSegmented({
  value,
  onChange,
  disabled,
  uiLang = 'ar',
  segmentedAriaLabel,
  modeTexts,
}: ModeControlProps) {
  const texts = modeTexts ?? MODE_TEXTS[uiLang];
  return (
    <div className="segmented" role="group" aria-label={segmentedAriaLabel ?? 'وضع المتابعة'}>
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
            <span>{texts[m.id].short}</span>
          </button>
        );
      })}
    </div>
  );
}
