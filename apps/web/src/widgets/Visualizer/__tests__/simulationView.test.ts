/* eslint-env jest */
import { buildTimeModel } from 'app/lib/gcode-sim/simulation';
import { doneVertices, getSimulationSource, lineFraction, clearSimulationSource } from '../simulationView';

const PROGRAM = ['G21 G90', 'G0 X0 Y0', 'F600', 'G1 X10', 'G1 Y10', 'M2'].join('\n');

describe('getSimulationSource', () => {
  it('builds the toolpath and the lines once per program', () => {
    clearSimulationSource();
    const a = getSimulationSource(PROGRAM);
    expect(a.lines).toHaveLength(6);
    expect(a.toolpath.count).toBe(3);
    expect(getSimulationSource(PROGRAM)).toBe(a);
    expect(getSimulationSource('G1 X1 F100')).not.toBe(a);
  });
});

describe('lineFraction', () => {
  const { toolpath, lines } = getSimulationSource(PROGRAM);
  const model = buildTimeModel(toolpath, lines, null);

  it('is the share of the line that has run', () => {
    const start = model.lineEnd[2];
    const end = model.lineEnd[3];
    expect(end).toBeGreaterThan(start);
    expect(lineFraction(model, start, 3)).toBe(0);
    expect(lineFraction(model, (start + end) / 2, 3)).toBeCloseTo(0.5, 9);
    expect(lineFraction(model, end + 5, 3)).toBe(1);
  });

  it('counts lines without duration as done once their time is reached, and ignores bad lines', () => {
    expect(lineFraction(model, 0, 0)).toBe(1);
    expect(lineFraction(model, 0, -1)).toBe(0);
    expect(lineFraction(model, 0, 99)).toBe(0);
  });
});

describe('doneVertices', () => {
  // line 0 has no move, line 1 ends at vertex 1, line 2 at 1, line 3 at 5, line 4 at 5
  const ends = [0, 1, 1, 5, 5];

  it('interpolates inside a line from the vertices before it', () => {
    expect(doneVertices(ends, 3, 0)).toBe(1);
    expect(doneVertices(ends, 3, 0.5)).toBe(3);
    expect(doneVertices(ends, 3, 1)).toBe(5);
  });

  it('starts at zero before the first line and clamps', () => {
    expect(doneVertices(ends, 0, 1)).toBe(0);
    expect(doneVertices(ends, 1, 0)).toBe(0);
    expect(doneVertices(ends, 99, 1)).toBe(5);
    expect(doneVertices(ends, -3, 1)).toBe(0);
    expect(doneVertices(ends, 3, Number.NaN)).toBe(1);
    expect(doneVertices([], 3, 1)).toBe(0);
  });

  it('never goes backwards while a program plays forward', () => {
    let previous = 0;
    for (let line = 0; line < ends.length; ++line) {
      for (const f of [0, 0.25, 0.5, 1]) {
        const value = doneVertices(ends, line, f);
        expect(value).toBeGreaterThanOrEqual(previous);
        previous = value;
      }
    }
  });
});
