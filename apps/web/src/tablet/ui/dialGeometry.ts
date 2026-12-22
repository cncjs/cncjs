export type DialDirection = 'up' | 'down' | 'left' | 'right';

/** Where one direction key sits in the dial and the SVG shape that gives it its round, ring-segment look. */
export interface DialKeyGeometry {
  /** Box of the key inside the dial, px. The box is the key's layout box; the hit area is the shape inside it. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** SVG view box (in dial coordinates) that maps the shape into the box. */
  viewBox: string;
  /** Ring segment outline with rounded corners, drawn for "up" and rotated by `rotate` degrees around the dial center. */
  path: string;
  rotate: number;
  center: number;
  /** Label anchor inside the box, px. */
  labelX: number;
  labelY: number;
}

const ROTATION: Record<DialDirection, number> = {
  up: 0, right: 90, down: 180, left: 270,
};

const STOP_RATIO = 0.36; // Stop key diameter / dial diameter
const STOP_GAP = 14; // clear ring between Stop and the keys, px (never below 10)
const RIM = 6; // dial plate margin around the keys, px
const KEY_GAP = 8; // gap between neighbouring keys, px
const CORNER = 12; // key corner radius, px

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Geometry of the four ring-segment keys of a dial with diameter `size`. Each key is a quarter of the ring between
 * the Stop key and the rim (a 90 degree wedge, `KEY_GAP` apart from its neighbours, corners rounded).
 * Pure function so the Dial layout and the key artwork always agree.
 */
export const dialGeometry = (size: number): { stopSize: number; keys: Record<DialDirection, DialKeyGeometry> } => {
  const c = size / 2;
  const stopSize = size * STOP_RATIO;
  const rIn = stopSize / 2 + STOP_GAP;
  const rOut = c - RIM;
  const h = KEY_GAP / 2;
  const r = CORNER;
  const s2 = Math.SQRT2;
  // Coordinates are (v, u): v to the right, u up. The right edge is the line (u - v) / sqrt2 = h; points on it: n*h + d*t.
  const onEdge = (t: number): [number, number] => [(-h + t) / s2, (h + t) / s2];
  const filletCenter = (radius: number): [number, number] => {
    const t = Math.sqrt(radius * radius - (h + r) * (h + r));
    return [(-(h + r) + t) / s2, ((h + r) + t) / s2];
  };
  const scale = (p: [number, number], k: number): [number, number] => [p[0] * k, p[1] * k];
  const tOut = Math.sqrt((rOut - r) ** 2 - (h + r) ** 2);
  const tIn = Math.sqrt((rIn + r) ** 2 - (h + r) ** 2);
  const cOut = filletCenter(rOut - r);
  const cIn = filletCenter(rIn + r);
  const aRight = onEdge(tIn); // inner end of the right edge
  const bRight = onEdge(tOut); // outer end of the right edge
  const cRight = scale(cOut, rOut / (rOut - r)); // where the outer fillet meets the outer arc
  const fRight = scale(cIn, rIn / (rIn + r)); // where the inner fillet meets the inner arc
  // screen point (x right, y down) from (v, u)
  const pt = ([v, u]: [number, number], mirror = false) => `${round(c + (mirror ? -v : v))} ${round(c - u)}`;
  const path = [
    `M${pt(aRight)}`,
    `L${pt(bRight)}`,
    `A${r} ${r} 0 0 0 ${pt(cRight)}`,
    `A${rOut} ${rOut} 0 0 0 ${pt(cRight, true)}`,
    `A${r} ${r} 0 0 0 ${pt(bRight, true)}`,
    `L${pt(aRight, true)}`,
    `A${r} ${r} 0 0 0 ${pt(fRight, true)}`,
    `A${rIn} ${rIn} 0 0 1 ${pt(fRight)}`,
    `A${r} ${r} 0 0 0 ${pt(aRight)}`,
    'Z',
  ].join(' ');

  // Bounding box of the (unrounded) shape in the "up" frame, relative to the dial center: x in [-w, w], y in [-rOut, -uIn].
  const halfWidth = bRight[0];
  const topY = -rOut;
  const bottomY = -aRight[1];
  const keys = {} as Record<DialDirection, DialKeyGeometry>;
  (Object.keys(ROTATION) as DialDirection[]).forEach((direction) => {
    const rotate = ROTATION[direction];
    const rad = (rotate * Math.PI) / 180;
    const rot = (x: number, y: number): [number, number] => [x * Math.cos(rad) - y * Math.sin(rad), x * Math.sin(rad) + y * Math.cos(rad)];
    const corners = [rot(-halfWidth, topY), rot(halfWidth, topY), rot(-halfWidth, bottomY), rot(halfWidth, bottomY)];
    const left = c + Math.min(...corners.map((p) => p[0]));
    const right = c + Math.max(...corners.map((p) => p[0]));
    const top = c + Math.min(...corners.map((p) => p[1]));
    const bottom = c + Math.max(...corners.map((p) => p[1]));
    const [lx, ly] = rot(0, -(rIn + rOut) / 2);
    keys[direction] = {
      left: round(left),
      top: round(top),
      width: round(right - left),
      height: round(bottom - top),
      viewBox: `${round(left)} ${round(top)} ${round(right - left)} ${round(bottom - top)}`,
      path,
      rotate,
      center: round(c),
      labelX: round(c + lx - left),
      labelY: round(c + ly - top),
    };
  });
  return { stopSize: round(stopSize), keys };
};
