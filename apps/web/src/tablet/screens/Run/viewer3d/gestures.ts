import {
  type OrbitState, type Size, panned, rotated, zoomed
} from './camera';

export interface Point {
  x: number;
  y: number;
}

export type GestureKind = 'rotate' | 'pan' | 'pinch';

export interface Gesture {
  kind: GestureKind;
  start: OrbitState;
  /** Pointer positions when the gesture began (one entry for rotate/pan, two for pinch). */
  from: Point[];
}

/** One finger or the primary mouse button rotates; the right or middle button, or Shift, pans; two fingers pan and pinch. */
export const gestureKind = (pointerCount: number, pointerType: string, button: number, shiftKey: boolean): GestureKind => {
  if (pointerCount >= 2) {
    return 'pinch';
  }
  if (pointerType === 'mouse' && (button === 1 || button === 2 || shiftKey)) {
    return 'pan';
  }
  return 'rotate';
};

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Camera for the pointers' current positions, computed from the state at the start of the gesture (no drift). */
export const applyGesture = (
  gesture: Gesture, now: Point[], size: Size, limits: { min: number; max: number }
): OrbitState => {
  const { kind, start, from } = gesture;
  if (kind === 'pinch' && from.length >= 2 && now.length >= 2) {
    const m0 = mid(from[0], from[1]);
    const m1 = mid(now[0], now[1]);
    const d0 = dist(from[0], from[1]);
    const d1 = dist(now[0], now[1]);
    const moved = panned(start, m1.x - m0.x, m1.y - m0.y, size.height);
    return d0 > 0 && d1 > 0 ? zoomed(moved, d1 / d0, limits) : moved;
  }
  if (now.length === 0 || from.length === 0) {
    return start;
  }
  const dx = now[0].x - from[0].x;
  const dy = now[0].y - from[0].y;
  return kind === 'pan' ? panned(start, dx, dy, size.height) : rotated(start, dx, dy);
};

/** Wheel notch to zoom ratio (positive deltaY zooms out). */
export const wheelRatio = (deltaY: number): number => Math.exp(-Math.max(-300, Math.min(300, deltaY)) * 0.0016);

export interface TapState {
  at: number;
  point: Point;
}

export const DOUBLE_TAP_MS = 350;
export const DOUBLE_TAP_PX = 40;
export const TAP_MOVE_PX = 10;
export const TAP_MAX_MS = 300;

/**
 * Double-tap detection. Returns the new "last tap" and whether this tap completes a double tap.
 * A tap is a short press that did not move.
 */
export const registerTap = (
  last: TapState | null, point: Point, now: number, travelled: number, pressMs: number
): { last: TapState | null; double: boolean } => {
  if (travelled > TAP_MOVE_PX || pressMs > TAP_MAX_MS) {
    return { last: null, double: false };
  }
  if (last && now - last.at <= DOUBLE_TAP_MS && dist(last.point, point) <= DOUBLE_TAP_PX) {
    return { last: null, double: true };
  }
  return { last: { at: now, point }, double: false };
};
