import _ from 'lodash';
import logger from '../../../lib/logger';
import { WORKFLOW_STATE_IDLE } from '../../../lib/Workflow';
import { toWireError } from '../../utils/wire-error';
import { GRBL_ACTIVE_STATE_IDLE, GRBL_ACTIVE_STATE_JOG } from '../constants';
import { machinePositionMm, roomFrom } from '../helpers/jogEnvelope';
import { MIN_MOVE_MM } from '../helpers/jogGuard';

const log = logger('controller:Grbl');
const noop = _.noop;

const MM_PER_INCH = 25.4;
/** Distance of one continuous jog when Grbl has no envelope (no homing, no soft limits). */
export const JOG_MAX_DISTANCE_MM = 1000;
const MAX_FEEDRATE_MM_PER_MIN = 100000;
const AXES = ['x', 'y', 'z'];

const fail = (callback, code, message) => {
  log.warn(`${code}: ${message}`);
  callback(toWireError({ code, message }));
};

// The acknowledgement is the last argument when it is a function.
const splitCallback = (args) => {
  const last = args[args.length - 1];
  return typeof last === 'function' ? [args.slice(0, -1), last] : [args, noop];
};

/**
 * Validates `jog:start` parameters. Returns `{directions, feedMmPerMin}` or `{error}`.
 * `directions` is a list of `[axis, -1|1]`, zero entries dropped.
 */
export const parseJogParams = (params) => {
  const { axes, feedrate, units = 'mm' } = { ...params };
  if (!_.isPlainObject(axes)) {
    return { error: 'axes must be an object like {x: 1}' };
  }
  const directions = [];
  const keys = Object.keys(axes);
  for (let i = 0; i < keys.length; i++) {
    const axis = keys[i];
    const direction = axes[axis];
    if (!AXES.includes(axis) || ![-1, 0, 1].includes(direction)) {
      return { error: `invalid axis entry ${JSON.stringify(axis)}: ${JSON.stringify(direction)}` };
    }
    if (direction !== 0) {
      directions.push([axis, direction]);
    }
  }
  if (directions.length === 0) {
    return { error: 'no axis to move' };
  }
  if (units !== 'mm' && units !== 'in') {
    return { error: 'units must be "mm" or "in"' };
  }
  const feedMmPerMin = units === 'in' ? feedrate * MM_PER_INCH : feedrate;
  if (typeof feedrate !== 'number' || !(feedMmPerMin > 0) || feedMmPerMin > MAX_FEEDRATE_MM_PER_MIN) {
    return { error: 'feedrate must be a positive number' };
  }
  return { directions, feedMmPerMin };
};

/**
 * What a continuous jog may do: the room per axis is read once, from the machine position at the start,
 * so the sign of machine space stays fixed for the whole jog. `room` is the distance every moving axis may
 * travel (mm), at most JOG_MAX_DISTANCE_MM. Returns `{error}` when the position is unknown, `null` at a limit.
 */
export const planJog = (ctrl, directions, feedMmPerMin) => {
  const startMm = {};
  let room = JOG_MAX_DISTANCE_MM;
  for (let i = 0; i < directions.length; i++) {
    const [axis, direction] = directions[i];
    const position = machinePositionMm(ctrl, axis);
    if (position === null) {
      return { error: `The position of axis ${axis.toUpperCase()} is unknown` };
    }
    startMm[axis] = position;
    room = Math.min(room, roomFrom(ctrl, axis, direction, position));
  }
  if (!(room >= MIN_MOVE_MM)) {
    return null;
  }
  return { directions, feedMmPerMin, startMm, room };
};

// Handlers have the signature `(ctrl, args, cmd, origin)`, see `./index.js`.
export default {
  // Dead-man jog (PLAN 5C.1, B17). `jog:start {axes, feedrate, units?}`, ack `(err, {id})`.
  'jog:start': (ctrl, args, cmd, origin) => {
    const [[params], callback] = splitCallback(args);
    const socketId = origin && origin.socket ? origin.socket.id : null;
    if (socketId === null) {
      fail(callback, 'ERR_JOG_NOT_ALLOWED', 'jog:start needs a client socket');
      return;
    }

    const parsed = parseJogParams(params);
    if (parsed.error) {
      fail(callback, 'ERR_JOG_INVALID', parsed.error);
      return;
    }

    const activeState = _.get(ctrl.state, 'status.activeState', '');
    const stateAllowsJog = activeState === GRBL_ACTIVE_STATE_IDLE || activeState === GRBL_ACTIVE_STATE_JOG;
    if (ctrl.workflow.state !== WORKFLOW_STATE_IDLE || !stateAllowsJog) {
      fail(callback, 'ERR_JOG_NOT_ALLOWED', `Jogging is not allowed (state "${activeState || 'unknown'}", workflow "${ctrl.workflow.state}")`);
      return;
    }

    const { jog } = ctrl;
    if (jog.isActive()) {
      // The old session is stopped; the new one waits for the stop to complete (the client presses again)
      jog.cancel('replaced');
    }
    if (jog.isStopping()) {
      fail(callback, 'ERR_JOG_STOPPING', 'The previous jog is still stopping');
      return;
    }
    if (ctrl.feeder.isPending() || ctrl.feeder.size() > 0) {
      fail(callback, 'ERR_JOG_BUSY', 'The machine is busy with another command');
      return;
    }

    const plan = planJog(ctrl, parsed.directions, parsed.feedMmPerMin);
    if (plan === null) {
      fail(callback, 'ERR_JOG_LIMIT', 'The axis is at the end of its travel');
      return;
    }
    if (plan.error) {
      fail(callback, 'ERR_JOG_NOT_ALLOWED', plan.error);
      return;
    }

    // Registers the session and streams its first segment; the rest follows while the heartbeat lives
    const id = jog.start(socketId, plan);
    callback(null, { id });
  },

  // `jog:heartbeat {id}`: no ack, 10 per second
  'jog:heartbeat': (ctrl, args) => {
    const [[params]] = splitCallback(args);
    ctrl.jog.heartbeat(_.get(params, 'id'));
  },

  // `jog:cancel {id}`: only the active session can be cancelled (a stale id is a no-op)
  'jog:cancel': (ctrl, args) => {
    const [[params], callback] = splitCallback(args);
    callback(null, { cancelled: ctrl.jog.cancelById(_.get(params, 'id'), 'client') });
  },
};
