/* eslint-env jest */
import { KIND_CUT, KIND_RAPID } from 'app/lib/gcode-sim/toolpath';
import { buildKindIndex, progressChange, progressFraction } from '../progress3d';

// rapid, cut, cut, rapid, cut
const kinds = Uint8Array.from([KIND_RAPID, KIND_CUT, KIND_CUT, KIND_RAPID, KIND_CUT]);

describe('progress mapping', () => {
  const index = buildKindIndex(kinds, 5);

  it('counts cuts before each segment', () => {
    expect(Array.from(index.cutBefore)).toEqual([0, 0, 1, 2, 2, 3]);
  });

  it('maps finished segments to ranges in the cut and rapid buffers', () => {
    expect(progressChange(index, 0, 3)).toEqual({ forward: true, cut: { from: 0, to: 2 }, rapid: { from: 0, to: 1 } });
    expect(progressChange(index, 3, 5)).toEqual({ forward: true, cut: { from: 2, to: 3 }, rapid: { from: 1, to: 2 } });
  });

  it('going back restores the same ranges and reports forward=false', () => {
    expect(progressChange(index, 5, 3)).toEqual({ forward: false, cut: { from: 2, to: 3 }, rapid: { from: 1, to: 2 } });
  });

  it('clamps and ignores no-ops', () => {
    expect(progressChange(index, 2, 2)).toBeNull();
    expect(progressChange(index, -4, 0)).toBeNull();
    expect(progressChange(index, 4, 99)).toEqual(progressChange(index, 4, 5));
  });

  it('progressFraction is 0..1 and safe for empty programs', () => {
    expect(progressFraction(5, 10)).toBe(0.5);
    expect(progressFraction(50, 10)).toBe(1);
    expect(progressFraction(-1, 10)).toBe(0);
    expect(progressFraction(3, 0)).toBe(0);
  });
});
