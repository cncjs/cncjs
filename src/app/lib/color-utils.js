export const normalizeHexColor = (value) => {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) {
    return value;
  }
  return null;
};

export const normalizeModeColors = (colors) => ({
  dark: normalizeHexColor(colors && colors.dark),
  light: normalizeHexColor(colors && colors.light)
});

export const getRelativeLuminance = (hex) => {
  const color = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
  const [r, g, b] = [1, 3, 5].map(index => {
    const channel = parseInt(color.slice(index, index + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const getContrastRatio = (foreground, background) => {
  const a = getRelativeLuminance(foreground);
  const b = getRelativeLuminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};
