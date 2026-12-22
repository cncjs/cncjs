export interface FitDialInput {
  /** Width of the pad area (px). */
  width: number;
  /** Height of the pad area (px); ignored when `fitHeight` is false (portrait: the pad grows with the dial). */
  height: number;
  fitHeight: boolean;
  /** Width of the Z rocker plus the gap between it and the dial. */
  sideWidth: number;
  min: number;
  max: number;
}

/**
 * Diameter of the jog dial: as big as the pad area allows (the smaller of the free width and, in landscape, the free
 * height), never above `max` (the design size) and never below `min`. Pure, so it is unit-tested; the Jog screen feeds
 * it from a ResizeObserver, which is how the dial follows the real viewport (Chrome 101 has no container queries).
 */
export const fitDial = ({
  width, height, fitHeight, sideWidth, min, max,
}: FitDialInput): number => {
  const free = [width - sideWidth, fitHeight ? height : Infinity].reduce((a, b) => Math.min(a, b));
  if (!Number.isFinite(free)) {
    return max;
  }
  return Math.round(Math.max(min, Math.min(max, free)));
};
