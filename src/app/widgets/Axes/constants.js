import constants from 'namespace-constants';

// Modal
export const {
  MODAL_NONE,
  MODAL_SETTINGS
} = constants('widgets/Axes', [
  'MODAL_NONE',
  'MODAL_SETTINGS'
]);

// Axes
export const DEFAULT_AXES = ['x', 'y', 'z'];

// Position text colors (same choices as the Console text color)
export const POSITION_COLOR_DEFAULT = 'default';
export const POSITION_COLORS = [POSITION_COLOR_DEFAULT, 'green', 'amber', 'cyan'];

/**
 * @brief Returns a known position color name, falling back to the default.
 * @param value - color name read from the widget config
 * @return one of POSITION_COLORS
 */
export const normalizePositionColor = (value) => {
  return POSITION_COLORS.includes(value) ? value : POSITION_COLOR_DEFAULT;
};
