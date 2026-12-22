/* eslint-env jest */
import fs from 'fs';
import path from 'path';
import { STATE_TONES } from '../stateTone';

const source = fs.readFileSync(path.join(__dirname, '../../styles/tokens.styl'), 'utf8');
const DARK_MARKER = '[data-color-mode="dark"] [data-tablet-root] {';
// The marker is also mentioned in the header comment: the real block is the last occurrence.
const darkStart = source.lastIndexOf(DARK_MARKER);
const modes: Record<'light' | 'dark', Record<string, string>> = { light: {}, dark: {} };

const parse = (block: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const match of block.matchAll(/--(t-[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) {
    out[match[1]] = match[2];
  }
  return out;
};

modes.light = parse(source.slice(0, darkStart));
modes.dark = parse(source.slice(darkStart));

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const MIN_TEXT_CONTRAST = 4.5;

describe.each(['light', 'dark'] as const)('tablet tokens (%s)', (mode) => {
  const tokens = modes[mode];

  it('defines every state tone with a plate and a text color', () => {
    STATE_TONES.forEach((tone) => {
      expect(tokens[`t-state-${tone}-bg`]).toBeDefined();
      expect(tokens[`t-state-${tone}-fg`]).toBeDefined();
    });
  });

  it.each(STATE_TONES)('state %s text reaches 4.5:1 on its plate', (tone) => {
    expect(contrast(tokens[`t-state-${tone}-fg`], tokens[`t-state-${tone}-bg`])).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });

  it.each(['primary', 'danger', 'warn'])('%s button text reaches 4.5:1', (variant) => {
    expect(contrast(tokens[`t-${variant}-fg`], tokens[`t-${variant}-bg`])).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });

  it.each(['t-text', 't-text-muted', 't-ok-text', 't-warn-text', 't-danger-text', 't-info-text'])('%s is readable on every surface', (fg) => {
    ['t-bg', 't-surface', 't-surface-2', 't-surface-sunk'].forEach((bg) => {
      expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    });
  });

  it.each(['x', 'y', 'z', 'a'])('axis %s color is readable on the surfaces', (axis) => {
    ['t-bg', 't-surface', 't-surface-2', 't-surface-sunk'].forEach((bg) => {
      expect(contrast(tokens[`t-axis-${axis}`], tokens[bg])).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    });
  });

  it.each(STATE_TONES)('state %s color is readable on the page and on cards', (tone) => {
    ['t-bg', 't-surface', 't-surface-2'].forEach((bg) => {
      expect(contrast(tokens[`t-state-${tone}-fg`], tokens[bg])).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    });
  });

  it('keeps the focus ring visible (3:1) on the surfaces', () => {
    ['t-bg', 't-surface', 't-surface-2'].forEach((bg) => {
      expect(contrast(tokens['t-focus'], tokens[bg])).toBeGreaterThanOrEqual(3);
    });
  });
});
