import constants from 'namespace-constants';

// Widget modes
export const PROBE_MODE_MANUAL = 'manual';
export const PROBE_MODE_WIZARD = 'wizard';

// Kinds of probes and probe operations, as in the server's lib/probe/profiles.js
export const PROBE_KIND_TOUCH_PLATE = 'touch-plate';
export const PROBE_KIND_3D_PROBE = '3d-probe';
export const PROBE_KIND_NEEDLE = 'needle';

export const PROBE_OPERATION_Z = 'z';
export const PROBE_OPERATION_EDGE = 'edge';
export const PROBE_OPERATION_CORNER = 'corner';
export const PROBE_OPERATION_BORE = 'bore';

// Steps and measurements of a probe operation, as in the server's lib/probe/operations.js
export const STEP_PROBE = 'probe';
export const STEP_MOVE_BY = 'moveBy';
export const STEP_MOVE_TO = 'moveTo';
export const STEP_MOVE_TO_MIDDLE = 'moveToMiddle';
export const STEP_PAUSE = 'pause';
export const STEP_SET_WORK_POSITION = 'setWorkPosition';

export const MEASUREMENT_DIAMETER = 'diameter';

// Status of a probe run, as in the server's controllers/utils/probe-sequence.js
export const PROBE_STATUS_IDLE = 'idle';
export const PROBE_STATUS_RUNNING = 'running';
export const PROBE_STATUS_STOPPING = 'stopping';
export const PROBE_STATUS_SUCCEEDED = 'succeeded';
export const PROBE_STATUS_FAILED = 'failed';
export const PROBE_STATUS_STOPPED = 'stopped';

export const {
  MODAL_NONE,
  MODAL_PREVIEW,
  MODAL_EDIT_PROFILE
} = constants('widgets/Probe', [
  'MODAL_NONE',
  'MODAL_PREVIEW',
  'MODAL_EDIT_PROFILE'
]);
