/* eslint-env jest */
import { validateProbeProfile } from '../../../../server/lib/probe/profiles';
import { getMeasurementResults, planProbeOperation } from '../../../../server/lib/probe/operations';
import { parseLength } from '../LengthInput';
import { createProbeDiagram } from '../probeDiagram';
import {
  DEFAULT_PARAMS,
  KIND_OPERATIONS,
  createProfile,
  getOperationParams,
  getResultRows,
  getStepDescription,
  getWarnings
} from '../wizard';

jest.mock('app/lib/i18n', () => ({
  _: (text, values = {}) => text.replace(/{{(\w+)}}/g, (_match, name) => values[name])
}));

const KINDS = ['touch-plate', '3d-probe', 'needle'];

test.each(KINDS)('the server accepts a new %s profile and every operation with the default parameters', (kind) => {
  const { profile, error } = validateProbeProfile({ ...createProfile(kind), name: 'Test' });

  expect(error).toBeUndefined();
  profile.operations.forEach(operation => {
    const params = getOperationParams(operation, profile, DEFAULT_PARAMS);
    expect(planProbeOperation(operation, profile, params).steps.length).toBeGreaterThan(0);
  });
});

test('unfinished numbers block only the operations that use them', () => {
  const profile = createProfile('3d-probe');
  const params = { ...DEFAULT_PARAMS, sideDistance: null };

  expect(getOperationParams('corner', profile, params)).toBeNull();
  expect(getOperationParams('corner', profile, { ...params, isInside: true })).not.toBeNull();
  expect(getOperationParams('edge', profile, params)).toEqual({ side: 'left', workPosition: 0, isMeasureOnly: false });
});

test('asks for the tool diameter with a touch plate only', () => {
  expect(getOperationParams('edge', createProfile('touch-plate'), DEFAULT_PARAMS)).toHaveProperty('toolDiameter');
  expect(getOperationParams('edge', createProfile('3d-probe'), DEFAULT_PARAMS)).not.toHaveProperty('toolDiameter');
});

test('warns that a Z position measured with a probe does not fit the tool', () => {
  expect(getWarnings('z', createProfile('3d-probe'))).toHaveLength(1);
  expect(getWarnings('z', createProfile('touch-plate'))).toHaveLength(0);
  expect(getWarnings('edge', createProfile('3d-probe'))).toHaveLength(0);
});

test.each([
  ['12.5', 'mm', 12.5],
  ['1', 'in', 25.4],
  ['-3', 'mm', -3],
  ['', 'mm', null],
  ['-', 'mm', null]
])('reads "%s" in %s', (text, units, expected) => {
  expect(parseLength(text, units)).toBe(expected);
});

test('describes every step of a corner, in both units', () => {
  const profile = createProfile('3d-probe');
  const params = getOperationParams('corner', profile, { ...DEFAULT_PARAMS, workPositionX: 25.4 });
  const { steps } = planProbeOperation('corner', profile, params);
  const describeSteps = (units) => steps.map(step => getStepDescription(step, { units, wcs: 'G55' }));

  expect(describeSteps('mm')).toEqual([
    'Move Y+ by 10 mm',
    'Probe X+ up to 15 mm, at 100 mm/min',
    'Move X− by 1.5 mm',
    'Wait 0.5 s',
    'Probe X+ again slowly, at 25 mm/min',
    'Move X to 5 mm from the contact',
    'Move Y− by 10 mm',
    'Move X to 10 mm from the contact',
    'Probe Y+ up to 15 mm, at 100 mm/min',
    'Move Y− by 1.5 mm',
    'Wait 0.5 s',
    'Probe Y+ again slowly, at 25 mm/min',
    'Move Y to 5 mm from the contact',
    'Set G55: the measured position becomes X25.4 Y0'
  ]);
  expect(describeSteps('in')[1]).toBe('Probe X+ up to 0.5906 in, at 3.94 in/min');
  expect(describeSteps('in')[13]).toBe('Set G55: the measured position becomes X1 Y0');
});

