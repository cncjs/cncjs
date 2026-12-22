/**
 * Language preference of the tablet UI (Auto / Deutsch / English).
 *
 * The app loads one i18next language at startup (detector order: `?lang=`, cookie, localStorage) and translated
 * strings are evaluated at render time all over the tree, so a switch is applied by reloading with `?lang=<code>`:
 * the same mechanism the desktop settings use. The detector then caches the choice.
 */
import i18next from 'i18next';
import type { LanguagePref } from './prefs';

export const FALLBACK_LANGUAGE = 'en';

/**
 * The language `auto` stands for: the first browser language whose primary subtag is supported, else English.
 * `supported` is i18next's list (may be empty or `false` when unrestricted: then every primary subtag counts).
 */
export const resolveAutoLanguage = (browserLanguages: readonly string[], supported: readonly string[] | false | undefined): string => {
  const list = Array.isArray(supported) ? supported.map((code) => code.toLowerCase()) : [];
  for (let i = 0; i < browserLanguages.length; i += 1) {
    const code = String(browserLanguages[i]).toLowerCase();
    const primary = code.split('-')[0];
    if (list.length === 0) {
      return primary;
    }
    if (list.includes(code)) {
      return code;
    }
    if (list.includes(primary)) {
      return primary;
    }
  }
  return FALLBACK_LANGUAGE;
};

export const targetLanguage = (
  pref: LanguagePref, browserLanguages: readonly string[], supported: readonly string[] | false | undefined,
): string => (pref === 'auto' ? resolveAutoLanguage(browserLanguages, supported) : pref);

/** True when `current` (e.g. `de`, `de-at`) already is the wanted language. */
export const isSameLanguage = (current: string | undefined, wanted: string): boolean => (
  !!current && (current.toLowerCase() === wanted || current.toLowerCase().split('-')[0] === wanted)
);

/** `?a=1&lang=en` -> `?a=1&lang=de`; adds the parameter when missing. */
export const withLanguageParam = (search: string, lang: string): string => {
  const params = new URLSearchParams(search);
  params.set('lang', lang);
  return `?${params.toString()}`;
};

export const hasLanguageParam = (search: string): boolean => new URLSearchParams(search).has('lang');

const wanted = (pref: LanguagePref): string => targetLanguage(
  pref,
  typeof navigator !== 'undefined' ? (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]) : [],
  i18next.options && (i18next.options.supportedLngs as readonly string[] | false | undefined),
);

/** Reloads into the language of `pref` when it differs from the running one. Returns true when a reload was started. */
export const applyLanguagePref = (pref: LanguagePref): boolean => {
  const target = wanted(pref);
  if (isSameLanguage(i18next.language, target)) {
    return false;
  }
  window.location.search = withLanguageParam(window.location.search, target);
  return true;
};

/**
 * At startup: a stored explicit choice wins over a detector result that disagrees with it (cleared cache),
 * unless the URL says `?lang=` on purpose. `auto` never forces anything.
 */
export const enforceLanguagePref = (pref: LanguagePref): boolean => {
  if (pref === 'auto' || hasLanguageParam(window.location.search)) {
    return false;
  }
  return applyLanguagePref(pref);
};
