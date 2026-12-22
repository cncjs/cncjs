/**
 * Scene colors from the Cockpit tokens. Computed styles return the authored text (`#2449c4`, `rgba(32, 52, 110, .14)`),
 * so the colors are parsed here; translucent ones (borders) are blended over the card background, because lines in the
 * scene are drawn opaque.
 */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Rgba extends Rgb {
  a: number;
}

export const parseCssColor = (text: string): Rgba | null => {
  const value = text.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(value);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) {
      h = h.split('').map((c) => c + c).join('');
    }
    if (h.length !== 6 && h.length !== 8) {
      return null;
    }
    return {
      r: parseInt(h.slice(0, 2), 16) / 255,
      g: parseInt(h.slice(2, 4), 16) / 255,
      b: parseInt(h.slice(4, 6), 16) / 255,
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(value);
  if (fn) {
    const parts = fn[1].split(/[\s,/]+/).filter(Boolean).map((part) => (
      part.endsWith('%') ? Number(part.slice(0, -1)) / 100 : Number(part)
    ));
    if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) {
      return null;
    }
    const percent = fn[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3).some((p) => p.endsWith('%'));
    const channel = (n: number) => (percent ? n : n / 255);
    return { r: channel(parts[0]), g: channel(parts[1]), b: channel(parts[2]), a: parts.length > 3 ? parts[3] : 1 };
  }
  return null;
};

export const blend = (top: Rgba, bottom: Rgb): Rgb => ({
  r: top.r * top.a + bottom.r * (1 - top.a),
  g: top.g * top.a + bottom.g * (1 - top.a),
  b: top.b * top.a + bottom.b * (1 - top.a),
});

export interface ScenePalette {
  mode: 'dark' | 'light';
  rapid: Rgb;
  cut: Rgb;
  done: Rgb;
  tool: Rgb;
  /** The simulated tool marker. */
  sim: Rgb;
  text: Rgb;
  bbox: Rgb;
  grid: Rgb;
  gridMajor: Rgb;
  axisX: Rgb;
  axisY: Rgb;
  axisZ: Rgb;
  /** The card background the scene is drawn on (for blending and the tool halo). */
  background: Rgb;
}

interface TokenSpec {
  token: string;
  dark: string;
  light: string;
}

const TOKENS = {
  rapid: { token: '--t-text-muted', dark: '#8b95b6', light: '#55607f' },
  cut: { token: '--t-info-text', dark: '#8fb3ff', light: '#2449c4' },
  done: { token: '--t-ok-text', dark: '#2fe0a4', light: '#0a7650' },
  tool: { token: '--t-warn-text', dark: '#ffb547', light: '#8a5200' },
  sim: { token: '--t-axis-a', dark: '#c4a2ff', light: '#6535c0' },
  text: { token: '--t-text', dark: '#e7ebf7', light: '#0e1530' },
  bbox: { token: '--t-border-strong', dark: 'rgba(160, 180, 255, .26)', light: 'rgba(32, 52, 110, .30)' },
  grid: { token: '--t-border', dark: 'rgba(160, 180, 255, .12)', light: 'rgba(32, 52, 110, .14)' },
  axisX: { token: '--t-axis-x', dark: '#ff7b7b', light: '#b51f30' },
  axisY: { token: '--t-axis-y', dark: '#2fe0a4', light: '#07694a' },
  axisZ: { token: '--t-axis-z', dark: '#7aa2ff', light: '#2449c4' },
  background: { token: '--t-surface-sunk', dark: '#0c1226', light: '#e4e9f4' },
} satisfies Record<string, TokenSpec>;

const FALLBACK_BLACK: Rgb = { r: 0, g: 0, b: 0 };

/** `read(name)` returns the raw token value ('' when unset). Unparseable or unset tokens use the mode's default. */
export const resolvePalette = (read: (name: string) => string, mode: 'dark' | 'light'): ScenePalette => {
  const color = (spec: TokenSpec): Rgba => (
    parseCssColor(read(spec.token)) || parseCssColor(spec[mode]) || { ...FALLBACK_BLACK, a: 1 }
  );
  const background = blend(color(TOKENS.background), FALLBACK_BLACK);
  const solid = (spec: TokenSpec): Rgb => blend(color(spec), background);
  const grid = solid(TOKENS.grid);
  const bbox = solid(TOKENS.bbox);
  return {
    mode,
    rapid: solid(TOKENS.rapid),
    cut: solid(TOKENS.cut),
    done: solid(TOKENS.done),
    tool: solid(TOKENS.tool),
    sim: solid(TOKENS.sim),
    text: solid(TOKENS.text),
    bbox,
    grid,
    gridMajor: { r: (grid.r + bbox.r) / 2, g: (grid.g + bbox.g) / 2, b: (grid.b + bbox.b) / 2 },
    axisX: solid(TOKENS.axisX),
    axisY: solid(TOKENS.axisY),
    axisZ: solid(TOKENS.axisZ),
    background,
  };
};

export const readPalette = (el: Element, mode: 'dark' | 'light'): ScenePalette => {
  const css = getComputedStyle(el);
  return resolvePalette((name) => css.getPropertyValue(name), mode);
};
