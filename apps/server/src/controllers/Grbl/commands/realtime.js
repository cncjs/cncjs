import _ from 'lodash';
import delay from '../../../lib/delay';
import logger from '../../../lib/logger';
import {
  FEED_OVERRIDE_BYTES,
  SPINDLE_OVERRIDE_BYTES,
  RAPID_OVERRIDE_BYTES,
  lookupOverride,
} from '../helpers/overrides';
import { toWireError } from '../../utils/wire-error';
import { GRBL_ACTIVE_STATE_RUN, GRBL_ACTIVE_STATE_HOLD } from '../constants';

// Grbl reports `Jog` while a `$J=` motion is executing (no constant in ../constants)
const GRBL_ACTIVE_STATE_JOG = 'Jog';

// B15: how long to wait for the feed hold to take effect before stopping anyway
const FORCE_STOP_POLL_INTERVAL = 100; // ms
const FORCE_STOP_POLL_ATTEMPTS = 10; // 1 s in total

const log = logger('controller:Grbl');

const getActiveState = (ctrl) => _.get(ctrl.state, 'status.activeState', '');

const isMoving = (activeState) => (
  activeState === GRBL_ACTIVE_STATE_RUN || activeState === GRBL_ACTIVE_STATE_JOG
);

// Guaranteed stop (B15): `!` while moving, then `^X` as soon as the machine reports Hold. If it
// still reports Run/Jog after the poll window, hold once more and reset regardless, because
// stopping the machine matters more than keeping its position. An Idle or Alarm machine is left alone.
const forceStop = async (ctrl) => {
  if (isMoving(getActiveState(ctrl))) {
    ctrl.write('!'); // hold
  }

  // One more look after the last wait, hence `<=`
  for (let attempt = 0; attempt <= FORCE_STOP_POLL_ATTEMPTS; ++attempt) {
    const activeState = getActiveState(ctrl);
    if (activeState === GRBL_ACTIVE_STATE_HOLD) {
      ctrl.write('\x18'); // ^x
      return;
    }
    if (!isMoving(activeState)) {
      return; // stopped on its own (Idle) or already in Alarm
    }
    if (attempt < FORCE_STOP_POLL_ATTEMPTS) {
      // Sequential polling is the point here
      // eslint-disable-next-line no-await-in-loop
      await delay(FORCE_STOP_POLL_INTERVAL);
    }
  }

  // Still moving after the window: hold once more and reset regardless of the reported state
  ctrl.write('!'); // hold
  await delay(FORCE_STOP_POLL_INTERVAL);
  ctrl.write('\x18'); // ^x
};

// Handlers have the signature `(ctrl, args, cmd)`, see `./index.js`.
export default {
  'start': (ctrl, args, cmd) => {
    log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
    ctrl.command('gcode:start');
  },
  'stop': (ctrl, args, cmd) => {
    log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
    ctrl.command('gcode:stop', ...args);
  },
  'pause': (ctrl, args, cmd) => {
    log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
    ctrl.command('gcode:pause');
  },
  'resume': (ctrl, args, cmd) => {
    log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
    ctrl.command('gcode:resume');
  },
  'feedhold': (ctrl) => {
    ctrl.event.trigger('feedhold');

    ctrl.write('!');
  },
  'cyclestart': (ctrl) => {
    ctrl.event.trigger('cyclestart');

    ctrl.write('~');
  },
  'statusreport': (ctrl) => {
    ctrl.write('?');
  },
  'homing': (ctrl) => {
    ctrl.event.trigger('homing');

    ctrl.writeln('$H');
  },
  'sleep': (ctrl) => {
    ctrl.event.trigger('sleep');

    ctrl.writeln('$SLP');
  },
  'unlock': (ctrl) => {
    ctrl.writeln('$X');
  },
  'reset': (ctrl) => {
    ctrl.workflow.stop();

    ctrl.feeder.reset();

    ctrl.write('\x18'); // ^x
  },
  // Closes and reopens the port after the controller stopped answering (`controller:health`). Grbl resets.
  'reconnect': (ctrl, args) => {
    const callback = args.find((arg) => typeof arg === 'function') || _.noop;
    ctrl.reconnect((err) => {
      if (err) {
        log.error(`Reconnect failed: ${err.message}`);
      }
      callback(err ? toWireError(err, 'ERR_RECONNECT') : null);
    });
  },
  'jogCancel': (ctrl) => {
    // https://github.com/gnea/grbl/blob/master/doc/markdown/jogging.md
    // Jog lines still waiting in the feeder (B8) must not start moving again after the cancel
    const isJogLine = (command) => /^\s*\$J=/i.test(command);
    ctrl.feeder.dropQueued(isJogLine);
    // Grbl drops the jog lines in its receive buffer with the cancel: the reply to the last one may never
    // come, and waiting for it would block the feeder (MDI, step jogs) for good (B17)
    ctrl.feeder.releasePending(isJogLine);
    ctrl.write('\x85');
  },
  // Feed Overrides
  // @param {number} value The amount of percentage increase or decrease.
  //   0: Set 100% of programmed rate.
  //  10: Increase 10%
  // -10: Decrease 10%
  //   1: Increase 1%
  //  -1: Decrease 1%
  'feedOverride': (ctrl, [value]) => {
    const byte = lookupOverride(FEED_OVERRIDE_BYTES, value);
    if (byte) {
      ctrl.write(byte);
    }
  },
  // Spindle Speed Overrides
  // @param {number} value The amount of percentage increase or decrease.
  //   0: Set 100% of programmed spindle speed
  //  10: Increase 10%
  // -10: Decrease 10%
  //   1: Increase 1%
  //  -1: Decrease 1%
  'spindleOverride': (ctrl, [value]) => {
    const byte = lookupOverride(SPINDLE_OVERRIDE_BYTES, value);
    if (byte) {
      ctrl.write(byte);
    }
  },
  // Rapid Overrides
  // @param {number} value A percentage value of 25, 50, or 100. A value of zero will reset to 100%.
  // 100: Set to 100% full rapid rate.
  //  50: Set to 50% of rapid rate.
  //  25: Set to 25% of rapid rate.
  'rapidOverride': (ctrl, [value]) => {
    const byte = lookupOverride(RAPID_OVERRIDE_BYTES, value);
    if (byte) {
      ctrl.write(byte);
    }
  },
  // @param {object} options The options object.
  // @param {boolean} [options.force] Whether to force stop a G-code program. Defaults to false.
  'gcode:stop': async (ctrl, args) => {
    ctrl.event.trigger('gcode:stop');

    ctrl.workflow.stop();

    const [options] = args;
    const { force = false } = { ...options };
    if (force) {
      await forceStop(ctrl);
    }
  },
};
