import {
  PROBE_KIND_TOUCH_PLATE,
  PROBE_OPERATION_BORE,
  PROBE_OPERATION_CORNER,
  PROBE_OPERATION_EDGE,
  PROBE_OPERATION_Z,
} from './profiles';

// An operation is planned as a list of steps, independent of the controller. gcode.js turns the steps
// into G-code, and clients show them to the user. All lengths are in mm and all feedrates in mm/min.
//
// - { type: 'probe', axis, distance, feedrate, isSlowPass, contact }: moves until the probe touches; the
//   sign of the distance is the direction. The slow pass saves the contact under the name `contact`.
// - { type: 'moveBy', axis, distance, feedrate }: a relative move
// - { type: 'moveTo', axis, contact, offset, feedrate }: moves to a position measured from a contact
// - { type: 'moveToMiddle', axis, contacts, feedrate }: moves to the middle between two contacts
// - { type: 'pause', duration }: waits, in seconds
// - { type: 'setWorkPosition', positions: [{ axis, value, surfaceValue }] }: `value` is the new work
//   position of the point the probe is at, and `surfaceValue` that of the measured surface
//
// The axis stops a little past the contact, because it has to decelerate. So after a contact, a relative
// move on the same axis is only used to back off before the next probe move on that axis. Every other
// move goes to a position measured from the contact, and the work position is set there.

export const STEP_PROBE = 'probe';
export const STEP_MOVE_BY = 'moveBy';
export const STEP_MOVE_TO = 'moveTo';
export const STEP_MOVE_TO_MIDDLE = 'moveToMiddle';
export const STEP_PAUSE = 'pause';
export const STEP_SET_WORK_POSITION = 'setWorkPosition';

export const MEASUREMENT_POSITION = 'position';
export const MEASUREMENT_DIAMETER = 'diameter';

// How much further than the release distance the slow pass looks for the surface, in mm. It gives up
// soon, so that a missed surface does not become a crash.
const SLOW_PASS_MARGIN = 1;

// `direction` is the direction the probe moves in to reach that side from outside the workpiece
const SIDES = {
  left: { axis: 'X', direction: 1 },
  right: { axis: 'X', direction: -1 },
  front: { axis: 'Y', direction: 1 },
  back: { axis: 'Y', direction: -1 },
};

const CORNERS = {
  'front-left': [SIDES.left, SIDES.front],
  'front-right': [SIDES.right, SIDES.front],
  'back-left': [SIDES.left, SIDES.back],
  'back-right': [SIDES.right, SIDES.back],
};

const BORE_AXES = {
  x: ['X'],
  y: ['Y'],
  xy: ['X', 'Y'],
};

/**
 * @brief Gets a number from the operation parameters.
 * @param params - the parameters from the client
 * @param key - the name of the parameter
 * @param min - the lowest value allowed
 * @param defaultValue - the value to use when the parameter is missing; without it, it is required
 * @return the number; throws an Error with a message for the client if it is not valid
 */
const getNumber = (params, key, { min = -Infinity, defaultValue } = {}) => {
  const value = params[key] ?? defaultValue;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) {
    const range = (min > -Infinity) ? ` of ${min} or more` : '';
    throw new Error(`The "${key}" parameter must be a number${range}`);
  }
  return value;
};

/**
 * @brief Gets one of several named choices from the operation parameters.
 * @param params - the parameters from the client
 * @param key - the name of the parameter
 * @param choices - an object whose keys are the names allowed
 * @return the value of the choice; throws an Error with a message for the client if it is not valid
 */
const getChoice = (params, key, choices) => {
  if (!Object.prototype.hasOwnProperty.call(choices, params[key])) {
    throw new Error(`The "${key}" parameter must be one of: ${Object.keys(choices).join(', ')}`);
  }
  return choices[params[key]];
};

/**
 * @brief Gets how far to look for a wall. The size of a hole or pocket is a rough guess, so a fifth of
 *   the distance is added, and at least 2 mm.
 * @param distance - the largest distance expected to the wall
 * @return the search distance
 */
