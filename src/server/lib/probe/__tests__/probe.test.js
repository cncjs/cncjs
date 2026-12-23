/* eslint-env jest */
import { IMPERIAL_UNITS, METRIC_UNITS } from '../../../controllers/constants';
import evaluateAssignmentExpression from '../../evaluate-assignment-expression';
import translateExpression from '../../translate-expression';
import { createProbeGcode } from '../gcode';
import { getMeasurementResults, planProbeOperation } from '../operations';
import { validateProbeProfile } from '../profiles';

const GRBL_MACHINE = { controllerType: 'Grbl', units: METRIC_UNITS, distanceMode: 'G90', wcs: 'G54' };

// How far the axis moves on after the probe has touched, in mm
const OVERSHOOT = 0.03;

const createProfile = (data) => validateProbeProfile({
  name: 'Probe',
  kind: '3d-probe',
  operations: ['z', 'edge', 'corner', 'bore'],
  ...data,
}).profile;

const TOUCH_PLATE = createProfile({
  kind: 'touch-plate', operations: ['z', 'edge'], plateThickness: 12.5, wallThickness: 8,
});

const createLines = (operation, params, { profile = createProfile(), machine = GRBL_MACHINE, targetWcs } = {}) => (
  createProbeGcode(planProbeOperation(operation, profile, params).steps, machine, targetWcs).lines
);

/**
 * @brief Runs the G-code of a probe sequence against a workpiece. Work coordinates equal machine
 *   coordinates until the sequence sets an offset.
 * @param lines - the G-code lines
 * @param start - the position of the probe center at the start
 * @param radius - the radius of the probe tip
 * @param isSolid - tells whether a position is inside the material
 * @return { workZero, position, hits, contacts }: the position of work zero, the last position of the
 *   probe center, the number of moves other than G38.2 that ran into the material, and the saved contacts
 */
const runLines = (lines, { start, radius, isSolid }) => {
  const position = { ...start };
  const workZero = {};
  const variables = {};
  let isRelative = false;
  let hits = 0;
  // Axes whose position is not exact, because the axis moved on after a contact
  const inexactAxes = new Set();

  const isTouching = ({ x, y, z }) => {
    for (let angle = 0; angle < 360; angle += 15) {
      const radians = angle * Math.PI / 180;
      if (isSolid({ x: x + (radius * Math.cos(radians)), y: y + (radius * Math.sin(radians)), z })) {
        return true;
      }
    }
    return false;
  };

  lines.forEach(rawLine => {
    if (rawLine.startsWith('%')) {
      evaluateAssignmentExpression(rawLine.slice(1), variables);
      return;
    }
    const line = translateExpression(rawLine, variables);
    const [code, ...words] = line.split(' ');
    expect(line).toMatch(/^G[\d.]+( [XYZFPLS]-?\d+(\.\d{1,3})?)*$/);

    if (code === 'G91' || code === 'G90') {
      isRelative = (code === 'G91');
      return;
    }
    if (code === 'G4') {
      return;
    }
    const axes = words.filter(word => /^[XYZ]/.test(word))
      .map(word => [word[0].toLowerCase(), Number(word.slice(1))]);
    if (code === 'G10') {
      axes.forEach(([axis, value]) => {
        expect(inexactAxes.has(axis)).toBe(false);
        workZero[axis] = position[axis] - value;
      });
      return;
    }

    const [[axis, value]] = axes;
    const isProbeMove = (code === 'G38.2');
    const from = position[axis];
    const target = isRelative ? from + value : value;
    if (isProbeMove && isTouching(position)) {
      throw new Error(`The probe is already touching: ${line}`);
    }
    if (!isRelative) {
      inexactAxes.delete(axis);
    }

    const direction = Math.sign(target - from);
    const steps = Math.floor(Math.abs(target - from) * 100);
    const wasTouching = isTouching(position);
    for (let i = 1; i <= steps; ++i) {
      position[axis] = from + (direction * i / 100);
      if (isTouching(position)) {
        if (isProbeMove) {
          variables[`probed${axis}`] = position[axis];
          position[axis] += direction * OVERSHOOT;
          inexactAxes.add(axis);
          return;
        }
        // Backing off starts at the surface
        hits += wasTouching && (i <= 5) ? 0 : 1;
      }
    }
    position[axis] = target;
    if (isProbeMove) {
      throw new Error(`The probe did not touch: ${line}`);
    }
  });

  const contacts = Object.keys(variables).filter(name => name.startsWith('_'))
    .reduce((acc, name) => ({ ...acc, [name.slice(1)]: variables[name] }), {});
  return { workZero, position, hits, contacts };
};

// A block from X100 Y200 to X160 Y240, its top at Z-30
const isInBlock = ({ x, y, z }) => (x >= 100) && (x <= 160) && (y >= 200) && (y <= 240) && (z <= -30);
// A pocket of the same size in a large plate
const isInPlate = ({ x, y, z }) => (z <= -30) && !((x > 100) && (x < 160) && (y > 200) && (y < 240));
// A bore of 30 mm in a large plate, its center at X130 Y220
const isAroundBore = ({ x, y, z }) => (z <= -30) && (Math.hypot(x - 130, y - 220) >= 15);

