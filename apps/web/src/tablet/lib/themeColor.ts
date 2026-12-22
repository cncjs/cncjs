/** `--t-bg` of the two tablet themes (styles/tokens.styl): the browser/PWA chrome should blend into the page. */
export const TABLET_THEME_COLORS = { dark: '#0a0f1c', light: '#eef1f8' } as const;

/** The slice of `document` the controller touches. */
export interface ThemeColorDocument {
  querySelector(selector: string): { getAttribute(name: string): string | null; setAttribute(name: string, value: string): void } | null;
}

/**
 * Sets `<meta name="theme-color">` for the active tablet theme and restores the original value when the tablet UI
 * is left. Does nothing when the page has no such tag (the desktop never relied on it being created).
 */
export class ThemeColorController {
  private original: string | null;

  constructor(private readonly doc: ThemeColorDocument) {
    this.original = this.meta()?.getAttribute('content') ?? null;
  }

  private meta() {
    return this.doc.querySelector('meta[name="theme-color"]');
  }

  apply(mode: 'light' | 'dark'): void {
    this.meta()?.setAttribute('content', TABLET_THEME_COLORS[mode]);
  }

  restore(): void {
    if (this.original !== null) {
      this.meta()?.setAttribute('content', this.original);
    }
  }
}
