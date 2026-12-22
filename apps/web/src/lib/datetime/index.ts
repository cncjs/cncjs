import i18next from 'i18next';

/**
 * Small date/time helpers replacing moment. Locale comes from i18next (same codes as the UI language).
 */

// Newer ICU versions put a narrow no-break space before AM/PM; keep plain spaces like moment did.
const normalizeSpaces = (text: string): string => text.replace(/[\u202f\u00a0]/g, ' ');

const toDate = (value: number | string | Date): Date => (value instanceof Date ? value : new Date(value));

const pad2 = (n: number): string => String(n).padStart(2, '0');

const resolveLocale = (locale?: string): string | undefined => locale || i18next.language || undefined;

/**
 * Localized date and time. `short` replaces moment's `lll` ("Dec 1, 2026 7:24 AM", "1. Dez. 2026 07:24"),
 * `long` replaces `LLL` ("December 1, 2026 7:24 AM").
 */
export const formatDateTime = (
  value: number | string | Date,
  style: 'short' | 'long' = 'short',
  locale?: string,
): string => {
  const date = toDate(value);
  if (Number.isNaN(date.getTime())) {
    return 'Invalid date';
  }
  const lng = resolveLocale(locale);
  let datePart: string;
  let timePart: string;
  try {
    datePart = new Intl.DateTimeFormat(lng, {
      year: 'numeric',
      month: style === 'long' ? 'long' : 'short',
      day: 'numeric',
    }).format(date);
    // moment pads the hour in 24-hour locales ("07:24") but not in 12-hour ones ("7:24 AM")
    const twelveHour = new Intl.DateTimeFormat(lng, { hour: 'numeric' }).resolvedOptions().hour12;
    timePart = new Intl.DateTimeFormat(lng, { hour: twelveHour ? 'numeric' : '2-digit', minute: '2-digit' }).format(date);
  } catch {
    // Unknown locale tag: fall back to the browser default
    return formatDateTime(date, style, 'en');
  }
  return normalizeSpaces(`${datePart} ${timePart}`);
};

/** `YYYY-MM-DD HH:mm:ss` in local time, or an en dash for empty values. */
export const formatISODateTime = (ms: number): string => {
  if (!(ms > 0)) {
    return '–';
  }
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
};

/** Duration in milliseconds as `HH:mm:ss` (hours are not wrapped at 24). */
export const formatDuration = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
};
