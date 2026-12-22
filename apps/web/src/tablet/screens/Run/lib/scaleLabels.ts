/**
 * Numbered scale of the Run previews (3D grid and 2D edges): where the labels go, which number they show and which
 * ones are dropped when they would crowd. Pure; the drawing lives in ToolpathScene.js and ToolpathPreview.tsx.
 *
 * Toolpath coordinates are always millimetres (gcode-toolpath converts G20). Labels show centimetres for metric
 * programs and inches for G20 programs, with a unit caption once per axis. Numbers use the language of the UI
 * (German: `0,5`), through Intl.NumberFormat.
 */
export type ScaleUnit = 'cm' | 'in';

export const MM_PER_UNIT: Record<ScaleUnit, number> = { cm: 10, in: 25.4 };

const EPSILON = 1e-9;

export const scaleUnit = (inch: boolean | undefined): ScaleUnit => (inch ? 'in' : 'cm');

const decade = (value: number): number => 10 ** Math.floor(Math.log10(value) + EPSILON);

/** Smallest 1, 2 or 5 times a power of ten that is at least `raw` (tolerant to float noise such as 2.0000000000000004). */
export const niceStepUp = (raw: number): number => {
  if (!(raw > 0) || !Number.isFinite(raw)) {
    return 1;
  }
  const base = decade(raw);
  const fraction = raw / base;
  if (fraction <= 1 + EPSILON) {
    return base;
  }
  if (fraction <= 2 + EPSILON) {
    return 2 * base;
  }
  if (fraction <= 5 + EPSILON) {
    return 5 * base;
  }
  return 10 * base;
};

/** The next larger 1-2-5 step (1 to 2, 2 to 5, 5 to 10). */
export const nextStep = (step: number): number => {
  const base = decade(step);
  const fraction = step / base;
  if (fraction < 1.5) {
    return 2 * base;
  }
  return fraction < 3.5 ? 5 * base : 10 * base;
};

/** Decimals a label needs for this step: 0 for 1 and up, 1 for 0.5, 0.2, 0.1, 2 for 0.05 ... */
export const decimalsFor = (step: number): number => (
  step >= 1 - EPSILON ? 0 : Math.min(6, Math.ceil(-Math.log10(step) - EPSILON))
);

const formatters = new Map<string, Intl.NumberFormat>();

/** Whole numbers stay whole (`1`, not `1.0`); the others show up to `decimals` places. */
export const formatTick = (value: number, decimals: number, locale = 'en'): string => {
  const key = `${locale}|${decimals}`;
  let format = formatters.get(key);
  if (!format) {
    const options = { minimumFractionDigits: 0, maximumFractionDigits: decimals, useGrouping: false };
    try {
      format = new Intl.NumberFormat(locale, options);
    } catch {
      format = new Intl.NumberFormat('en', options);
    }
    formatters.set(key, format);
  }
  // -0.0004 at one decimal must read 0, not -0
  const rounded = Number(value.toFixed(decimals));
  return format.format(rounded === 0 ? 0 : rounded);
};

export interface Tick {
  /** Position in mm. */
  mm: number;
  /** Value in the display unit. */
  value: number;
}

/** Multiples of `step` (display unit) inside [minMm, maxMm]. */
export const ticksInRange = (minMm: number, maxMm: number, step: number, unit: ScaleUnit): Tick[] => {
  const factor = MM_PER_UNIT[unit];
  if (!(step > 0) || !Number.isFinite(minMm) || !Number.isFinite(maxMm) || maxMm < minMm) {
    return [];
  }
  const first = Math.ceil(minMm / factor / step - EPSILON);
  const last = Math.floor(maxMm / factor / step + EPSILON);
  const ticks: Tick[] = [];
  for (let i = first; i <= last && ticks.length < 1000; ++i) {
    const value = Math.round(i * step * 1e9) / 1e9 + 0; // + 0: no negative zero
    ticks.push({ mm: value * factor, value });
  }
  return ticks;
};

/**
 * 3D grid: the label step starts at the grid step in the display unit (10 mm grid gives 1 cm labels, 5 mm gives 0.5,
 * a 2 mm grid gives 0.2) and grows 1-2-5 until no axis has more than `maxLabels` labels. Round numbers win over
 * grid lines: after thinning a label can sit between two lines (0.5 cm on a 2 mm grid), at its exact position.
 */
export const gridLabelStep = (
  gridStepMm: number, rangesMm: Array<[number, number]>, unit: ScaleUnit, maxLabels = 10
): number => {
  const factor = MM_PER_UNIT[unit];
  let step = niceStepUp(gridStepMm / factor);
  for (let guard = 0; guard < 40; ++guard) {
    const crowded = rangesMm.some(([min, max]) => ticksInRange(min, max, step, unit).length > maxLabels);
    if (!crowded) {
      break;
    }
    step = nextStep(step);
  }
  return step;
};

/** 2D view: the step so that neighbouring labels are at least `minGapPx` apart at `pxPerMm`. */
export const spacingLabelStep = (pxPerMm: number, unit: ScaleUnit, minGapPx: number): number => (
  niceStepUp(minGapPx / Math.max(pxPerMm, 1e-9) / MM_PER_UNIT[unit])
);

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const rectsOverlap = (a: Rect, b: Rect, padding = 0): boolean => (
  a.x < b.x + b.w + padding && b.x < a.x + a.w + padding && a.y < b.y + b.h + padding && b.y < a.y + a.h + padding
);

/**
 * Which placement each label gets. A label has candidate rectangles in preference order (outside the grid edge first,
 * then inside it); the first one that stays in `bounds`, clear of the obstacles (key plates, badges) and of the labels
 * placed before it wins. Returns its index, or -1 when none fits. `candidates` are in priority order (captions first).
 */
export const pickPlacement = (candidates: Rect[][], bounds: Rect, obstacles: Rect[], padding = 3): number[] => {
  const kept: Rect[] = [];
  return candidates.map((options) => {
    const index = options.findIndex((rect) => (
      rect.x >= bounds.x && rect.y >= bounds.y
      && rect.x + rect.w <= bounds.x + bounds.w && rect.y + rect.h <= bounds.y + bounds.h
      && !obstacles.some((o) => rectsOverlap(rect, o))
      && !kept.some((k) => rectsOverlap(rect, k, padding))
    ));
    if (index >= 0) {
      kept.push(options[index]);
    }
    return index;
  });
};

/** Which labels stay visible: the first candidate of each (see {@link pickPlacement}). */
export const pickVisible = (rects: Rect[], bounds: Rect, obstacles: Rect[], padding = 3): boolean[] => (
  pickPlacement(rects.map((rect) => [rect]), bounds, obstacles, padding).map((index) => index >= 0)
);
