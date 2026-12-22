import { KIND_CUT } from 'app/lib/gcode-sim/toolpath';

/**
 * Cuts and rapids live in two separate vertex buffers (cuts solid, rapids dashed). The sender progress is a number
 * of finished segments of the combined list; these helpers turn it into index ranges of the two buffers so a progress
 * update only rewrites the colors that changed.
 */
export interface KindIndex {
  count: number;
  /** `cutBefore[i]`: number of cut segments among the first `i` segments (length count + 1). */
  cutBefore: Uint32Array;
}

export const buildKindIndex = (kinds: Uint8Array, count: number): KindIndex => {
  const cutBefore = new Uint32Array(count + 1);
  for (let i = 0; i < count; ++i) {
    cutBefore[i + 1] = cutBefore[i] + (kinds[i] === KIND_CUT ? 1 : 0);
  }
  return { count, cutBefore };
};

export interface Range {
  from: number;
  to: number;
}

export interface ProgressChange {
  /** true: the ranges turn "done"; false: they turn back to their normal color (progress went back). */
  forward: boolean;
  cut: Range;
  rapid: Range;
}

/** Index ranges (in the cut and rapid buffers) between two progress values, or null when nothing changes. */
export const progressChange = (index: KindIndex, previous: number, next: number): ProgressChange | null => {
  const a = Math.max(0, Math.min(previous, index.count));
  const b = Math.max(0, Math.min(next, index.count));
  if (a === b) {
    return null;
  }
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return {
    forward: b > a,
    cut: { from: index.cutBefore[lo], to: index.cutBefore[hi] },
    rapid: { from: lo - index.cutBefore[lo], to: hi - index.cutBefore[hi] },
  };
};

/** Share of the program that is done, 0..1, for the debug attribute and tests. */
export const progressFraction = (done: number, count: number): number => (
  count > 0 ? Math.max(0, Math.min(1, done / count)) : 0
);
