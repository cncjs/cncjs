import { IMPERIAL_UNITS } from 'app/constants';
import i18n from 'app/lib/i18n';
import { mm2in } from 'app/lib/units';

/**
 * @brief Formats a length for display.
 * @param value - the length in mm
 * @param units - the display units
 * @param hasUnit - false to leave out the unit
 * @param isFixed - true to always show all decimals, for measured values
 * @return the text, e.g. "12.5 mm" or "−12.5 mm"
 */
export const formatLength = (value, units, { hasUnit = true, isFixed = false } = {}) => {
  const isImperial = (units === IMPERIAL_UNITS);
  const fixedText = (isImperial ? mm2in(value) : value).toFixed(isImperial ? 4 : 3);
  // A line can break after a hyphen, but not after a minus sign
  const text = (isFixed ? fixedText : String(Number(fixedText))).replace('-', '−');
  if (!hasUnit) {
    return text;
  }
  return `${text} ${isImperial ? i18n._('in') : i18n._('mm')}`;
};

/**
 * @brief Formats a feedrate for display.
 * @param value - the feedrate in mm/min
 * @param units - the display units
 * @return the text, e.g. "100 mm/min"
 */
export const formatFeedrate = (value, units) => {
  const isImperial = (units === IMPERIAL_UNITS);
  const text = String(Number((isImperial ? mm2in(value) : value).toFixed(isImperial ? 2 : 0)));
  return `${text} ${isImperial ? i18n._('in/min') : i18n._('mm/min')}`;
};
