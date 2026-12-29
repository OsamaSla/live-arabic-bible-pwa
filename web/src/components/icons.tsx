import type { ReactNode } from 'react';

export interface IconProps {
  size?: number;
  className?: string;
}

function Icon({ size = 20, className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {children}
    </svg>
  );
}

export function IconAudioLines(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M3 12h1.5" />
      <path d="M7.5 8v8" />
      <path d="M12 4v16" />
      <path d="M16.5 8v8" />
      <path d="M20.5 11v2" />
    </Icon>
  );
}

export function IconMic(p: IconProps) {
  return (
    <Icon {...p}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
      <path d="M8.5 21h7" />
    </Icon>
  );
}

export function IconMicOff(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M9 9.5V6a3 3 0 0 1 5.6-1.2" />
      <path d="M15 10.5V6" />
      <path d="M15 12.5a3 3 0 0 1-5.4.7" />
      <path d="M5 11a7 7 0 0 0 11.3 5.4" />
      <path d="M19 11a7 7 0 0 1-.5 2.6" />
      <path d="M12 18v3" />
      <path d="M8.5 21h7" />
      <path d="m4 4 16 16" />
    </Icon>
  );
}

export function IconUsers(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </Icon>
  );
}

export function IconCopy(p: IconProps) {
  return (
    <Icon {...p}>
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </Icon>
  );
}

export function IconCheck(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </Icon>
  );
}

export function IconQr(p: IconProps) {
  return (
    <Icon {...p}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3h-3z" />
      <path d="M20.5 14v.01" />
      <path d="M20.5 20.5v.01" />
      <path d="M14 20.5v.01" />
      <path d="M17.2 20.5v.01" />
      <path d="M20.5 17.2v.01" />
    </Icon>
  );
}

export function IconPause(p: IconProps) {
  return (
    <Icon {...p}>
      <rect x="6" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none" />
      <rect x="14" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function IconPlay(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M7.5 4.8v14.4L19.5 12z" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function IconStop(p: IconProps) {
  return (
    <Icon {...p}>
      <rect x="6" y="6" width="12" height="12" rx="2.4" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function IconLink(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
    </Icon>
  );
}

export function IconShare(p: IconProps) {
  return (
    <Icon {...p}>
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <path d="m8.6 13.5 6.8 4" />
      <path d="m15.4 6.5-6.8 4" />
    </Icon>
  );
}

export function IconGlobe(p: IconProps) {
  return (
    <Icon {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z" />
    </Icon>
  );
}

export function IconBook(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M2 4.5h6.5A3.5 3.5 0 0 1 12 8v12.5a3.5 3.5 0 0 0-3.5-3.5H2z" />
      <path d="M22 4.5h-6.5A3.5 3.5 0 0 0 12 8v12.5a3.5 3.5 0 0 1 3.5-3.5H22z" />
    </Icon>
  );
}

export function IconHeadphones(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
      <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3z" />
      <path d="M3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
    </Icon>
  );
}

export function IconCaptions(p: IconProps) {
  return (
    <Icon {...p}>
      <rect x="3" y="4.5" width="18" height="15" rx="3.2" />
      <path d="M7 10.2h4.2" />
      <path d="M13.6 10.2H17" />
      <path d="M7 14.2h6.2" />
      <path d="M15.8 14.2h1.2" />
    </Icon>
  );
}

export function IconVolume(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M11 5 6 9H2v6h4l5 4z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.8 5.8a9 9 0 0 1 0 12.4" />
    </Icon>
  );
}

export function IconWifiOff(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="m2 2 20 20" />
      <path d="M8.5 16.5a5 5 0 0 1 7 0" />
      <path d="M5 12.9a10 10 0 0 1 5.2-2.7" />
      <path d="M14.8 10.2A10 10 0 0 1 19 12.9" />
      <path d="M2 8.8a15 15 0 0 1 4.3-2.6" />
      <path d="M10.7 5.1A15 15 0 0 1 22 8.8" />
      <path d="M12 20h.01" />
    </Icon>
  );
}

