// Each pair is [dark mode, light mode]
const BACKGROUND = ['#000000', '#ffffff'];
const DEFAULT_TEXT = ['#ffffff', '#333333'];
const SELECTION = ['rgba(255, 255, 255, 0.3)', 'rgba(0, 0, 0, 0.25)'];

// xterm's default yellows and bright colors are unreadable on white
const WHITE_BACKGROUND_PALETTE = {
  black: '#000000',
  red: '#cd3131',
  green: '#00bc00',
  yellow: '#7a6200',
  blue: '#0451a5',
  magenta: '#bc05bc',
  cyan: '#0598bc',
  brightBlack: '#666666',
  brightRed: '#cd3131',
  brightGreen: '#14ce14',
  brightYellow: '#8a6d00',
  brightBlue: '#0451a5',
  brightMagenta: '#bc05bc',
  brightCyan: '#0598bc'
};

export const buildTerminalTheme = (background, textColor, colorMode = 'light', defaultBackground, defaultForeground) => {
  const modeIndex = colorMode === 'dark' ? 0 : 1;
  let i = modeIndex;
  if (background) {
    const channels = [1, 3, 5].map(index => parseInt(background.slice(index, index + 2), 16) / 255);
    const luminance = channels.map(channel => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
    i = 0.2126 * luminance[0] + 0.7152 * luminance[1] + 0.0722 * luminance[2] > 0.179 ? 1 : 0;
  }
  const foreground = textColor || defaultForeground || DEFAULT_TEXT[modeIndex];
  const resolvedBackground = background || defaultBackground || BACKGROUND[modeIndex];

  return {
    ...(i === 1 ? WHITE_BACKGROUND_PALETTE : {}),
    background: resolvedBackground,
    foreground,
    cursor: foreground,
    cursorAccent: resolvedBackground,
    selection: SELECTION[i],
    // The console writes its normal text with ANSI "white" (chalk.white)
    white: foreground,
    brightWhite: foreground
  };
};

export const getTerminalTheme = (background, textColor) => {
  const root = document.documentElement;
  const colorMode = root.getAttribute('data-color-mode');
  const style = window.getComputedStyle(root);
  const defaultBackground = style.getPropertyValue('--color-well-bg').trim();
  const defaultForeground = style.getPropertyValue('--color-text').trim();
  return buildTerminalTheme(background, textColor, colorMode, defaultBackground, defaultForeground);
};
