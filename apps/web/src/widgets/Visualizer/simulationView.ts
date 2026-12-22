import { buildToolpath, type ToolpathData } from 'app/lib/gcode-sim/toolpath';
import type { TimeModel } from 'app/lib/gcode-sim/simulation';

/**
 * Glue between the shared G-code simulation (`app/lib/gcode-sim`) and the 3D visualizer.
 *
 * The simulation works on the toolpath that `buildToolpath` makes from the G-code text. The 3D visualizer tessellates
 * with its own parser, so the two have different segment counts but the same source lines (both read the text with
 * `gcode-toolpath`, one callback per line). The line is the common key: the visualizer colors "done" vertices from a
 * line number plus the share of that line that has been run.
 */

export interface SimulationSource {
  /** The G-code text the visualizer was loaded with. */
  content: string;
  toolpath: ToolpathData;
  /** The source lines, as the time model reads them. */
  lines: string[];
}

let last: SimulationSource | null = null;

/** Toolpath and lines of `content`; the last result is kept, so a second simulation of the same program is free. */
export const getSimulationSource = (content: string): SimulationSource => {
  if (!last || last.content !== content) {
    last = { content, toolpath: buildToolpath(content), lines: content.split('\n') };
  }
  return last;
};

/** Drops the cached toolpath (a program can be large). */
export const clearSimulationSource = (): void => {
  last = null;
};

/** Share (0..1) of source line `line` that has run at `time` seconds; lines that take no time count as done. */
export const lineFraction = (model: Pick<TimeModel, 'lineEnd'>, time: number, line: number): number => {
  const { lineEnd } = model;
  if (line < 0 || line >= lineEnd.length) {
    return 0;
  }
  const start = line > 0 ? lineEnd[line - 1] : 0;
  const duration = lineEnd[line] - start;
  if (!(duration > 0)) {
    return time >= lineEnd[line] ? 1 : 0;
  }
  return Math.max(0, Math.min(1, (time - start) / duration));
};

/**
 * Number of finished vertices when line `line` is `fraction` done. `vertexEnds[i]` is the vertex count once line `i`
 * is processed (what `GCodeVisualizer.frames` stores), so the lines before `line` count fully and `line` partly.
 */
export const doneVertices = (vertexEnds: ArrayLike<number>, line: number, fraction: number): number => {
  const n = vertexEnds.length;
  if (n === 0) {
    return 0;
  }
  const i = Math.max(0, Math.min(n - 1, Math.floor(line)));
  const start = i > 0 ? vertexEnds[i - 1] : 0;
  const f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return Math.round(start + (vertexEnds[i] - start) * f);
};