describe('G-code', () => {
  test('Z: a fast and a slow pass, a move measured from the contact, then the work position', () => {
    const { steps } = planProbeOperation('z', createProfile(), {});

    expect(createProbeGcode(steps, GRBL_MACHINE)).toEqual({
      lines: [
        'G91',
        'G38.2 Z-15 F100',
        'G1 Z1 F500',
        'G4 P0.5',
        'G38.2 Z-2 F25',
        '%_z1=probedz',
        'G90',
        'G1 Z[(_z1 + 5).toFixed(3)] F500',
        'G10 L20 P1 Z5',
        'G90',
      ],
      stepIndexes: [0, 0, 1, 2, 3, 3, 4, 4, 5, -1],
    });
  });

  test('Z with a touch plate adds the plate to the work position of the surface', () => {
    expect(createLines('z', { workPosition: 20 }, { profile: TOUCH_PLATE })).toContain('G10 L20 P1 Z37.5');
  });

  test('sets the active work coordinate system, or another one on Grbl', () => {
    const machine = { ...GRBL_MACHINE, wcs: 'G57' };

    expect(createLines('z', {}, { machine })).toContain('G10 L20 P4 Z5');
    expect(createLines('z', {}, { machine, targetWcs: 'G55' })).toContain('G10 L20 P2 Z5');
    expect(() => createLines('z', {}, { machine: { ...machine, wcs: undefined } })).toThrow('work coordinate system');
    expect(() => createLines('z', {}, { machine: { ...machine, controllerType: 'TinyG' }, targetWcs: 'G55' }))
      .toThrow('Only the active work coordinate system');
  });

  test('only measures on request', () => {
    expect(createLines('z', { isMeasureOnly: true }).join('\n')).not.toMatch(/G10|G92/);
  });

  test('Marlin sets the work position with G92, and runs in mm in any case', () => {
    const machine = { ...GRBL_MACHINE, controllerType: 'Marlin', units: IMPERIAL_UNITS };
    const lines = createLines('edge', { side: 'left' }, { machine });

    expect(lines).toContain('G92 X-6');
    expect(lines).toContain('G4 S0.5');
    expect(lines).toContain('G38.2 X15 F100');
    expect(lines.join('\n')).not.toContain('G10');
    expect([lines[0], ...lines.slice(-2)]).toEqual(['G21', 'G20', 'G90']);
  });

  test('writes inches in G20, and puts the relative mode back', () => {
    const profile = createProfile({ searchDistance: 25.4, releaseDistance: 2.54, retractDistance: 12.7, fastFeedrate: 254, slowFeedrate: 25.4 });
    const machine = { ...GRBL_MACHINE, units: IMPERIAL_UNITS, distanceMode: 'G91' };

    expect(createLines('z', { workPosition: 12.7 }, { profile, machine })).toEqual([
      'G91',
      'G38.2 Z-1 F10',
      'G1 Z0.1 F19.685',
      'G4 P0.5',
      'G38.2 Z-0.1394 F1',
      '%_z1=probedz',
      'G90',
      'G1 Z[(_z1 + 0.5).toFixed(4)] F19.685',
      'G10 L20 P1 Z1',
      'G91',
    ]);
  });

  test.each([
    ['z', {}],
    ['edge', { side: 'left' }],
    ['corner', { corner: 'front-left', sideDistance: 10 }],
    ['corner', { corner: 'front-left', isInside: true, pocketSize: 40 }],
    ['bore', { axes: 'xy', diameter: 20 }],
  ])('has one G word per line, because Marlin runs only the first one (%s %j)', (operation, params) => {
    createLines(operation, params).forEach(line => {
      expect((line.match(/G\d/g) || []).length).toBeLessThanOrEqual(1);
    });
  });
});

