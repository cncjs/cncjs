/* eslint-env jest */
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildToolpath } from '../toolpath';
import {
  DEFAULT_FEED, DEFAULT_RAPID_RATE, buildTimeModel, nextLineTime, previousLineTime, rapidRatesFromSettings,
  sampleAt, upperBound
} from '../simulation';

const model = (gcode: string, rapid: { x: number | null; y: number | null; z: number | null } | null = null) => {
  const toolpath = buildToolpath(gcode);
  return { toolpath, time: buildTimeModel(toolpath, gcode.split('\n'), rapid) };
};

describe('rapidRatesFromSettings', () => {
  it('reads $110..$112 and ignores junk', () => {
    expect(rapidRatesFromSettings({ $110: '5000', $111: '4000.5', $112: '1000' })).toEqual({ x: 5000, y: 4000.5, z: 1000 });
    expect(rapidRatesFromSettings({ $110: '0', $111: 'x' })).toBeNull();
    expect(rapidRatesFromSettings(null)).toBeNull();
    expect(rapidRatesFromSettings({ $112: '500' })).toEqual({ x: null, y: null, z: 500 });
  });
});

describe('buildTimeModel', () => {
  it('takes cut time from distance / modal feed', () => {
    const { time } = model('G21 G90\nG1 X60 F600\nG1 Y30');
    // 60 mm at 10 mm/s, then 30 mm at the same modal F
    expect(time.dur[0]).toBeCloseTo(6, 6);
    expect(time.dur[1]).toBeCloseTo(3, 6);
    expect(time.total).toBeCloseTo(9, 6);
  });

  it('includes Z in the length and uses the F of the line for its own move', () => {
    const { time } = model('G1 X30 Z40 F3000\nG1 X30 Z0 F60');
    expect(time.dur[0]).toBeCloseTo(1, 6); // 50 mm at 50 mm/s
    expect(time.dur[1]).toBeCloseTo(40, 6); // 40 mm at 1 mm/s
  });

  it('uses the default rapid rate without settings and says so', () => {
    const { time } = model('G0 X100');
    expect(time.rapidAssumed).toBe(true);
    expect(time.total).toBeCloseTo((100 / DEFAULT_RAPID_RATE) * 60, 6);
  });

  it('limits a rapid by the slowest axis with controller rates', () => {
    const { time } = model('G0 X100 Z-10', { x: 6000, y: 6000, z: 300 });
    expect(time.rapidAssumed).toBe(false);
    // X: 100/6000 min = 1 s; Z: 10/300 min = 2 s -> Z decides
    expect(time.total).toBeCloseTo(2, 6);
  });

  it('falls back per axis when a rate is missing', () => {
    const { time } = model('G0 Y30', { x: 6000, y: null, z: null });
    expect(time.total).toBeCloseTo((30 / DEFAULT_RAPID_RATE) * 60, 6);
  });

  it('converts inches (G20) for lengths and feed', () => {
    const { time } = model('G20\nG1 X1 F60'); // 1 in at 60 in/min = 1 s
    expect(time.total).toBeCloseTo(1, 6);
    const back = model('G20\nG1 X1 F60\nG21\nG1 X50.8 F60'); // second move: 25.4 mm at 60 mm/min
    expect(back.time.dur[1]).toBeCloseTo((25.4 / 60) * 60, 5);
  });

  it('uses a default feed before any F word', () => {
    const { time } = model('G1 X100');
    expect(time.total).toBeCloseTo((100 / DEFAULT_FEED) * 60, 6);
  });

  it('adds G4 dwell after the last move, and before the first as a lead', () => {
    const { time, toolpath } = model('G4 P2\nG1 X10 F600\nG4 P1.5\nG1 X20');
    expect(time.lead).toBe(2);
    expect(time.total).toBeCloseTo(2 + 1 + 1.5 + 1, 6);
    expect(time.end[0]).toBeCloseTo(2 + 1 + 1.5, 6); // the dwell belongs to the move before it
    // while dwelling the tool rests at the end of the move
    const resting = sampleAt(time, toolpath, 3.5);
    expect(resting.x).toBeCloseTo(10, 6);
    expect(resting.done).toBe(1);
    // during the lead it rests at the start
    expect(sampleAt(time, toolpath, 1).x).toBeCloseTo(0, 6);
    expect(time.lineEnd[2]).toBeCloseTo(4.5, 6);
  });

  it('ignores comments and G4 without P', () => {
    const { time } = model('G1 X10 F600 (G4 P9)\n; G4 P9\nG4\nG1 X20');
    expect(time.total).toBeCloseTo(2, 6);
  });

  it('sums linearized arcs into the arc length', () => {
    const { time } = model('G17 G21 G90\nG0 X10 Y0\nG3 X-10 Y0 I-10 J0 F600');
    const halfCircle = Math.PI * 10;
    const arcTime = time.total - time.dur[0];
    // chords of 32 pieces per half turn are slightly shorter than the arc
    expect(arcTime).toBeGreaterThan(((halfCircle * 0.995) / 600) * 60);
    expect(arcTime).toBeLessThan(((halfCircle * 1.0001) / 600) * 60);
  });

  it('treats G93 as 1/F minutes for the whole block, shared by the arc pieces', () => {
    const { time } = model('G93\nG1 X50 F2\nG17 G2 X0 Y0 I-25 J0 F4');
    expect(time.inverseTime).toBe(true);
    // first block: 30 s; the arc block: 15 s over all its pieces
    expect(time.dur[0]).toBeCloseTo(30, 6);
    expect(time.total).toBeCloseTo(45, 4);
  });

  it('notes G95 and keeps the per minute reading', () => {
    expect(model('G95\nG1 X10 F600').time.perRevolution).toBe(true);
  });

  it('is monotonic and handles empty programs', () => {
    const { time } = model('G1 X1 F60\nG0 X5\nG1 X2');
    const ends = Array.from(time.end);
    expect([...ends].sort((a, b) => a - b)).toEqual(ends);
    const empty = model('');
    expect(empty.time.total).toBe(0);
    expect(sampleAt(empty.time, empty.toolpath, 5)).toMatchObject({ segment: -1, done: 0, line: -1 });
  });
});