const getWallSearchDistance = (distance) => distance + Math.max(2, distance * 0.2);

const moveBy = (profile, axis, distance) => ({
  type: STEP_MOVE_BY, axis, distance, feedrate: profile.travelFeedrate,
});

const moveTo = (profile, axis, contact, offset) => ({
  type: STEP_MOVE_TO, axis, contact, offset, feedrate: profile.travelFeedrate,
});

/**
 * @brief Plans a pause, in which the probe settles and releases. A controller refuses a probe move while
 *   the probe is still touching.
 * @param profile - the probe profile
 * @return the steps; none without a pause
 */
const pause = (profile) => (
  (profile.pauseDuration > 0) ? [{ type: STEP_PAUSE, duration: profile.pauseDuration }] : []
);

/**
 * @brief Plans the measurement of one surface: a fast pass to find it, and a slow pass to measure it.
 * @param profile - the probe profile
 * @param axis - the axis to move
 * @param direction - 1 or -1, the direction to the surface
 * @param searchDistance - how far to look for the surface
 * @param contact - the name to save the contact under
 * @return the steps
 */
const measureSurface = (profile, axis, direction, searchDistance, contact) => [
  { type: STEP_PROBE, axis, distance: direction * searchDistance, feedrate: profile.fastFeedrate, isSlowPass: false },
  moveBy(profile, axis, -direction * profile.releaseDistance),
  ...pause(profile),
  {
    type: STEP_PROBE,
    axis,
    distance: direction * (profile.releaseDistance + SLOW_PASS_MARGIN),
    feedrate: profile.slowFeedrate,
    isSlowPass: true,
    contact,
  },
];

/**
 * @brief Plans to set the work position, unless the client only wants to measure.
 * @param params - isMeasureOnly: true to leave the work position as it is
 * @param positions - see the setWorkPosition step
 * @return the steps
 */
const setWorkPosition = (params, positions) => (
  params.isMeasureOnly ? [] : [{ type: STEP_SET_WORK_POSITION, positions }]
);

/**
 * @brief Plans the Z measurement. The probe starts above the surface.
 * @param profile - the probe profile
 * @param params - workPosition: the work Z of the surface (default 0)
 * @return { steps, measurements }
 */
const planZ = (profile, params) => {
  const surfaceValue = getNumber(params, 'workPosition', { defaultValue: 0 });
  const plateThickness = (profile.kind === PROBE_KIND_TOUCH_PLATE) ? profile.plateThickness : 0;
  const { retractDistance } = profile;

  return {
    steps: [
      ...measureSurface(profile, 'Z', -1, profile.searchDistance, 'z1'),
      moveTo(profile, 'Z', 'z1', retractDistance),
      ...setWorkPosition(params, [{ axis: 'Z', value: surfaceValue + plateThickness + retractDistance, surfaceValue }]),
    ],
    measurements: [{ type: MEASUREMENT_POSITION, axis: 'Z', contacts: ['z1'], offset: -plateThickness }],
  };
};

/**
 * @brief Plans the measurement of one side of the workpiece. The probe starts outside, next to it.
 * @param profile - the probe profile
 * @param params - side: 'left', 'right', 'front' or 'back';
 *   workPosition: the work position of that side (default 0);
 *   toolDiameter: for a touch plate, which touches the tool
 * @return { steps, measurements }
 */
const planEdge = (profile, params) => {
  const { axis, direction } = getChoice(params, 'side', SIDES);
  const surfaceValue = getNumber(params, 'workPosition', { defaultValue: 0 });
  const isTouchPlate = (profile.kind === PROBE_KIND_TOUCH_PLATE);
  const diameter = isTouchPlate ? getNumber(params, 'toolDiameter', { min: 0 }) : profile.tipDiameter;
  const surfaceOffset = direction * ((diameter / 2) + (isTouchPlate ? profile.wallThickness : 0));
  const retractOffset = -direction * profile.retractDistance;
  const contact = `${axis.toLowerCase()}1`;

  return {
    steps: [
      ...measureSurface(profile, axis, direction, profile.searchDistance, contact),
      moveTo(profile, axis, contact, retractOffset),
      ...setWorkPosition(params, [{ axis, value: surfaceValue + retractOffset - surfaceOffset, surfaceValue }]),
    ],
    measurements: [{ type: MEASUREMENT_POSITION, axis, contacts: [contact], offset: surfaceOffset }],
  };
};

