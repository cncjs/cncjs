/* eslint-env jest */
import { arcDivisions, arcSweep, buildToolpath, KIND_CUT, KIND_RAPID, segmentsDone } from '../toolpath';

const SQUARE = ['G21 G90', 'G0 X0 Y0 Z0', 'G1 X20 F600', 'G1 Y20', 'G1 X0', 'G1 Y0', 'M2'].join('\n');

describe('buildToolpath', () => {
  const data = buildToolpath(SQUARE);

  it('collects the moves with their kind and the bounding box', () => {
    expect(data.count).toBe(5); // the G0 to the origin is a zero length rapid
    expect(data.kinds[0]).toBe(KIND_RAPID);
    expect(Array.from(data.kinds).filter((k) => k === KIND_CUT)).toHaveLength(4);
    expect(data.bbox).toEqual({ min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 0 } });
  });

  it('reports the program unit; coordinates stay in mm', () => {
    expect(data.inch).toBe(false);
    const inch = buildToolpath(['G20 G90', 'G0 X0 Y0', 'G1 X2 F20'].join('\n'));
    expect(inch.inch).toBe(true);
    expect(inch.bbox?.max.x).toBeCloseTo(50.8);
  });

  it('maps lines to the segments that exist after them (monotonic)', () => {
    expect(data.lineCount).toBe(7);
    const ends = Array.from(data.frameEnds);
    expect([...ends].sort((a, b) => a - b)).toEqual(ends);
    expect(ends[ends.length - 1]).toBe(data.count);
  });

  it('marks rapids', () => {
    const rapid = buildToolpath('G0 X10 Y10\nG1 X20');
    expect(rapid.kinds[0]).toBe(KIND_RAPID);
    expect(rapid.kinds[1]).toBe(KIND_CUT);
  });

  it('draws arcs as many short segments ending exactly on the end point', () => {
    const arc = buildToolpath('G17 G21 G90\nG0 X10 Y0\nG2 X0 Y10 I-10 J0');
    expect(arc.count).toBeGreaterThan(10);
    const last = arc.count - 1;
    expect(arc.segments[last * 4 + 2]).toBeCloseTo(0);
    expect(arc.segments[last * 4 + 3]).toBeCloseTo(10);
  });

  it('survives garbage and empty programs', () => {
    expect(buildToolpath('').count).toBe(0);
    expect(buildToolpath('').bbox).toBeNull();
    expect(() => buildToolpath('G1 X[xmin]\n???')).not.toThrow();
  });
});

describe('segmentsDone', () => {
  const data = buildToolpath(SQUARE);

  it('follows the sent line, clamped', () => {
    expect(segmentsDone(data, 0)).toBe(0);
    expect(segmentsDone(data, 3)).toBeGreaterThan(0);
    expect(segmentsDone(data, 9999)).toBe(data.count);
    expect(segmentsDone(null, 5)).toBe(0);
  });
});

describe('arc helpers', () => {
  it('sweeps in the requested direction and treats equal angles as a circle', () => {
    expect(arcSweep(0, Math.PI / 2, false)).toBeCloseTo(Math.PI / 2);
    expect(arcSweep(0, Math.PI / 2, true)).toBeCloseTo(-1.5 * Math.PI);
    expect(arcSweep(1, 1, false)).toBeCloseTo(2 * Math.PI);
    expect(arcSweep(1, 1, true)).toBeCloseTo(-2 * Math.PI);
    expect(arcDivisions(0.001)).toBe(4);
  });
});
