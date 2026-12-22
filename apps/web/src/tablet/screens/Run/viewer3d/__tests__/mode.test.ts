/* eslint-env jest */
import type { KeyValueStorage } from '../../../../lib/storage';
import { VIEW_MODE_KEY, decideViewMode, detectWebGL, readViewMode, writeViewMode } from '../mode';

const memory = (initial: Record<string, string> = {}): KeyValueStorage & { data: Record<string, string> } => {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = value; },
    removeItem: (key) => { delete data[key]; },
  };
};

describe('WebGL fallback decision', () => {
  it('3D wanted and available stays 3D', () => {
    expect(decideViewMode('3d', true)).toEqual({ mode: '3d', fellBack: false });
  });

  it('3D wanted without WebGL falls back to 2D with a note', () => {
    expect(decideViewMode('3d', false)).toEqual({ mode: '2d', fellBack: true });
  });

  it('2D wanted is always 2D and needs no note', () => {
    expect(decideViewMode('2d', true)).toEqual({ mode: '2d', fellBack: false });
    expect(decideViewMode('2d', false)).toEqual({ mode: '2d', fellBack: false });
  });
});

describe('detectWebGL', () => {
  const docWith = (getContext: (kind: string) => unknown) => (
    { createElement: () => ({ getContext }) } as unknown as Document
  );

  it('is false when no context can be created or the probe throws', () => {
    expect(detectWebGL(docWith(() => null))).toBe(false);
    expect(detectWebGL(docWith(() => { throw new Error('blocked'); }))).toBe(false);
  });

  it('is true and releases the probe context', () => {
    const loseContext = jest.fn();
    const gl = { getExtension: () => ({ loseContext }) };
    expect(detectWebGL(docWith(() => gl))).toBe(true);
    expect(loseContext).toHaveBeenCalled();
  });
});

describe('stored view mode', () => {
  it('defaults to 3D and remembers the choice', () => {
    const storage = memory();
    expect(readViewMode(storage)).toBe('3d');
    writeViewMode('2d', storage);
    expect(storage.data[VIEW_MODE_KEY]).toBe('2d');
    expect(readViewMode(storage)).toBe('2d');
  });

  it('ignores invalid values and missing storage', () => {
    expect(readViewMode(memory({ [VIEW_MODE_KEY]: 'vr' }))).toBe('3d');
    expect(readViewMode(null)).toBe('3d');
    expect(() => writeViewMode('2d', null)).not.toThrow();
  });
});
