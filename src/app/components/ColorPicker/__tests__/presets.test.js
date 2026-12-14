/* eslint-env jest */
import fs from 'fs';
import { getContrastRatio } from 'app/lib/color-utils';
import { BACKGROUND_COLOR_PRESETS, POSITION_COLOR_PRESETS, TEXT_COLOR_PRESETS } from '../presets';

const theme = fs.readFileSync(require.resolve('../../../styles/theme.styl'), 'utf8');

describe.each(['light', 'dark'])('%s color presets', (mode) => {
  const block = theme.split(`[data-color-mode="${mode}"] {`)[1].split('}')[0];
  const token = name => block.split(`--color-${name}:`)[1].split(';')[0].trim();

  test.each([
    ['Axes', POSITION_COLOR_PRESETS[mode]],
    ['Console text', TEXT_COLOR_PRESETS[mode]],
    ['Console background', BACKGROUND_COLOR_PRESETS[mode]]
  ])('%s offers ten distinct colors', (_, colors) => {
    expect(colors).toHaveLength(10);
    expect(new Set(colors.map(color => color.toUpperCase())).size).toBe(10);
  });

  test.each(POSITION_COLOR_PRESETS[mode])('Axes %s is readable at 24px', (color) => {
    expect(getContrastRatio(color, token('surface'))).toBeGreaterThanOrEqual(3);
  });

  const backgrounds = [token('well-bg'), ...BACKGROUND_COLOR_PRESETS[mode]];
  const foregrounds = [token('text'), ...TEXT_COLOR_PRESETS[mode]];
  for (const background of backgrounds) {
    test.each(foregrounds)(`Console %s is readable on ${background} at small sizes`, (color) => {
      expect(getContrastRatio(color, background)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