describe('measures a workpiece exactly, although the axis moves on after a contact', () => {
  const profile = createProfile({ tipDiameter: 4 });
  const run = (operation, params, options) => {
    const { steps, measurements } = planProbeOperation(operation, options.profile || profile, params);
    const result = runLines(createProbeGcode(steps, GRBL_MACHINE).lines, options);
    return { ...result, results: getMeasurementResults(measurements, result.contacts) };
  };

  test('Z surface', () => {
    const { workZero, position, results } = run('z', { workPosition: 20 }, { start: { x: 130, y: 220, z: -20 }, radius: 0, isSolid: isInBlock });

    expect(workZero.z).toBeCloseTo(-50, 6);
    expect(position.z).toBeCloseTo(-25, 6);
    expect(results).toEqual([{ type: 'position', axis: 'Z', value: expect.closeTo(-30, 6), expectedValue: undefined }]);
  });

  test.each([
    ['left', { x: 90, y: 220 }, { x: 100 }, { x: 93 }],
    ['right', { x: 170, y: 220 }, { x: 160 }, { x: 167 }],
    ['front', { x: 130, y: 190 }, { y: 200 }, { y: 193 }],
    ['back', { x: 130, y: 250 }, { y: 240 }, { y: 247 }],
  ])('%s side', (side, start, expected, end) => {
    const { workZero, position, hits, results } = run('edge', { side, workPosition: 3 }, { start: { ...start, z: -35 }, radius: 2, isSolid: isInBlock });
    const [axis] = Object.keys(expected);

    expect(Object.keys(workZero)).toEqual([axis]);
    expect(workZero[axis]).toBeCloseTo(expected[axis] - 3, 6);
    expect(position[axis]).toBeCloseTo(end[axis], 6);
    expect(results[0].value).toBeCloseTo(expected[axis], 6);
    expect(hits).toBe(0);
  });

  test('a side with a touch plate and a tool', () => {
    // The plate's wall stands in front of the block
    const isSolid = (point) => isInBlock(point) || ((point.x >= 92) && (point.x <= 100) && (point.z <= -30));
    const { workZero } = run('edge', { side: 'left', toolDiameter: 6 }, {
      profile: TOUCH_PLATE, start: { x: 80, y: 220, z: -35 }, radius: 3, isSolid
    });

    expect(workZero.x).toBeCloseTo(100, 6);
  });

  test.each([
    ['front-left', { x: 90, y: 190 }, { x: 100, y: 200 }],
    ['front-right', { x: 170, y: 190 }, { x: 160, y: 200 }],
    ['back-left', { x: 90, y: 250 }, { x: 100, y: 240 }],
    ['back-right', { x: 170, y: 250 }, { x: 160, y: 240 }],
  ])('outside %s corner', (corner, start, expected) => {
    const { workZero, hits } = run('corner', { corner, sideDistance: 18, workPositionX: 1, workPositionY: -2 }, {
      start: { ...start, z: -35 }, radius: 2, isSolid: isInBlock
    });

    expect(workZero.x).toBeCloseTo(expected.x - 1, 6);
    expect(workZero.y).toBeCloseTo(expected.y + 2, 6);
    expect(hits).toBe(0);
  });

  test.each([
    ['front-left', { x: 100, y: 200 }],
    ['front-right', { x: 160, y: 200 }],
    ['back-left', { x: 100, y: 240 }],
    ['back-right', { x: 160, y: 240 }],
  ])('inside %s corner', (corner, expected) => {
    const { workZero, hits } = run('corner', { corner, isInside: true, pocketSize: 60 }, {
      start: { x: 130, y: 220, z: -35 }, radius: 2, isSolid: isInPlate
    });

    expect(workZero.x).toBeCloseTo(expected.x, 6);
    expect(workZero.y).toBeCloseTo(expected.y, 6);
    expect(hits).toBe(0);
  });

  test('center and diameter of a bore, from a start off the center', () => {
    const { workZero, position, hits, results } = run('bore', { axes: 'xy', diameter: 28 }, {
      start: { x: 125, y: 223, z: -35 }, radius: 2, isSolid: isAroundBore
    });

    expect(workZero.x).toBeCloseTo(130, 1);
    expect(workZero.y).toBeCloseTo(220, 1);
    expect(position).toMatchObject({ x: workZero.x, y: workZero.y });
    expect(results.map(({ type, axis }) => `${type} ${axis}`)).toEqual(['position X', 'position Y', 'diameter Y']);
    expect(results[2]).toMatchObject({ value: expect.closeTo(30, 1), expectedValue: 28 });
    expect(hits).toBe(0);
  });
});

test('leaves out the results of contacts that are missing', () => {
  const { measurements } = planProbeOperation('bore', createProfile(), { axes: 'xy', diameter: 20 });

  expect(getMeasurementResults(measurements, { x1: -9, x2: 9 }).map(({ type, axis }) => `${type} ${axis}`)).toEqual(['position X']);
});

test.each([
  ['unknown', {}, 'Unknown probe operation'],
  ['toString', {}, 'Unknown probe operation'],
  ['z', { workPosition: '1' }, 'workPosition'],
  ['edge', { side: 'top' }, 'side'],
  ['corner', { corner: 'front-left' }, 'sideDistance'],
  ['corner', { corner: 'front-left', isInside: true, pocketSize: 0 }, 'pocketSize'],
  ['bore', { axes: 'z', diameter: 10 }, 'axes'],
  ['bore', { axes: 'x' }, 'diameter'],
])('refuses invalid requests (%s %j)', (operation, params, message) => {
  expect(() => planProbeOperation(operation, createProfile(), params)).toThrow(message);
});

test('refuses operations the profile is not set up for, and a touch plate at a side without the tool', () => {
  expect(() => planProbeOperation('bore', TOUCH_PLATE, { axes: 'x', diameter: 10 })).toThrow('not set up');
  expect(() => planProbeOperation('edge', TOUCH_PLATE, { side: 'left' })).toThrow('toolDiameter');
});
