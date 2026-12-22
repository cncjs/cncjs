import React from 'react';

/** Inline line icons (24 px grid, stroke follows `currentColor`). No icon font, no extra dependency. */
const PATHS = {
  jog: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
  run: 'M7 4.5l12 7.5-12 7.5z',
  console: 'M3.5 5h17v14h-17zM7.5 10l3 2-3 2M12.5 15h4',
  macros: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  pause: 'M8 5v14M16 5v14',
  stepBack: 'M6 5v14M19 5.5l-9 6.5 9 6.5z',
  stepForward: 'M18 5v14M5 5.5l9 6.5-9 6.5z',
  stop: 'M6 6h12v12H6z',
  reset: 'M4.5 12a7.5 7.5 0 1 0 2.4-5.5M4 4v4.5h4.5',
  unlock: 'M5.5 11h13v9h-13zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
  home: 'M3 11.5l9-8 9 8M5.5 10v10h4.5v-6h4v6h4.5V10',
  sleep: 'M3 5v14M3 15h18v4M21 19v-6a3 3 0 0 0-3-3h-8v5M6.5 11.5a1.5 1.5 0 1 0 .01 0',
  probe: 'M12 3v10M8.5 9.5L12 13l3.5-3.5M4 17h16v3.5H4z',
  plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  close: 'M5 5l14 14M19 5L5 19',
  check: 'M4.5 12.5l5 5 10-11',
  alert: 'M12 3.5l10 17.5H2zM12 10v5M12 18v.5',
  desktop: 'M3 4.5h18v12H3zM8 20h8M12 16.5V20',
  refresh: 'M20 11a8 8 0 0 0-14.3-3.5M4 4v4h4M4 13a8 8 0 0 0 14.3 3.5M20 20v-4h-4',
  signout: 'M10 4H4.5v16H10M15 8l4.5 4-4.5 4M19.5 12H9',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  tablet: 'M5 3h14v18H5zM11 17.5h2',
  keypad: 'M6 3h12v18H6zM9.5 7h.01M14.5 7h.01M9.5 11.5h.01M14.5 11.5h.01M9.5 16h.01M14.5 16h.01',
  edit: 'M4 20h4L19.5 8.5l-4-4L4 16zM13.5 6.5l4 4',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  shrink: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  camera: 'M3 7.5h4l1.5-2.5h7L17 7.5h4v12H3zM12 10.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
} as const;

export type IconName = keyof typeof PATHS;

/** Solid shapes read better filled (play/stop). */
const FILLED: ReadonlyArray<IconName> = ['run', 'stop'];

export interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

const Icon = ({ name, size = 24, className }: IconProps) => (
  <svg
    className={className}
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={FILLED.includes(name) ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth={2.25}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d={PATHS[name]} />
  </svg>
);

export default Icon;
