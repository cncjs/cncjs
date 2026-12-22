/* eslint-env jest */
import { blend, parseCssColor, resolvePalette } from '../palette';

describe('parseCssColor', () => {
  it('parses hex, short hex and rgb(a)', () => {
    expect(parseCssColor('#ff0000')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(parseCssColor('#0f0')).toEqual({ r: 0, g: 1, b: 0, a: 1 });
    expect(parseCssColor('rgba(0, 0, 255, .5)')).toEqual({ r: 0, g: 0, b: 1, a: 0.5 });
    expect(parseCssColor(' rgb(255 255 255) ')).toEqual({ r: 1, g: 1, b: 1, a: 1 });
  });

  it('rejects garbage', () => {
    expect(parseCssColor('')).toBeNull();
    expect(parseCssColor('blue')).toBeNull();
    expect(parseCssColor('#12')).toBeNull();
    expect(parseCssColor('rgb(1,2)')).toBeNull();
  });
});

describe('resolvePalette', () => {
  const tokens: Record<string, string> = {
    '--t-info-text': '#8fb3ff',
    '--t-ok-text': '#2fe0a4',
    '--t-axis-x': '#ff7b7b',
    '--t-axis-y': '#2fe0a4',
    '--t-axis-z': '#7aa2ff',
    '--t-surface-sunk': '#0c1226',
    '--t-border': 'rgba(160, 180, 255, .12)',
  };
  const read = (name: string) => tokens[name] || '';

  it('maps the tokens to scene colors (cut = info, done = ok, axes = axis colors)', () => {
    const palette = resolvePalette(read, 'dark');
    expect(palette.cut.b).toBeCloseTo(1, 5);
    expect(palette.cut.r).toBeCloseTo(0x8f / 255, 5);
    expect(palette.done.g).toBeCloseTo(0xe0 / 255, 5);
    expect(palette.axisX.r).toBeGreaterThan(palette.axisX.g);
    expect(palette.axisY.g).toBeGreaterThan(palette.axisY.r);
    expect(palette.axisZ.b).toBeGreaterThan(palette.axisZ.r);
  });

  it('blends translucent borders over the card background', () => {
    const palette = resolvePalette(read, 'dark');
    const bg = parseCssColor('#0c1226')!;
    expect(palette.grid.r).toBeGreaterThan(bg.r);
    expect(palette.grid.r).toBeLessThan(0.5);
  });

  it('falls back to the mode defaults when tokens are missing, and light differs from dark', () => {
    const dark = resolvePalette(() => '', 'dark');
    const light = resolvePalette(() => '', 'light');
    expect(dark.mode).toBe('dark');
    expect(dark.cut).not.toEqual(light.cut);
    expect(dark.background.r + dark.background.g + dark.background.b)
      .toBeLessThan(light.background.r + light.background.g + light.background.b);
  });

  it('blend keeps opaque colors', () => {
    expect(blend({ r: 1, g: 0, b: 0, a: 1 }, { r: 0, g: 0, b: 1 })).toEqual({ r: 1, g: 0, b: 0 });
  });
});
