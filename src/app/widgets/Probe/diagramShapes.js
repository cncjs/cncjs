// The picture of a probe operation: the workpiece, the surfaces to measure, where the probe starts, its
// moves and touches in order, and what the new work position is.
//
// createProbeDiagram() returns shapes in a box of 240 x 180, and ProbeDiagram.jsx draws them. Sides,
// corners and bores are seen from above, with the back of the machine at the top (Y+ is up). A Z surface
// is seen from the front.
//
// Shapes:
// - { type: 'rect', role, x, y, width, height }
// - { type: 'circle', role, cx, cy, r }
// - { type: 'line', role, points: [[x, y], ...] }
// - { type: 'arrow', role, from: [x, y], to: [x, y], touchIndex }: a touch; the index counts them from 0
//   in the order they run
// - { type: 'text', role, x, y, anchor, label }: `label` is { name, ... } for ProbeDiagram.jsx to write
//
// The drawings and their order of moves come from cncjs-shopfloor-tablet.

import {
  PROBE_KIND_TOUCH_PLATE,
  PROBE_OPERATION_BORE,
  PROBE_OPERATION_CORNER,
  PROBE_OPERATION_EDGE,
  PROBE_OPERATION_Z
} from './constants';
import { getProbeDirections } from './wizardHelpers';

export const DIAGRAM_WIDTH = 240;
export const DIAGRAM_HEIGHT = 180;

// The workpiece seen from above, and its middle, around which the drawings are mirrored
const WORKPIECE = { x: 50, y: 40, width: 140, height: 100 };
const MIDDLE_X = WORKPIECE.x + (WORKPIECE.width / 2);
const MIDDLE_Y = WORKPIECE.y + (WORKPIECE.height / 2);
const LEFT = WORKPIECE.x;
const FRONT = WORKPIECE.y + WORKPIECE.height;

const rect = (role, x, y, width, height) => ({ type: 'rect', role, x, y, width, height });
const circle = (role, cx, cy, r) => ({ type: 'circle', role, cx, cy, r });
const line = (role, points) => ({ type: 'line', role, points });
const arrow = (from, to, touchIndex) => ({ type: 'arrow', role: 'touch', from, to, touchIndex });
const text = (x, y, label, { role = 'label', anchor = 'middle' } = {}) => ({ type: 'text', role, x, y, anchor, label });

const drawWorkpiece = () => rect('workpiece', WORKPIECE.x, WORKPIECE.y, WORKPIECE.width, WORKPIECE.height);
const drawProbe = (cx, cy) => circle('probe', cx, cy, 6);

/**
 * @brief Labels the work position a run sets, e.g. "X0 Y0".
 * @param params - the operation parameters
 * @param values - the work position by axis, in mm
 * @param x, y, anchor - where the label is
 * @return the shapes; none if the run only measures
 */
const drawWorkPosition = (params, values, x, y, anchor = 'start') => (
  params.isMeasureOnly ? [] : [text(x, y, { name: 'workPosition', values }, { role: 'work-position', anchor })]
);

/**
 * @brief Finds out on which side of a surface the zero point is.
 * @param direction - the direction in which the surface is probed: 1 or -1
 * @param workPosition - the work position of the surface
 * @return 1 if the zero point is further in the probe direction, -1 if it is in the opposite direction, 0 if
 *   it is on the surface or unknown
 */
const getZeroSide = (direction, workPosition) => Math.sign(-direction * workPosition) || 0;

/**
 * @brief Marks a point with a cross.
 * @param x, y - the point
 * @return the shapes
 */
const drawCross = (x, y) => [
  line('cross', [[x - 8, y], [x + 8, y]]),
  line('cross', [[x, y - 8], [x, y + 8]])
];

/**
 * @brief Moves the points of shapes.
 * @param shapes - the shapes
 * @param mapPoint - gets [x, y] and returns the new point
 * @return the new shapes; texts keep their size and direction
 */
