import Toolpath from 'gcode-toolpath';

/** One drawn move. Rapids (G0) are dashed and dim, everything else is a cut. */
export const KIND_RAPID = 0;
export const KIND_CUT = 1;

export interface BoundingBox {
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}

export interface ToolpathData {
  /** x1, y1, x2, y2 per segment (top view; Z is ignored for drawing). */
  segments: Float32Array;
  /** z1, z2 per segment (used by the 3D view only; non-finite values are stored as 0). */
  zs: Float32Array;
  /** KIND_RAPID | KIND_CUT per segment. */
  kinds: Uint8Array;
  count: number;
  /** `frameEnds[i]`: number of segments that exist once source line `i` is processed. */
  frameEnds: Uint32Array;
  lineCount: number;
  bbox: BoundingBox | null;
  /** The program ends in G20 (inches). The coordinates above are millimetres either way; this is only the unit to label with. */
  inch: boolean;
}

/** The parser tracks G20/G21 in `modal.units`, which its type declaration leaves out. */
const isInch = (modal: object): boolean => (modal as { units?: string }).units === 'G20';

const ARC_STEP = Math.PI / 32;
const TWO_PI = Math.PI * 2;

class Builder {
  segments = new Float32Array(4 * 1024);

  zs = new Float32Array(2 * 1024);

  kinds = new Uint8Array(1024);

  count = 0;

  inch = false;

  min = { x: Infinity, y: Infinity, z: Infinity };

  max = { x: -Infinity, y: -Infinity, z: -Infinity };

  private grow() {
    const segments = new Float32Array(this.segments.length * 2);
    segments.set(this.segments);
    this.segments = segments;
    const zs = new Float32Array(this.zs.length * 2);
    zs.set(this.zs);
    this.zs = zs;
    const kinds = new Uint8Array(this.kinds.length * 2);
    kinds.set(this.kinds);
    this.kinds = kinds;
  }

  private extend(x: number, y: number, z: number) {
    this.min.x = Math.min(this.min.x, x);
    this.min.y = Math.min(this.min.y, y);
    this.min.z = Math.min(this.min.z, z);
    this.max.x = Math.max(this.max.x, x);
    this.max.y = Math.max(this.max.y, y);
    this.max.z = Math.max(this.max.z, z);
  }

  add(x1: number, y1: number, x2: number, y2: number, z1: number, z2: number, kind: number) {
    // Expressions such as `[xmin]` that the sender evaluates can leave NaN behind: skip, never draw garbage.
    if (![x1, y1, x2, y2].every(Number.isFinite)) {
      return;
    }
    if (this.count === this.kinds.length) {
      this.grow();
    }
    const i = this.count++;
    this.segments[i * 4] = x1;
    this.segments[i * 4 + 1] = y1;
    this.segments[i * 4 + 2] = x2;
    this.segments[i * 4 + 3] = y2;
    this.kinds[i] = kind;
    const za = Number.isFinite(z1) ? z1 : 0;
    const zb = Number.isFinite(z2) ? z2 : 0;
    this.zs[i * 2] = za;
    this.zs[i * 2 + 1] = zb;
    this.extend(x1, y1, za);
    this.extend(x2, y2, zb);
  }
}

/** Number of straight pieces for an arc of `sweep` radians. */
export const arcDivisions = (sweep: number): number => Math.max(4, Math.ceil(Math.abs(sweep) / ARC_STEP));

/**
 * Signed sweep from `start` to `end` (radians). Clockwise sweeps are negative; equal angles are a full circle,
 * as in the desktop visualizer.
 */
export const arcSweep = (start: number, end: number, clockwise: boolean): number => {
  let sweep = end - start;
  if (clockwise) {
    while (sweep > 0) {
      sweep -= TWO_PI;
    }
    if (sweep === 0) {
      sweep = -TWO_PI;
    }
  } else {
    while (sweep < 0) {
      sweep += TWO_PI;
    }
    if (sweep === 0) {
      sweep = TWO_PI;
    }
  }
  return sweep;
};

/**
 * Parses G-code into a flat top-view segment list with the line to segment mapping used for progress coloring.
 * Pure and synchronous; a 100k line program takes a few hundred milliseconds.
 */
export const buildToolpath = (gcode: string): ToolpathData => {
  const builder = new Builder();
  const ends: number[] = [];

  const toolpath = new Toolpath({
    addLine: (modal, v1, v2) => {
      builder.inch = isInch(modal);
      builder.add(v1.x, v1.y, v2.x, v2.y, v1.z, v2.z, modal.motion === 'G0' ? KIND_RAPID : KIND_CUT);
    },
    addArcCurve: (modal, v1, v2, v0) => {
      builder.inch = isInch(modal);
      if (modal.plane !== 'G17') {
        // Arcs in other planes are drawn as their chord: the top view has no meaningful projection of them.
        builder.add(v1.x, v1.y, v2.x, v2.y, v1.z, v2.z, KIND_CUT);
        return;
      }
      const radius = Math.hypot(v1.x - v0.x, v1.y - v0.y);
      const start = Math.atan2(v1.y - v0.y, v1.x - v0.x);
      const end = Math.atan2(v2.y - v0.y, v2.x - v0.x);
      const sweep = arcSweep(start, end, modal.motion === 'G2');
      const steps = arcDivisions(sweep);
      let px = v1.x;
      let py = v1.y;
      for (let i = 1; i <= steps; ++i) {
        const angle = start + (sweep * i) / steps;
        const x = i === steps ? v2.x : v0.x + radius * Math.cos(angle);
        const y = i === steps ? v2.y : v0.y + radius * Math.sin(angle);
        const z = v1.z + ((v2.z - v1.z) * i) / steps;
        builder.add(px, py, x, y, v1.z + ((v2.z - v1.z) * (i - 1)) / steps, z, KIND_CUT);
        px = x;
        py = y;
      }
    }
  });

  toolpath.loadFromStringSync(gcode, () => {
    ends.push(builder.count);
  });

  const hasBounds = builder.count > 0;
  return {
    segments: builder.segments.slice(0, builder.count * 4),
    zs: builder.zs.slice(0, builder.count * 2),
    kinds: builder.kinds.slice(0, builder.count),
    count: builder.count,
    frameEnds: Uint32Array.from(ends),
    lineCount: ends.length,
    bbox: hasBounds ? { min: { ...builder.min }, max: { ...builder.max } } : null,
    inch: builder.inch
  };
};

/** Segments already run when `sent` lines have been sent (clamped; 0 for an unknown progress). */
export const segmentsDone = (data: ToolpathData | null, sent: number): number => {
  if (!data || data.lineCount === 0 || !(sent > 0)) {
    return 0;
  }
  return data.frameEnds[Math.min(Math.floor(sent), data.lineCount) - 1];
};
