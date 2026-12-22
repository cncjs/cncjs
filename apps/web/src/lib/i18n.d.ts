// Types for lib/i18n.js (JS, allowJs). Both functions always return strings.
declare const i18n: {
  t(key: string, options?: Record<string, unknown>): string;
  _(value: string, options?: Record<string, unknown>): string;
};

export default i18n;
