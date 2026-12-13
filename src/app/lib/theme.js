export const COLOR_MODES = ['system', 'light', 'dark'];
export const DEFAULT_COLOR_MODE = 'system';

export const normalizeColorMode = (colorMode) => (COLOR_MODES.includes(colorMode) ? colorMode : DEFAULT_COLOR_MODE);

export const getActiveColorMode = () => (document.documentElement.getAttribute('data-color-mode') === 'dark' ? 'dark' : 'light');

let systemColorScheme;

const applySystemColorMode = (event) => {
  document.documentElement.setAttribute('data-color-mode', event.matches ? 'dark' : 'light');
};

export const applyColorMode = (colorMode) => {
  if (systemColorScheme) {
    systemColorScheme.removeEventListener('change', applySystemColorMode);
    systemColorScheme = undefined;
  }

  const mode = normalizeColorMode(colorMode);
  if (mode === 'system') {
    systemColorScheme = window.matchMedia('(prefers-color-scheme: dark)');
    systemColorScheme.addEventListener('change', applySystemColorMode);
    applySystemColorMode(systemColorScheme);
  } else {
    document.documentElement.setAttribute('data-color-mode', mode);
  }
};

// Shared by startup (token sign-in) and Login (interactive sign-in): res is the api.getState() response
export const applyColorModeFromState = (res) => {
  applyColorMode(res && res.body ? res.body.colorMode : undefined);
};