/**
 * @brief Plans the measurement of a corner in X and Y.
 *
 * Outside, the probe starts diagonally off the corner. It moves along each side before it probes it, and
 * goes back the same way, so it passes the corner in clear air. In a pocket, it starts inside.
 *
 * @param profile - the probe profile
 * @param params - corner: 'front-left', 'front-right', 'back-left' or 'back-right';
 *   isInside: true for the corner of a pocket;
 *   sideDistance: how far to move along each side before probing it (outside only);
 *   pocketSize: the approximate width of the pocket (inside only);
 *   workPositionX, workPositionY: the work position of the corner (default 0)
 * @return { steps, measurements }
 */
const planCorner = (profile, params) => {
  const isInside = Boolean(params.isInside);
  // Inside a pocket, the probe moves outward
  const [directionX, directionY] = getChoice(params, 'corner', CORNERS)
    .map(({ direction }) => (isInside ? -direction : direction));
  const surfaceValueX = getNumber(params, 'workPositionX', { defaultValue: 0 });
  const surfaceValueY = getNumber(params, 'workPositionY', { defaultValue: 0 });
  const { tipDiameter, searchDistance, retractDistance, releaseDistance } = profile;
  const tipRadius = tipDiameter / 2;
  const backOffDistance = Math.max(retractDistance, releaseDistance);

  let steps;
  let offsetX; // from the X contact to the X position at the end
  if (isInside) {
    const wallSearchDistance = getWallSearchDistance(getNumber(params, 'pocketSize', { min: 0.1 }));
    offsetX = -directionX * backOffDistance;
    steps = [
      ...measureSurface(profile, 'X', directionX, wallSearchDistance, 'x1'),
      moveTo(profile, 'X', 'x1', offsetX),
      ...pause(profile),
      ...measureSurface(profile, 'Y', directionY, wallSearchDistance, 'y1'),
    ];
  } else {
    const sideDistance = getNumber(params, 'sideDistance', { min: 0.1 });
    offsetX = directionX * sideDistance;
    steps = [
      moveBy(profile, 'Y', directionY * sideDistance),
      ...measureSurface(profile, 'X', directionX, searchDistance, 'x1'),
      moveTo(profile, 'X', 'x1', -directionX * backOffDistance),
      moveBy(profile, 'Y', -directionY * sideDistance),
      moveTo(profile, 'X', 'x1', offsetX),
      ...measureSurface(profile, 'Y', directionY, searchDistance, 'y1'),
    ];
  }

  const offsetY = -directionY * retractDistance;
  const surfaceOffsetX = directionX * tipRadius;
  const surfaceOffsetY = directionY * tipRadius;

  return {
    steps: [
      ...steps,
      moveTo(profile, 'Y', 'y1', offsetY),
      ...setWorkPosition(params, [
        { axis: 'X', value: surfaceValueX + offsetX - surfaceOffsetX, surfaceValue: surfaceValueX },
        { axis: 'Y', value: surfaceValueY + offsetY - surfaceOffsetY, surfaceValue: surfaceValueY },
      ]),
    ],
    measurements: [
      { type: MEASUREMENT_POSITION, axis: 'X', contacts: ['x1'], offset: surfaceOffsetX },
      { type: MEASUREMENT_POSITION, axis: 'Y', contacts: ['y1'], offset: surfaceOffsetY },
    ],
  };
};

