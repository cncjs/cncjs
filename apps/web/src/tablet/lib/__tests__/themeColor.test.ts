import { TABLET_THEME_COLORS, ThemeColorController } from '../themeColor';

const makeMeta = (initial: string) => {
  const meta = {
    content: initial,
    getAttribute: () => meta.content,
    setAttribute: (_name: string, value: string) => {
      meta.content = value;
    },
  };
  return meta;
};

describe('ThemeColorController', () => {
  it('sets the color of the active theme and restores the original', () => {
    const meta = makeMeta('#222222');
    const c = new ThemeColorController({ querySelector: () => meta });
    c.apply('dark');
    expect(meta.content).toBe(TABLET_THEME_COLORS.dark);
    c.apply('light');
    expect(meta.content).toBe(TABLET_THEME_COLORS.light);
    c.restore();
    expect(meta.content).toBe('#222222');
  });

  it('is a no-op without a theme-color tag', () => {
    const c = new ThemeColorController({ querySelector: () => null });
    expect(() => {
      c.apply('dark');
      c.restore();
    }).not.toThrow();
  });
});
