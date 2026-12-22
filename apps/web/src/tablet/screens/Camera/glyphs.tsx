import React from 'react';

/** Toolbar glyphs of the camera screen (24 px grid, same stroke style as `ui/Icon`). Kept local so the shared icon set stays small. */
const PATHS = {
  rotate: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5',
  flipH: 'M12 3v18M8 7L3 18h5zM16 7l5 11h-5z',
  flipV: 'M3 12h18M7 8L18 3v5zM7 16l11 5v-5z',
  crosshair: 'M12 3v5M12 16v5M3 12h5M16 12h5M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  zoomIn: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20M8 10.5h5M10.5 8v5',
  zoomOut: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L20 20M8 10.5h5',
  expand: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  collapse: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
} as const;

export type GlyphName = keyof typeof PATHS;

const Glyph = ({ name, size = 26 }: { name: GlyphName; size?: number }) => (
  <svg
    width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"
  >
    <path d={PATHS[name]} />
  </svg>
);

export default Glyph;