export function IconShield(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </Icon>
  );
}

/** Forward arrow for RTL layouts (points left). */
export function IconArrowForward(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M19 12H5" />
      <path d="m11 18-6-6 6-6" />
    </Icon>
  );
}

export function IconAlert(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </Icon>
  );
}

export function IconX(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </Icon>
  );
}

export function IconPlus(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </Icon>
  );
}

export function IconTrash(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M4 7h16" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
      <path d="M6.5 7l.8 11.2a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8L17.5 7" />
      <path d="M10 11v5" />
      <path d="M14 11v5" />
    </Icon>
  );
}

export function IconSpark(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
      <path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
    </Icon>
  );
}

export function IconRefresh(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M21 12a9 9 0 1 1-2.6-6.4" />
      <path d="M21 3v6h-6" />
    </Icon>
  );
}

export function IconClock(p: IconProps) {
  return (
    <Icon {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </Icon>
  );
}

export function IconLeave(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M13 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" />
      <path d="m10 17 5-5-5-5" />
      <path d="M15 12H3" />
    </Icon>
  );
}

export function IconSend(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M21 3 10.5 13.5" />
      <path d="m21 3-6.5 18-4-7.5L3 9.5 21 3z" />
    </Icon>
  );
}

export function IconDownload(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M4 21h16" />
    </Icon>
  );
}

export function IconFullscreen(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M4 9V4h5" />
      <path d="M20 9V4h-5" />
      <path d="M4 15v5h5" />
      <path d="M20 15v5h-5" />
    </Icon>
  );
}

export function IconFullscreenExit(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M9 4v5H4" />
      <path d="M15 4v5h5" />
      <path d="M9 20v-5H4" />
      <path d="M15 20v-5h5" />
    </Icon>
  );
}

export function IconSliders(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M4 6h9" />
      <path d="M17 6h3" />
      <circle cx="15" cy="6" r="2" />
      <path d="M4 12h3" />
      <path d="M11 12h9" />
      <circle cx="9" cy="12" r="2" />
      <path d="M4 18h10" />
      <path d="M18 18h2" />
      <circle cx="16" cy="18" r="2" />
    </Icon>
  );
}

export function IconTextSize(p: IconProps) {
  return (
    <Icon {...p}>
      <path d="M3 19 8 5l5 14" />
      <path d="M4.8 14.5h6.4" />
      <path d="M14 19l3-8 3 8" />
      <path d="M15.1 16.4h3.8" />
    </Icon>
  );
}

const LOGO_BARS: ReadonlyArray<{ x: number; y: number; h: number; fill: string }> = [
  { x: 18.48, y: 27.52, h: 12.8, fill: '#5eead4' },
  { x: 24.24, y: 22.4, h: 23.04, fill: '#2dd4bf' },
  { x: 30, y: 16.64, h: 34.56, fill: '#fbbf24' },
  { x: 35.76, y: 22.4, h: 23.04, fill: '#2dd4bf' },
  { x: 41.52, y: 26.88, h: 14.08, fill: '#5eead4' },
];

/** Brand mark: five rounded audio bars inside a soft ring on deep navy. */
export function LogoMark({ size = 40, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="شعار ترجمة مباشرة"
    >
      <defs>
        <linearGradient id="logo-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#123a52" />
          <stop offset="1" stopColor="#080f1c" />
        </linearGradient>
        <radialGradient id="logo-glow" cx="0.2" cy="0.1" r="0.85">
          <stop offset="0" stopColor="#2dd4bf" stopOpacity="0.42" />
          <stop offset="1" stopColor="#2dd4bf" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#logo-bg)" />
      <rect width="64" height="64" rx="16" fill="url(#logo-glow)" />
      <circle cx="32" cy="33.92" r="23" fill="none" stroke="#94e9dc" strokeOpacity="0.22" strokeWidth="1.4" />
      {LOGO_BARS.map((bar) => (
        <rect key={bar.x} x={bar.x} y={bar.y} width="4" height={bar.h} rx="2" fill={bar.fill} />
      ))}
    </svg>
  );
}
