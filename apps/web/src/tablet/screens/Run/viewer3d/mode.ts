import { type KeyValueStorage, getBrowserStorage, readItem, writeItem } from '../../../lib/storage';

export type ViewMode = '2d' | '3d';

export const VIEW_MODE_KEY = 'cncjs.tablet.runView';
export const DEFAULT_VIEW_MODE: ViewMode = '3d';

export const readViewMode = (storage: KeyValueStorage | null = getBrowserStorage()): ViewMode => {
  const value = readItem(storage, VIEW_MODE_KEY);
  return value === '2d' || value === '3d' ? value : DEFAULT_VIEW_MODE;
};

export const writeViewMode = (mode: ViewMode, storage: KeyValueStorage | null = getBrowserStorage()): void => {
  writeItem(storage, VIEW_MODE_KEY, mode);
};

export interface ViewDecision {
  /** The view that is shown. */
  mode: ViewMode;
  /** The 3D view was asked for but cannot be used: the 2D view stands in and says so. */
  fellBack: boolean;
}

/** A failed WebGL (not available at all, or the renderer broke) always shows the 2D view; the stored choice stays. */
export const decideViewMode = (preferred: ViewMode, webglUsable: boolean): ViewDecision => {
  if (preferred === '3d' && !webglUsable) {
    return { mode: '2d', fellBack: true };
  }
  return { mode: preferred, fellBack: false };
};

/** True when a WebGL context can be created. The probe context is released right away. */
export const detectWebGL = (doc: Document = document): boolean => {
  try {
    const canvas = doc.createElement('canvas');
    const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (!gl) {
      return false;
    }
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) {
      lose.loseContext();
    }
    return true;
  } catch {
    return false;
  }
};
