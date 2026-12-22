import type { BoundingBox } from 'app/lib/gcode-sim/toolpath';

/** 1, 2 or 5 times a power of ten that is at least `raw`. */
export const niceStep = (raw: number): number => {
  if (!(raw > 0) || !Number.isFinite(raw)) {
    return 10;
  }
  const exponent = Math.floor(Math.log10(raw));
  const base = 10 ** exponent;
  const fraction = raw / base;
  if (fraction <= 1) {
    return base;
  }
  if (fraction <= 2) {
    return 2 * base;
  }
  if (fraction <= 5) {
    return 5 * base;
  }
  return 10 * base;
};

export interface GridSpec {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  step: number;
}

/** Grid on the XY plane: about ten cells along the longer side of the job, one cell of margin, snapped to the step. */
export const gridSpec = (bbox: BoundingBox | null): GridSpec => {
  const box = bbox || { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 100, z: 0 } };
  const extent = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, 1);
  const step = niceStep(extent / 10);
  return {
    step,
    minX: Math.floor(box.min.x / step) * step - step,
    maxX: Math.ceil(box.max.x / step) * step + step,
    minY: Math.floor(box.min.y / step) * step - step,
    maxY: Math.ceil(box.max.y / step) * step + step,
  };
};
