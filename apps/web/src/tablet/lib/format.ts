import i18n from 'app/lib/i18n';

const MM_PER_INCH = 25.4;

export type DisplayUnits = 'mm' | 'in';

/** Fixed decimals; non-finite input renders as a dash-free placeholder of zeros is wrong, so null. */
export const formatFixed = (value: number | null | undefined, decimals: number): string | null => {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return null;
  }
  // `-0.0004` at 3 decimals must read 0.000, not -0.000
  const text = value.toFixed(decimals);
  return Number(text) === 0 ? (0).toFixed(decimals) : text;
};

/** Feed rate arrives in mm/min (machine-state store); shows in/min when the parser mode is G20. */
export const feedForUnits = (mmPerMin: number, units: DisplayUnits): number => (
  units === 'in' ? mmPerMin / MM_PER_INCH : mmPerMin
);

/** "100%" in English, "100 %" in German: the locale's own form, taken from the existing "100%" translation. */
export const formatPercent = (value: number): string => String(i18n._('100%')).replace('100', String(value));

/** Number and sign of {@link formatPercent} split, so the sign can be set smaller: `{ number: '100', sign: '\u00a0%' }` in German. */
export const splitPercent = (value: number): { number: string; sign: string } => {
  const text = formatPercent(value);
  const number = String(value);
  return { number, sign: text.startsWith(number) ? text.slice(number.length).replace(' ', '\u00a0') : text };
};
