import type { ToolpathData } from 'app/lib/gcode-sim/toolpath';
import type { OrbitState } from './camera';
import type { ScenePalette } from './palette';

export interface SceneStats {
  /** Segments in the cut and rapid buffers. */
  cutSegments: number;
  rapidSegments: number;
  /** Segments marked as done. */
  done: number;
}

export interface SceneCallbacks {
  onContextLost: () => void;
  onContextRestored: () => void;
}

/** The three.js scene of the 3D view (implemented in ToolpathScene.js; three.js ships no types). */
export class ToolpathScene {
  constructor(canvas: HTMLCanvasElement, palette: ScenePalette, callbacks: SceneCallbacks);

  setSize(width: number, height: number, pixelRatio: number): void;

  setCamera(state: OrbitState): void;

  /** Replaces the program (null clears it). Old buffers are released first. */
  setToolpath(data: ToolpathData | null): void;

  /** Segments done so far; only the changed vertex colors are uploaded. */
  setProgress(done: number): void;

  /** Work position in mm; null hides the marker. */
  setTool(x: number | null, y: number | null, z: number | null): void;

  /** The marker shows the simulated tool (distinct color) instead of the machine position. */
  setSimulated(on: boolean): void;

  setPalette(palette: ScenePalette): void;

  /** Language of the UI (decimal separator of the scale numbers). */
  setLocale(locale: string): void;

  /** Rectangles in canvas CSS px (keys, badges) that scale numbers must not run under. */
  setObstacles(rects: Array<{ x: number; y: number; w: number; h: number }>): void;

  /** The scale numbers of the current program, shown or not: unit, step and the texts along X and Y. */
  scale(): { unit: 'cm' | 'in'; step: number; x: string[]; y: string[] };

  render(): void;

  /** Mean milliseconds per frame over `frames` full redraws that wait for the GPU. */
  benchmark(frames: number, state: OrbitState): number;

  stats(): SceneStats;

  isContextLost(): boolean;

  /** Releases the GPU resources and the WebGL context. */
  dispose(): void;
}
