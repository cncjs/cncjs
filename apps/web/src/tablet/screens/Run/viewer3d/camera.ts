/**
 * Camera math of the 3D toolpath view (pure, no three.js): a Z-up orbit camera described by azimuth, elevation,
 * distance and a target point. All angles are radians. The camera sits at
 * `target + distance * (cos(el) cos(az), cos(el) sin(az), sin(el))` and looks at the target, so +Z is screen up
 * (except in the Top view, where +Y is screen up because the azimuth is -90 degrees).
 */
import type { BoundingBox } from 'app/lib/gcode-sim/toolpath';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface OrbitState {
  azimuth: number;
  elevation: number;
  distance: number;
  target: Vec3;
}

export type ViewPreset = 'iso' | 'top' | 'front' | 'right';

export const VERTICAL_FOV_DEG = 38;
const TAN_HALF_FOV = Math.tan((VERTICAL_FOV_DEG * Math.PI) / 360);
/** Elevation limits: just short of the poles so the Z-up look-at never degenerates. */
export const MIN_ELEVATION = -Math.PI / 2 + 0.02;
export const MAX_ELEVATION = Math.PI / 2 - 0.001;
export const ROTATE_RADIANS_PER_PIXEL = 0.0075;
/** Free space kept around the job when fitting (1 = touching the edge). */
export const FIT_MARGIN = 1.18;

const deg = (value: number): number => (value * Math.PI) / 180;

export const PRESET_ANGLES: Record<ViewPreset, { azimuth: number; elevation: number }> = {
  iso: { azimuth: deg(-50), elevation: deg(32) },
  top: { azimuth: deg(-90), elevation: MAX_ELEVATION },
  front: { azimuth: deg(-90), elevation: 0 },
  right: { azimuth: 0, elevation: 0 },
};

export interface Size {
  width: number;
  height: number;
}

export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export const clampElevation = (elevation: number): number => clamp(elevation, MIN_ELEVATION, MAX_ELEVATION);

/** A box that is used for fitting: a missing bbox is a 100 mm square plate, and a degenerate extent gets some thickness. */
export const sceneBox = (bbox: BoundingBox | null): BoundingBox => {
  if (!bbox) {
    return { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 100, z: 0 } };
  }
  const widen = (min: number, max: number): [number, number] => (max - min < 1 ? [min - 0.5, max + 0.5] : [min, max]);
  const [x0, x1] = widen(bbox.min.x, bbox.max.x);
  const [y0, y1] = widen(bbox.min.y, bbox.max.y);
  const [z0, z1] = widen(bbox.min.z, bbox.max.z);
  return { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } };
};

export const boxCenter = (box: BoundingBox): Vec3 => ({
  x: (box.min.x + box.max.x) / 2,
  y: (box.min.y + box.max.y) / 2,
  z: (box.min.z + box.max.z) / 2,
});

/** Half of the box diagonal: the radius of the sphere around the job. */
export const boxRadius = (box: BoundingBox): number => (
  Math.hypot(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z) / 2
);

export const positionOf = (state: OrbitState): Vec3 => {
  const c = Math.cos(state.elevation);
  return {
    x: state.target.x + state.distance * c * Math.cos(state.azimuth),
    y: state.target.y + state.distance * c * Math.sin(state.azimuth),
    z: state.target.z + state.distance * Math.sin(state.elevation),
  };
};

/** Unit vectors of the camera frame: viewing direction, screen right and screen up. */
export const cameraBasis = (azimuth: number, elevation: number): { forward: Vec3; right: Vec3; up: Vec3 } => {
  const c = Math.cos(elevation);
  const forward = { x: -c * Math.cos(azimuth), y: -c * Math.sin(azimuth), z: -Math.sin(elevation) };
  const right = { x: -Math.sin(azimuth), y: Math.cos(azimuth), z: 0 };
  // up = right x forward
  const up = {
    x: right.y * forward.z - right.z * forward.y,
    y: right.z * forward.x - right.x * forward.z,
    z: right.x * forward.y - right.y * forward.x,
  };
  return { forward, right, up };
};

const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

const corners = (box: BoundingBox): Vec3[] => {
  const out: Vec3[] = [];
  [box.min.x, box.max.x].forEach((x) => [box.min.y, box.max.y].forEach((y) => [box.min.z, box.max.z].forEach((z) => {
    out.push({ x, y, z });
  })));
  return out;
};

/**
 * Distance at which all eight corners of `box` are inside the frustum, looking at the box center from the given
 * angles. Exact for a perspective camera (not a bounding sphere), so a flat plate fills the card in the Top view.
 */
