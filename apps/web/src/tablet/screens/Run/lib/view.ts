import type { BoundingBox } from 'app/lib/gcode-sim/toolpath';

/** User zoom factor on top of "fit to box" and the pan offset in CSS pixels. */
export interface View {
  zoom: number;
  panX: number;
  panY: number;
}

export interface Size {
  width: number;
  height: number;
}

export const FIT_VIEW: View = { zoom: 1, panX: 0, panY: 0 };
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 60;
const PADDING = 24;

export const clampZoom = (zoom: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** Pixels per mm that fit the box (at least a little extent so a single point or a line still fits). */
export const fitScale = (bbox: BoundingBox | null, size: Size): number => {
  if (!bbox) {
    return 1;
  }
  const w = Math.max(bbox.max.x - bbox.min.x, 1);
  const h = Math.max(bbox.max.y - bbox.min.y, 1);
  const availW = Math.max(size.width - 2 * PADDING, 1);
  const availH = Math.max(size.height - 2 * PADDING, 1);
  return Math.min(availW / w, availH / h);
};

export interface Projection {
  /** World mm to canvas CSS px (Y points up in the world, down on the canvas). */
  x: (worldX: number) => number;
  y: (worldY: number) => number;
  scale: number;
}

export const projection = (bbox: BoundingBox | null, size: Size, view: View): Projection => {
  const scale = fitScale(bbox, size) * view.zoom;
  const cx = bbox ? (bbox.min.x + bbox.max.x) / 2 : 0;
  const cy = bbox ? (bbox.min.y + bbox.max.y) / 2 : 0;
  return {
    scale,
    x: (worldX) => size.width / 2 + (worldX - cx) * scale + view.panX,
    y: (worldY) => size.height / 2 - (worldY - cy) * scale + view.panY
  };
};

export interface Point {
  x: number;
  y: number;
}

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

export const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * View for a gesture that started with `start` at midpoint `startMid` and finger distance `startDist` and is now at
 * `mid` / `dist`. The world point under the initial midpoint stays under the current one. A one-finger drag is
 * the same call with equal distances. `size` gives the canvas center the points are relative to.
 */
export const gestureView = (
  start: View, startMid: Point, startDist: number, mid: Point, dist: number, size: Size
): View => {
  const ratio = startDist > 0 && dist > 0 ? dist / startDist : 1;
  const zoom = clampZoom(start.zoom * ratio);
  const applied = zoom / start.zoom;
  const q0x = startMid.x - size.width / 2;
  const q0y = startMid.y - size.height / 2;
  const q1x = mid.x - size.width / 2;
  const q1y = mid.y - size.height / 2;
  return {
    zoom,
    panX: q1x - (q0x - start.panX) * applied,
    panY: q1y - (q0y - start.panY) * applied
  };
};