describe('upperBound', () => {
  it('finds the first greater element', () => {
    const values = [1, 2, 2, 4];
    expect(upperBound(values, 4, 0)).toBe(0);
    expect(upperBound(values, 4, 2)).toBe(3);
    expect(upperBound(values, 4, 4)).toBe(4);
    expect(upperBound(values, 0, 1)).toBe(0);
  });
});

describe('sampleAt', () => {
  const { time, toolpath } = model(['G21 G90', 'G1 X10 F600', 'M3', 'G1 Y10 Z-5', 'M2'].join('\n'), { x: 6000, y: 6000, z: 6000 });

  it('interpolates the position along a segment and reports the line', () => {
    const start = sampleAt(time, toolpath, 0);
    expect(start).toMatchObject({ x: 0, y: 0, z: 0, line: 1, done: 0 });
    const half = sampleAt(time, toolpath, 0.5); // the move X0 -> X10 takes 1 s
    expect(half.x).toBeCloseTo(5, 6);
    expect(half.fraction).toBeCloseTo(0.5, 6);
    expect(half.line).toBe(1);
    expect(half.done).toBe(0);
  });

  it('crosses segment borders and interpolates Z', () => {
    const second = sampleAt(time, toolpath, 1 + 0.5 * time.dur[1]);
    expect(second.x).toBeCloseTo(10, 6);
    expect(second.y).toBeCloseTo(5, 6);
    expect(second.z).toBeCloseTo(-2.5, 4);
    expect(second.line).toBe(3);
    expect(second.done).toBe(1);
  });

  it('clamps before the start and after the end', () => {
    expect(sampleAt(time, toolpath, -5).time).toBe(0);
    const end = sampleAt(time, toolpath, 1e9);
    expect(end.time).toBe(time.total);
    expect(end.done).toBe(toolpath.count);
    expect(end).toMatchObject({ x: 10, y: 10 });
    expect(end.z).toBeCloseTo(-5, 6);
  });

  it('colors a segment only once it is complete, so scrubbing back un-colors', () => {
    const at = (t: number) => sampleAt(time, toolpath, t).done;
    expect(at(0.99)).toBe(0);
    expect(at(1.01)).toBe(1);
    expect(at(0.5)).toBe(0);
  });
});

describe('line stepping', () => {
  const { time } = model(['G1 X10 F600', 'M3', 'G1 X20', '(note)', 'G1 X30'].join('\n'));

  it('steps forward to the end of the next line that takes time', () => {
    expect(nextLineTime(time, 0)).toBeCloseTo(1, 6);
    expect(nextLineTime(time, 0.4)).toBeCloseTo(1, 6);
    expect(nextLineTime(time, 1)).toBeCloseTo(2, 6);
    expect(nextLineTime(time, 2.5)).toBeCloseTo(3, 6);
    expect(nextLineTime(time, 3)).toBeCloseTo(3, 6);
  });

  it('steps back to the start of the current line, then the line before', () => {
    expect(previousLineTime(time, 2.5)).toBeCloseTo(2, 6);
    expect(previousLineTime(time, 2)).toBeCloseTo(1, 6);
    expect(previousLineTime(time, 0.5)).toBe(0);
    expect(previousLineTime(time, 0)).toBe(0);
  });
});

describe('large programs', () => {
  it('builds the time model of 200k segments fast and samples in microseconds', () => {
    const lines = ['G21 G90', 'F1500'];
    for (let i = 0; i < 200000; ++i) {
      lines.push(i % 1000 === 0 ? `G0 X${i % 97} Y${i % 89}` : `G1 X${(i % 211) * 0.5} Y${(i % 173) * 0.5} Z${-(i % 7) * 0.1}`);
    }
    const gcode = lines.join('\n');
    const toolpath = buildToolpath(gcode);
    expect(toolpath.count).toBeGreaterThan(190000);
    const started = performance.now();
    const big = buildTimeModel(toolpath, gcode.split('\n'), null);
    const buildMs = performance.now() - started;
    expect(buildMs).toBeLessThan(500);
    expect(big.total).toBeGreaterThan(0);
    const sampling = performance.now();
    let sink = 0;
    for (let i = 0; i < 10000; ++i) {
      sink += sampleAt(big, toolpath, (big.total * i) / 10000).x;
    }
    expect(performance.now() - sampling).toBeLessThan(300);
    expect(Number.isFinite(sink)).toBe(true);
  });
});

describe('the simulation never talks to the machine', () => {
  // The simulation only feeds the preview. Guard the modules that make it up against ever importing the socket.
  const root = join(__dirname, '..');
  const sources = ['simulation.ts', 'playback.ts', 'rules.ts', 'toolpath.ts'];

  it.each(sources)('%s does not import the controller or the socket', (file) => {
    const text = readFileSync(join(root, file), 'utf8');
    expect(text).not.toMatch(/app\/lib\/controller|socket\.io|typedController|\.emit\(/);
  });

  it.each(['SimulationBar.tsx', 'simulationView.ts'])('desktop %s does not import the controller or the socket', (file) => {
    const text = readFileSync(join(root, '..', '..', 'widgets', 'Visualizer', file), 'utf8');
    expect(text).not.toMatch(/app\/lib\/controller|socket\.io|typedController|\.emit\(/);
  });
});