/**
 * @brief Plans the measurement of the center of a bore or pocket. The probe starts anywhere inside. The
 *   middle between two opposite walls does not depend on the size of the probe tip, and in a round bore
 *   it is the center even if the probe starts off-center.
 * @param profile - the probe profile
 * @param params - axes: 'x', 'y' or 'xy';
 *   diameter: the approximate diameter;
 *   workPositionX, workPositionY: the work position of the center (default 0)
 * @return { steps, measurements }
 */
const planBore = (profile, params) => {
  const axes = getChoice(params, 'axes', BORE_AXES);
  const diameter = getNumber(params, 'diameter', { min: 0.1 });
  const surfaceValues = {
    X: getNumber(params, 'workPositionX', { defaultValue: 0 }),
    Y: getNumber(params, 'workPositionY', { defaultValue: 0 }),
  };
  const lastAxis = axes[axes.length - 1];
  const getContacts = (axis) => [`${axis.toLowerCase()}1`, `${axis.toLowerCase()}2`];

  return {
    steps: [
      ...axes.flatMap(axis => {
        const contacts = getContacts(axis);
        return [
          ...measureSurface(profile, axis, -1, getWallSearchDistance(diameter / 2), contacts[0]),
          moveBy(profile, axis, profile.releaseDistance),
          ...pause(profile),
          ...measureSurface(profile, axis, 1, getWallSearchDistance(diameter), contacts[1]),
          { type: STEP_MOVE_TO_MIDDLE, axis, contacts, feedrate: profile.travelFeedrate },
        ];
      }),
      ...setWorkPosition(params, axes.map(axis => ({
        axis, value: surfaceValues[axis], surfaceValue: surfaceValues[axis],
      }))),
    ],
    measurements: [
      ...axes.map(axis => ({ type: MEASUREMENT_POSITION, axis, contacts: getContacts(axis), offset: 0 })),
      // The first of two passes crosses the bore where the probe started, which can be off-center and
      // measures less than the diameter. The second one goes through the center.
      {
        type: MEASUREMENT_DIAMETER,
        axis: lastAxis,
        contacts: getContacts(lastAxis),
        offset: profile.tipDiameter,
        expectedValue: diameter,
      },
    ],
  };
};

const PLANNERS = {
  [PROBE_OPERATION_Z]: planZ,
  [PROBE_OPERATION_EDGE]: planEdge,
  [PROBE_OPERATION_CORNER]: planCorner,
  [PROBE_OPERATION_BORE]: planBore,
};

/**
 * @brief Plans a probe operation.
 * @param operation - the operation, one of PROBE_OPERATIONS
 * @param profile - a valid probe profile
 * @param params - the parameters of the operation; isMeasureOnly: true to leave the work position as it is
 * @return { steps, measurements }: the measurements are for getMeasurementResults(). Throws an Error with
 *   a message for the client if the request is not valid
 */
export const planProbeOperation = (operation, profile, params = {}) => {
  if (!Object.prototype.hasOwnProperty.call(PLANNERS, operation)) {
    throw new Error(`Unknown probe operation: ${operation}`);
  }

  if (!profile.operations.includes(operation)) {
    throw new Error(`The probe "${profile.name}" is not set up for this operation`);
  }

  return PLANNERS[operation](profile, { ...params });
};

/**
 * @brief Calculates the results of a probe operation from the contacts.
 * @param measurements - the measurements from planProbeOperation()
 * @param contacts - the position on its axis of each contact, by name: { x1: 12.5, ... }
 * @return a list of { type, axis, value, expectedValue }, in mm; measurements without a contact are left
 *   out. A position is in the work coordinates that were active while probing.
 */
export const getMeasurementResults = (measurements, contacts) => (
  measurements
    .filter(measurement => measurement.contacts.every(name => Number.isFinite(contacts[name])))
    .map(({ type, axis, contacts: names, offset, expectedValue }) => {
      const [first, second = first] = names.map(name => contacts[name]);
      const value = (type === MEASUREMENT_DIAMETER)
        ? Math.abs(second - first) + offset
        : ((first + second) / 2) + offset;
      return { type, axis, value, expectedValue };
    })
);