export const fitDistance = (
  box: BoundingBox, azimuth: number, elevation: number, aspect: number, margin = FIT_MARGIN
): number => {
  const center = boxCenter(box);
  const { forward, right, up } = cameraBasis(azimuth, elevation);
  const tanV = TAN_HALF_FOV;
  const tanH = TAN_HALF_FOV * Math.max(aspect, 0.05);
  let needed = 0;
  corners(box).forEach((corner) => {
    const offset = { x: corner.x - center.x, y: corner.y - center.y, z: corner.z - center.z };
    const f = dot(offset, forward);
    needed = Math.max(needed, Math.abs(dot(offset, right)) / tanH - f, Math.abs(dot(offset, up)) / tanV - f);
  });
  return Math.max(needed * margin, boxRadius(box) * 0.2, 1);
};

/** Orbit state for a preset angle pair, fitted to the box. */
export const fitState = (
  bbox: BoundingBox | null, azimuth: number, elevation: number, aspect: number
): OrbitState => {
  const box = sceneBox(bbox);
  return {
    azimuth,
    elevation: clampElevation(elevation),
    distance: fitDistance(box, azimuth, clampElevation(elevation), aspect),
    target: boxCenter(box),
  };
};

export const presetState = (preset: ViewPreset, bbox: BoundingBox | null, aspect: number): OrbitState => (
  fitState(bbox, PRESET_ANGLES[preset].azimuth, PRESET_ANGLES[preset].elevation, aspect)
);

/** "Fit": keep the viewing angle, show the whole job. */
export const refit = (state: OrbitState, bbox: BoundingBox | null, aspect: number): OrbitState => (
  fitState(bbox, state.azimuth, state.elevation, aspect)
);

/** Allowed camera distances for a job of this size. */
export const distanceLimits = (bbox: BoundingBox | null): { min: number; max: number } => {
  const radius = boxRadius(sceneBox(bbox));
  return { min: Math.max(radius * 0.02, 0.05), max: radius * 30 };
};

/** Pixels to world units at the target distance for a viewport of the given height. */
export const worldPerPixel = (distance: number, height: number): number => (
  (2 * distance * TAN_HALF_FOV) / Math.max(height, 1)
);

/** One finger: orbit around the target. Deltas are the pointer movement since the gesture started. */
export const rotated = (start: OrbitState, dx: number, dy: number): OrbitState => ({
  ...start,
  azimuth: start.azimuth - dx * ROTATE_RADIANS_PER_PIXEL,
  elevation: clampElevation(start.elevation + dy * ROTATE_RADIANS_PER_PIXEL),
});

/** Two fingers (or right drag): move the target so the scene follows the fingers. */
export const panned = (start: OrbitState, dx: number, dy: number, height: number): OrbitState => {
  const { right, up } = cameraBasis(start.azimuth, start.elevation);
  const k = worldPerPixel(start.distance, height);
  return {
    ...start,
    target: {
      x: start.target.x - right.x * dx * k + up.x * dy * k,
      y: start.target.y - right.y * dx * k + up.y * dy * k,
      z: start.target.z - right.z * dx * k + up.z * dy * k,
    },
  };
};

/** Pinch / wheel: `ratio` > 1 moves closer. */
export const zoomed = (start: OrbitState, ratio: number, limits: { min: number; max: number }): OrbitState => ({
  ...start,
  distance: clamp(start.distance / (ratio > 0 ? ratio : 1), limits.min, limits.max),
});

/** Clip planes that follow the distance so close-ups do not clip and large jobs stay visible. */
export const clipPlanes = (state: OrbitState, sceneRadius: number): { near: number; far: number } => ({
  near: Math.max(state.distance * 0.02, 0.01),
  far: state.distance + sceneRadius * 6 + 100,
});

/** Constant on-screen size: world units that span `pixels` at the target distance. */
export const screenSizeToWorld = (pixels: number, distance: number, height: number): number => (
  pixels * worldPerPixel(distance, height)
);

/** Which preset matches the angles (within a tolerance), or 'custom'. */
export const matchPreset = (state: OrbitState): ViewPreset | 'custom' => {
  const keys = Object.keys(PRESET_ANGLES) as ViewPreset[];
  const found = keys.find((key) => {
    const a = PRESET_ANGLES[key];
    return Math.abs(a.azimuth - state.azimuth) < 1e-3 && Math.abs(a.elevation - state.elevation) < 1e-3;
  });
  return found || 'custom';
};
