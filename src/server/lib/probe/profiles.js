// Probe profiles describe the user's probes: what kind of probe it is, its size, how it moves and
// which operations it is used for. All lengths are in mm and all feedrates in mm/min.

export const PROBE_KIND_TOUCH_PLATE = 'touch-plate'; // a plate or block of known size, touched with the tool
export const PROBE_KIND_3D_PROBE = '3d-probe'; // a probe with a tip that trips a switch
export const PROBE_KIND_NEEDLE = 'needle'; // an insulated needle that closes a circuit; metal workpieces only

export const PROBE_KINDS = [
  PROBE_KIND_TOUCH_PLATE,
  PROBE_KIND_3D_PROBE,
  PROBE_KIND_NEEDLE,
];

export const PROBE_SWITCH_NORMALLY_OPEN = 'NO';
export const PROBE_SWITCH_NORMALLY_CLOSED = 'NC';

export const PROBE_OPERATION_Z = 'z';
export const PROBE_OPERATION_EDGE = 'edge';
export const PROBE_OPERATION_CORNER = 'corner';
export const PROBE_OPERATION_BORE = 'bore';

export const PROBE_OPERATIONS = [
  PROBE_OPERATION_Z,
  PROBE_OPERATION_EDGE,
  PROBE_OPERATION_CORNER,
  PROBE_OPERATION_BORE,
];

// The operations each kind can be used for. A touch plate touches the tool, so it does not fit into a
// bore, and it cannot stand at both sides of a corner.
const KIND_OPERATIONS = {
  [PROBE_KIND_TOUCH_PLATE]: [PROBE_OPERATION_Z, PROBE_OPERATION_EDGE],
  [PROBE_KIND_3D_PROBE]: PROBE_OPERATIONS,
  [PROBE_KIND_NEEDLE]: PROBE_OPERATIONS,
};

// The numbers of a profile: `min` and `max` are inclusive
const PROFILE_NUMBERS = {
  // Diameter of the probe tip. Not used for a touch plate: there the tool touches the plate.
  tipDiameter: { defaultValue: 2, min: 0, max: 50 },
  // Thickness of a touch plate under the tool
  plateThickness: { defaultValue: 0, min: 0, max: 200 },
  // Thickness of the touch plate's wall between the tool and the side of the workpiece
  wallThickness: { defaultValue: 0, min: 0, max: 200 },
  // How far the fast pass moves before it gives up
  searchDistance: { defaultValue: 15, min: 0.1, max: 500 },
  // How far the probe backs off between the fast and the slow pass. It must release the probe.
  releaseDistance: { defaultValue: 1, min: 0.05, max: 50 },
  // Time in seconds for the probe to settle after it has backed off
  pauseDuration: { defaultValue: 0.5, min: 0, max: 10 },
  // Distance to the surface after the measurement
  retractDistance: { defaultValue: 5, min: 0, max: 200 },
  fastFeedrate: { defaultValue: 100, min: 1, max: 5000 },
  slowFeedrate: { defaultValue: 25, min: 1, max: 5000 },
  // All moves that do not probe
  travelFeedrate: { defaultValue: 500, min: 1, max: 20000 },
};

/**
 * @brief Checks probe profile data from a client and fills in the defaults.
 * @param data - the profile data, without its ID
 * @return { profile } with every field set, or { error } with a message that names the invalid field
 */
export const validateProbeProfile = (data) => {
  const {
    name,
    kind,
    switchType = PROBE_SWITCH_NORMALLY_OPEN,
    operations = [PROBE_OPERATION_Z],
    isTestRequired = false,
  } = { ...data };

  if (typeof name !== 'string' || name.trim().length === 0) {
    return { error: 'The "name" parameter must not be empty' };
  }

  if (!PROBE_KINDS.includes(kind)) {
    return { error: `The "kind" parameter must be one of: ${PROBE_KINDS.join(', ')}` };
  }

  if (![PROBE_SWITCH_NORMALLY_OPEN, PROBE_SWITCH_NORMALLY_CLOSED].includes(switchType)) {
    return { error: 'The "switchType" parameter must be NO or NC' };
  }

  const isOperationList = Array.isArray(operations) && operations.length > 0 &&
    operations.every(operation => KIND_OPERATIONS[kind].includes(operation));
  if (!isOperationList) {
    return { error: `The "operations" parameter must list at least one of: ${KIND_OPERATIONS[kind].join(', ')}` };
  }

  if (typeof isTestRequired !== 'boolean') {
    return { error: 'The "isTestRequired" parameter must be true or false' };
  }

  const profile = {
    name: name.trim(),
    kind,
    switchType,
    // One entry per operation, in the order the operations are offered
    operations: PROBE_OPERATIONS.filter(operation => operations.includes(operation)),
    // Whether the user must touch the probe by hand before each run
    isTestRequired,
  };

  for (const [key, { defaultValue, min, max }] of Object.entries(PROFILE_NUMBERS)) {
    const value = data[key] ?? defaultValue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      return { error: `The "${key}" parameter must be a number from ${min} to ${max}` };
    }
    profile[key] = value;
  }

  if (profile.slowFeedrate > profile.fastFeedrate) {
    return { error: 'The "slowFeedrate" parameter must not be higher than "fastFeedrate"' };
  }

  return { profile };
};
