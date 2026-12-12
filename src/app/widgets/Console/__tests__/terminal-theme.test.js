/* eslint-env jest */
import { buildTerminalTheme, getTerminalTheme } from '../terminal-theme';

describe('terminal text colors', () => {
  test.each(['#000000', '#FFFFFF'])('uses custom colors on %s', (background) => {
    const theme = buildTerminalTheme(background, '#4B78C2');
    expect(theme).toMatchObject({
      foreground: '#4B78C2',
      cursor: '#4B78C2',
      white: '#4B78C2',
      brightWhite: '#4B78C2'
    });
  });

  test('retains background-dependent palette, selection and cursor accent', () => {
    expect(buildTerminalTheme('#000000', '#4B78C2')).toMatchObject({
      background: '#000000',
      cursorAccent: '#000000',
      selection: 'rgba(255, 255, 255, 0.3)'
    });
    expect(buildTerminalTheme('#FFFFFF', '#4B78C2')).toMatchObject({
      background: '#FFFFFF',
      cursorAccent: '#FFFFFF',
      selection: 'rgba(0, 0, 0, 0.25)',
      brightYellow: '#8a6d00'
    });
  });

  test.each([
    ['light', '#f5f5f5', '#222222'],
    ['dark', '#1f1f20', '#e4e4e4']
  ])('uses the %s theme text when the text color is null', (mode, background, foreground) => {
    expect(buildTerminalTheme(null, null, mode, background, foreground).foreground).toBe(foreground);
    expect(buildTerminalTheme('#ABCDEF', null, mode, background, foreground).foreground).toBe(foreground);
    expect(buildTerminalTheme('#123456', null, mode, background, foreground).foreground).toBe(foreground);
    expect(buildTerminalTheme('#ABCDEF', '#4B78C2', mode, background, foreground).foreground).toBe('#4B78C2');
  });

  test('follows the application color mode for null background and text', () => {
    expect(buildTerminalTheme(null, null, 'light', '#f5f5f5')).toMatchObject({
      background: '#f5f5f5',
      foreground: '#333333',
      cursorAccent: '#f5f5f5'
    });
    expect(buildTerminalTheme(null, null, 'dark', '#1f1f20')).toMatchObject({
      background: '#1f1f20',
      foreground: '#ffffff',
      cursorAccent: '#1f1f20'
    });
    expect(buildTerminalTheme('#123456', null, 'light').background).toBe('#123456');
    expect(buildTerminalTheme('#123456', null, 'dark').background).toBe('#123456');
  });

  test.each([
    ['light', '#f5f5f5', '#222222'],
    ['dark', '#1f1f20', '#e4e4e4']
  ])('reads the %s theme background token', (mode, background, foreground) => {
    global.document = { documentElement: { getAttribute: () => mode } };
    global.window = { getComputedStyle: () => ({ getPropertyValue: (name) => (name === '--color-text' ? foreground : background) }) };
    try {
      expect(getTerminalTheme(null, null)).toMatchObject({ background, foreground });
      expect(getTerminalTheme('#ABCDEF', null)).toMatchObject({ background: '#ABCDEF', foreground });
    } finally {
      delete global.document;
      delete global.window;
    }
  });
});
