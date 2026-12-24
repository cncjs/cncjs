/* eslint-env jest */
import { validateProbeProfile } from '../../../../server/lib/probe/profiles';
import { getMeasurementResults, planProbeOperation } from '../../../../server/lib/probe/operations';
import { parseLength } from '../LengthInput';
import { createProbeDiagram } from '../diagramShapes';
import {
  DEFAULT_PARAMS,
  KIND_OPERATIONS,
  createProfile,
  getOperationParams,
  getResultRows,
  getStepDescription,
  getWorkPositionFields,
  getWorkPositions,
  getWarnings
} from '../wizardHelpers';

jest.mock('app/components/Tooltip', () => ({ Infotip: 'Infotip' }));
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
  const params = getOperationParams('corner', profile, { ...DEFAULT_PARAMS, zeroOffsetX: -25.4 });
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
    'Set G55: measured position = X25.4 Y0'
  ]);
  expect(describeSteps('in')[1]).toBe('Probe X+ up to 0.5906 in, at 3.94 in/min');
  expect(describeSteps('in')[13]).toBe('Set G55: measured position = X1 Y0');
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
  const draw = (operation, params) => {
    const allParams = { ...DEFAULT_PARAMS, ...params };
    return createProbeDiagram(operation, profile, { ...allParams, ...getWorkPositions(operation, allParams) });
  };
  const getArrows = (shapes) => shapes.filter(({ type }) => type === 'arrow');
  const getOffsets = (zeroOffset) => ({ zeroOffset, zeroOffsetX: zeroOffset, zeroOffsetY: zeroOffset });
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
    [0, 10, -10].flatMap(offset => draw(operation, { ...params, ...getOffsets(offset) })).flatMap(shape => ({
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

  test.each([
    // The corner is at 50,140 in the front left and 190,40 in the back right; the stock is between them
    ['front-left', 10, [1, -1]],
    ['front-left', -10, [-1, 1]],
    ['back-right', 10, [-1, 1]]
  ])('marks the zero point on its side of the corner (%s, %d)', (corner, offset, [signX, signY]) => {
    const [cornerX, cornerY] = (corner === 'front-left') ? [50, 140] : [190, 40];
    const { cx, cy } = draw('corner', { corner, ...getOffsets(offset) }).find(({ type, role }) => type === 'circle' && role === 'cross');

    expect([Math.sign(cx - cornerX), Math.sign(cy - cornerY)]).toEqual([signX, signY]);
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

test.each([
  // operation, params, the offsets typed, the work position of the surface
  ['z', {}, [20], { Z: 20 }],
  ['edge', { side: 'left' }, [50], { X: -50 }],
  ['edge', { side: 'back' }, [30], { Y: 30 }],
  // Zero in the middle of a 100 x 60 stock
  ['corner', { corner: 'front-left' }, [50, 30], { X: -50, Y: -30 }],
  ['corner', { corner: 'back-right' }, [50, 30], { X: 50, Y: 30 }],
  // Zero at the front left corner of the stock, for a pocket from 20 to 80
  ['corner', { corner: 'front-left', isInside: true }, [20, 20], { X: 20, Y: 20 }],
  ['corner', { corner: 'back-right', isInside: true }, [-80, -80], { X: 80, Y: 80 }],
  ['bore', { axes: 'y' }, [-5], { Y: -5 }]
])('an offset sets the work position on the correct side of the zero point (%s %j)', (operation, params, values, expected) => {
  const profile = createProfile('3d-probe');
  const allParams = { ...DEFAULT_PARAMS, ...params };
  const fields = getWorkPositionFields(operation, allParams);
  const typedParams = fields.reduce((acc, { key }, index) => ({ ...acc, [key]: values[index] }), allParams);

  const { steps } = planProbeOperation(operation, profile, getOperationParams(operation, profile, typedParams));
  const { positions } = steps[steps.length - 1];

  expect(fields.map(({ axis }) => axis)).toEqual(Object.keys(expected));
  expect(Object.fromEntries(positions.map(({ axis, surfaceValue }) => [axis, surfaceValue]))).toEqual(expected);
});

test('sends no request while an offset is not a number', () => {
  const profile = createProfile('3d-probe');

  expect(getOperationParams('corner', profile, { ...DEFAULT_PARAMS, zeroOffsetY: null })).toBeNull();
});