test('describes the results, with the new position and the difference to the expected diameter', () => {
  const profile = createProfile('3d-probe');
  const createRun = (params) => {
    const { steps, measurements } = planProbeOperation('bore', profile, params);
    return {
      request: { operation: 'bore', params },
      steps,
      wcs: 'G54',
      results: getMeasurementResults(measurements, { x1: 10, x2: 27.9 })
    };
  };

  expect(getResultRows(createRun({ axes: 'x', diameter: 20 }), 'mm')).toEqual([
    { name: 'Center X', value: '18.950 mm', note: 'now G54 X0' },
    { name: 'Diameter', value: '19.900 mm', note: '−0.100 mm' }
  ]);
  expect(getResultRows(createRun({ axes: 'x', diameter: 20, isMeasureOnly: true }), 'mm')[0].note).toBe('');
});

describe('diagram', () => {
  const profile = createProfile('3d-probe');
  const draw = (operation, params) => createProbeDiagram(operation, profile, { ...DEFAULT_PARAMS, ...params });
  const getArrows = (shapes) => shapes.filter(({ type }) => type === 'arrow');
  const VARIANTS = [
    ['z', {}],
    ...['left', 'right', 'front', 'back'].map(side => ['edge', { side }]),
    ...['front-left', 'front-right', 'back-left', 'back-right'].flatMap(corner => (
      [true, false].map(isInside => ['corner', { corner, isInside }])
    )),
    ...['x', 'y', 'xy'].map(axes => ['bore', { axes }])
  ];

  // The arrows must show what the server does
  test.each(VARIANTS)('has one arrow per touch, in the direction and order of the sequence (%s %j)', (operation, params) => {
    const allParams = getOperationParams(operation, profile, { ...DEFAULT_PARAMS, ...params });
    const slowPasses = planProbeOperation(operation, profile, allParams).steps.filter(({ isSlowPass }) => isSlowPass);
    const arrows = getArrows(draw(operation, params));

    expect(arrows.map(({ touchIndex }) => touchIndex)).toEqual(slowPasses.map((_step, index) => index));
    arrows.forEach(({ from, to }, index) => {
      const { axis, distance } = slowPasses[index];
      const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
      // Y+ is up, and Z- is down in the view from the front
      const direction = { X: [Math.sign(distance), 0], Y: [0, -Math.sign(distance)], Z: [0, -Math.sign(distance)] }[axis];
      expect([Math.sign(Math.round(dx)), Math.sign(Math.round(dy))].map(Math.abs)).toEqual(direction.map(Math.abs));
      expect((dx * direction[0]) + (dy * direction[1])).toBeGreaterThan(0);
    });
  });

  test.each(VARIANTS)('stays inside its box (%s %j)', (operation, params) => {
    draw(operation, params).flatMap(shape => ({
      rect: [[shape.x, shape.y], [shape.x + shape.width, shape.y + shape.height]],
      circle: [[shape.cx - shape.r, shape.cy - shape.r], [shape.cx + shape.r, shape.cy + shape.r]],
      line: shape.points,
      arrow: [shape.from, shape.to],
      text: [[shape.x, shape.y]]
    }[shape.type])).forEach(([x, y]) => {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(240);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(180);
    });
  });

  test('labels the new work position only when the run sets it', () => {
    const hasPosition = (shapes) => shapes.some(({ label }) => label && label.name === 'workPosition');

    expect(hasPosition(draw('edge', { isMeasureOnly: false }))).toBe(true);
    expect(hasPosition(draw('edge', { isMeasureOnly: true }))).toBe(false);
  });
});

test('offers the same operations for each kind of probe as the server', () => {
  Object.keys(KIND_OPERATIONS).forEach(kind => {
    const isAccepted = (operation) => !validateProbeProfile({ name: 'Test', kind, operations: [operation] }).error;
    expect(['z', 'edge', 'corner', 'bore'].filter(isAccepted)).toEqual(KIND_OPERATIONS[kind]);
  });
});