const mapShapes = (shapes, mapPoint) => shapes.map(shape => {
  if (shape.type === 'rect') {
    const [x1, y1] = mapPoint([shape.x, shape.y]);
    const [x2, y2] = mapPoint([shape.x + shape.width, shape.y + shape.height]);
    return { ...shape, x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
  }
  if (shape.type === 'circle') {
    const [cx, cy] = mapPoint([shape.cx, shape.cy]);
    return { ...shape, cx, cy };
  }
  if (shape.type === 'line') {
    return { ...shape, points: shape.points.map(mapPoint) };
  }
  if (shape.type === 'arrow') {
    return { ...shape, from: mapPoint(shape.from), to: mapPoint(shape.to) };
  }
  return shape;
});

/**
 * @brief Mirrors a drawing made for the front left.
 * @param shapes - the shapes
 * @param isRight - true to mirror left and right
 * @param isBack - true to mirror front and back
 * @return the new shapes
 */
const mirrorShapes = (shapes, { isRight, isBack }) => {
  const mirrorX = (x) => (isRight ? (2 * MIDDLE_X) - x : x);
  const mirrorY = (y) => (isBack ? (2 * MIDDLE_Y) - y : y);
  const oppositeAnchors = { start: 'end', middle: 'middle', end: 'start' };

  return mapShapes(shapes, ([x, y]) => [mirrorX(x), mirrorY(y)]).map(shape => {
    if (shape.type !== 'text') {
      return shape;
    }
    return {
      ...shape,
      x: mirrorX(shape.x),
      // A text stands on its y, so the mirrored text needs its height added
      y: isBack ? mirrorY(shape.y) + 8 : shape.y,
      anchor: isRight ? oppositeAnchors[shape.anchor] : shape.anchor
    };
  });
};

const drawZ = (profile, params) => {
  const surfaceY = 120;
  const plateHeight = 14;
  const isTouchPlate = (profile.kind === PROBE_KIND_TOUCH_PLATE);
  const touchY = isTouchPlate ? surfaceY - plateHeight : surfaceY;
  const zeroSide = getZeroSide(getProbeDirections(PROBE_OPERATION_Z, params).Z, params.workPosition);
  const zeroY = { '-1': 96, '0': surfaceY, '1': 160 }[zeroSide];

  return [
    rect('workpiece', 30, surfaceY, 180, 44),
    text(120, 152, { name: 'workpiece' }),
    ...(isTouchPlate ? [
      rect('plate', 96, touchY, 48, plateHeight),
      text(150, surfaceY - 3, { name: 'plate', length: profile.plateThickness }, { anchor: 'start' })
    ] : []),
    // The tool above the plate, or the probe with its tip
    rect('tool', 113, 8, 14, 44),
    ...(isTouchPlate ? [
      line('tool', [[113, 52], [120, 62], [127, 52]])
    ] : [
      line('tool', [[120, 52], [120, 62]]),
      circle('probe', 120, 66, 4)
    ]),
    arrow([138, 60], [138, touchY - 2], 0),
    ...(params.isMeasureOnly ? [] : [line('work-position', [[22, zeroY], [218, zeroY]])]),
    ...(zeroSide ? drawWorkPosition(params, { Z: 0 }, 200, zeroY - 4, 'end') : []),
    ...drawWorkPosition(params, { Z: params.workPosition }, 26, surfaceY - 5)
  ];
};

const drawEdge = (profile, params) => {
  const { side, workPosition } = params;
  const isTouchPlate = (profile.kind === PROBE_KIND_TOUCH_PLATE);
  const wallWidth = isTouchPlate ? 10 : 0;
  const isAlongX = ['left', 'right'].includes(side);
  const [direction] = Object.values(getProbeDirections(PROBE_OPERATION_EDGE, params));
  const zeroSide = getZeroSide(direction, workPosition);

  // Drawn at the left side. For the front, x becomes the distance below the front.
  const toFront = ([x, y]) => [MIDDLE_X + (y - MIDDLE_Y), FRONT + (LEFT - x)];
  const touchX = LEFT - wallWidth;
  const moving = [
    ...(isTouchPlate ? [rect('plate', touchX, MIDDLE_Y - 18, wallWidth, 36)] : []),
    arrow([touchX - 14, MIDDLE_Y], [touchX - 3, MIDDLE_Y], 0),
    drawProbe(touchX - 22, MIDDLE_Y)
  ];
  const zeroX = LEFT + ((zeroSide > 0) ? 112 : -38);
  const zeroY = FRONT - ((zeroSide > 0) ? 75 : -36);
  const hasZeroLine = !params.isMeasureOnly && (zeroSide !== 0);

  const shapes = isAlongX ? [
    drawWorkpiece(),
    line('surface', [[LEFT, WORKPIECE.y], [LEFT, FRONT]]),
    ...moving,
    ...drawWorkPosition(params, { X: workPosition }, LEFT + 4, WORKPIECE.y - 6),
    ...(hasZeroLine ? [
      line('work-position', [[zeroX, WORKPIECE.y - 6], [zeroX, FRONT + 6]]),
      ...drawWorkPosition(params, { X: 0 }, zeroX, WORKPIECE.y - 10, 'middle')
    ] : [])
  ] : [
    drawWorkpiece(),
    line('surface', [[LEFT, FRONT], [LEFT + WORKPIECE.width, FRONT]]),
    ...mapShapes(moving, toFront),
    ...drawWorkPosition(params, { Y: workPosition }, LEFT + WORKPIECE.width + 4, FRONT - 4),
    ...(hasZeroLine ? [
      line('work-position', [[LEFT - 6, zeroY], [LEFT + WORKPIECE.width + 6, zeroY]]),
      ...drawWorkPosition(params, { Y: 0 }, LEFT + WORKPIECE.width + 10, zeroY + 4)
    ] : [])
  ];

  return [
    ...mirrorShapes(shapes, { isRight: side === 'right', isBack: side === 'back' }),
    text(MIDDLE_X, MIDDLE_Y + 4, { name: 'workpiece' })
  ];
};

/**
 * @brief Marks the zero point of a corner operation, if it is not the corner itself. Its place only shows the
 *   direction, not the distance.
 * @param params - the operation parameters
 * @param sides - where the zero point is, from getZeroSide(): { X, Y }
 * @param corner - [x, y] of the corner
 * @param distances - the distances to draw in the probe direction and against it: { along: [x, y], against: [x, y] }
 * @return the shapes
 */
const drawZeroPoint = (params, sides, [cornerX, cornerY], { along, against }) => {
  if (params.isMeasureOnly || (sides.X === 0 && sides.Y === 0)) {
    return [];
  }
  const getDistance = (side, index) => ({ '-1': against[index], '0': 0, '1': along[index] }[side]);
  const [x, y] = [cornerX + getDistance(sides.X, 0), cornerY + getDistance(sides.Y, 1)];
  return [...drawCross(x, y), circle('cross', x, y, 5)];
};

const drawOutsideCorner = (params, values, zeroSides) => {
  const start = [LEFT - 22, FRONT + 22];
  const besideX = [start[0], FRONT - 20];
  const besideY = [LEFT + 20, start[1]];

  return [
    drawWorkpiece(),
    text(MIDDLE_X, MIDDLE_Y + 4, { name: 'workpiece' }),
    line('surface', [[LEFT, FRONT - 40], [LEFT, FRONT], [LEFT + 40, FRONT]]),
    line('move', [start, besideX]),
    arrow(besideX, [LEFT - 2, besideX[1]], 0),
    line('move', [start, besideY]),
    text(start[0] + 12, start[1] + 14, { name: 'sideDistance', length: params.sideDistance }, { anchor: 'start' }),
    arrow(besideY, [besideY[0], FRONT + 2], 1),
    drawProbe(...start),
    ...drawWorkPosition(params, values, LEFT + 6, FRONT - 6),
    ...drawZeroPoint(params, zeroSides, [LEFT, FRONT], { along: [104, -74], against: [-12, 12] })
  ];
};

const drawInsideCorner = (params, values, zeroSides) => {
  const pocket = { x: 72, y: 56, width: 96, height: 68 };
  const pocketFront = pocket.y + pocket.height;
  const [probeX, probeY] = [pocket.x + 26, pocketFront - 26];

  return [
    drawWorkpiece(),
    rect('pocket', pocket.x, pocket.y, pocket.width, pocket.height),
    text(MIDDLE_X, pocket.y + 22, { name: 'pocket', length: params.pocketSize }),
    line('surface', [[pocket.x, pocketFront - 36], [pocket.x, pocketFront], [pocket.x + 36, pocketFront]]),
    arrow([probeX - 8, probeY], [pocket.x + 3, probeY], 0),
    arrow([probeX, probeY + 8], [probeX, pocketFront - 3], 1),
    drawProbe(probeX, probeY),
    ...drawWorkPosition(params, values, pocket.x + 40, pocketFront + 12),
    ...drawZeroPoint(params, zeroSides, [pocket.x, pocketFront], { along: [-12, 8], against: [82, -30] })
  ];
};

const drawCorner = (profile, params) => {
  const values = { X: params.workPositionX, Y: params.workPositionY };
  const directions = getProbeDirections(PROBE_OPERATION_CORNER, params);
  const zeroSides = {
    X: getZeroSide(directions.X, values.X),
    Y: getZeroSide(directions.Y, values.Y)
  };
  const shapes = params.isInside
    ? drawInsideCorner(params, values, zeroSides)
    : drawOutsideCorner(params, values, zeroSides);

  return mirrorShapes(shapes, {
    isRight: params.corner.endsWith('right'),
    isBack: params.corner.startsWith('back')
  });
};

const drawBore = (profile, params) => {
  const radius = 34;
  const hasX = params.axes.includes('x');
  const hasY = params.axes.includes('y');
  // The probe may start anywhere inside. Once X is measured, it is in the middle in X.
  const [probeX, probeY] = [MIDDLE_X - 12, MIDDLE_Y + 10];
  const crossX = hasX ? MIDDLE_X : probeX;
  const halfChordX = Math.sqrt((radius ** 2) - ((probeY - MIDDLE_Y) ** 2)) - 2;
  const halfChordY = Math.sqrt((radius ** 2) - ((crossX - MIDDLE_X) ** 2)) - 2;
  const firstTouchY = hasX ? 2 : 0;

  return [
    drawWorkpiece(),
    circle('pocket', MIDDLE_X, MIDDLE_Y, radius),
    ...drawCross(MIDDLE_X, MIDDLE_Y),
    ...(hasX ? [
      arrow([probeX - 7, probeY], [MIDDLE_X - halfChordX, probeY], 0),
      arrow([probeX + 7, probeY], [MIDDLE_X + halfChordX, probeY], 1)
    ] : []),
    ...(hasY ? [
      arrow([crossX, probeY + 7], [crossX, MIDDLE_Y + halfChordY], firstTouchY),
      arrow([crossX, probeY - 7], [crossX, MIDDLE_Y - halfChordY], firstTouchY + 1)
    ] : []),
    drawProbe(probeX, probeY),
    ...drawWorkPosition(params, {
      ...(hasX && { X: params.workPositionX }),
      ...(hasY && { Y: params.workPositionY })
    }, MIDDLE_X, WORKPIECE.y + 14, 'middle'),
    text(MIDDLE_X, FRONT - 6, { name: 'bore', length: params.diameter })
  ];
};

/**
 * @brief Draws a probe operation.
 * @param operation - the operation
 * @param profile - the probe profile
 * @param params - the operation parameters
 * @return the shapes, the first one at the bottom
 */
export const createProbeDiagram = (operation, profile, params) => ({
  [PROBE_OPERATION_Z]: drawZ,
  [PROBE_OPERATION_EDGE]: drawEdge,
  [PROBE_OPERATION_CORNER]: drawCorner,
  [PROBE_OPERATION_BORE]: drawBore
}[operation](profile, params));

/**
 * @brief Calculates the head of an arrow.
 * @param from - [x, y] where the arrow starts
 * @param to - [x, y] where it points
 * @return the three corners of the head
 */
export const getArrowHead = ([x1, y1], [x2, y2]) => {
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [unitX, unitY] = [(x2 - x1) / length, (y2 - y1) / length];
  const headLength = 6;
  const halfWidth = 3.6;
  const [baseX, baseY] = [x2 - (unitX * headLength), y2 - (unitY * headLength)];

  return [
    [x2, y2],
    [baseX - (unitY * halfWidth), baseY + (unitX * halfWidth)],
    [baseX + (unitY * halfWidth), baseY - (unitX * halfWidth)]
  ];
};
