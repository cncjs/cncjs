// CSS Modules compiled by stylus-loader + css-loader (see apps/web/webpack.config.*.js).
declare module '*.styl' {
  const classes: { readonly [className: string]: string };
  export default classes;
}

// react-dom ships no types in this repo (no @types/react-dom); only the portal API is used by the tablet UI.
declare module 'react-dom' {
  import type { ReactNode, ReactPortal } from 'react';

  export function createPortal(children: ReactNode, container: Element): ReactPortal;
}

// Bundled fonts (@fontsource-variable): CSS imported for its @font-face rules only.
declare module '*.css';
