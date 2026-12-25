import type { ReactNode } from 'react';
import { IconAlert, IconCheck, IconRefresh, IconWifiOff } from './icons';

export type BannerTone = 'warn' | 'error' | 'info' | 'ok';

export interface BannerProps {
  tone: BannerTone;
  title: string;
  detail?: string;
  /** Shows a rotating icon (e.g. while reconnecting). */
  spinner?: boolean;
  children?: ReactNode;
}

/** Inline status / alert banner. */
export function Banner({ tone, title, detail, spinner, children }: BannerProps) {
  const IconCmp =
    tone === 'warn' ? IconWifiOff : tone === 'error' ? IconAlert : tone === 'ok' ? IconCheck : IconRefresh;
  return (
    <div className={`banner banner-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span className={`banner-icon${spinner ? ' is-spinning' : ''}`}>
        <IconCmp size={18} />
      </span>
      <div className="banner-body">
        <p className="banner-title">{title}</p>
        {detail ? <p className="banner-detail">{detail}</p> : null}
        {children}
      </div>
    </div>
  );
}
