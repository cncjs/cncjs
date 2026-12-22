import { ensureArray } from 'ensure-type';
import _ from 'lodash';
import logger from '../../../lib/logger';
import { WORKFLOW_STATE_RUNNING } from '../../../lib/Workflow';
import { toWireError } from '../../utils/wire-error';

const log = logger('controller:Grbl');
const noop = _.noop;

/**
 * B9: while a program is streaming, single-line commands (MDI, macros, jog lines) must not
 * be interleaved: their `ok` would be taken for a program line by the sender. The client is
 * told in the console (`serialport:read`) and, when it passed one, through the callback.
 *
 * @returns {boolean} true when the command was rejected
 */
export const rejectWhileRunning = (ctrl, what, callback = noop) => {
  if (ctrl.workflow.state !== WORKFLOW_STATE_RUNNING) {
    return false;
  }
  const message = `Cannot run ${what}: a G-code program is running. Pause or stop it first.`;
  log.warn(message);
  ctrl.emit('serialport:read', `error: ${message}`);
  callback(toWireError({ code: 'ERR_WORKFLOW_RUNNING', message }));
  return true;
};

/**
 * Queues lines in the feeder (MDI / macro / event commands) and starts it when idle. The
 * feeder waits for the `ok` of each line before it writes the next one (B8).
 */
export const feedGcode = (ctrl, commands, context) => {
  const data = ensureArray(commands)
    .join('\n')
    .split(/\r?\n/)
    .filter(line => {
      if (typeof line !== 'string') {
        return false;
      }

      return line.trim().length > 0;
    });

  ctrl.feeder.feed(data, context);

  if (!ctrl.feeder.isPending()) {
    ctrl.feeder.next();
  }
};

export default {
  'gcode:load': (ctrl, args) => {
    let [name, gcode, context = {}, callback = noop] = args;
    if (typeof context === 'function') {
      callback = context;
      context = {};
    }

    // G4 P0 or P with a very small value will empty the planner queue and then
    // respond with an ok when the dwell is complete. At that instant, there will
    // be no queued motions, as long as no more commands were sent after the G4.
    // This is the fastest way to do it without having to check the status reports.
    const dwell = '%wait ; Wait for the planner to empty';
    const ok = ctrl.sender.load(name, gcode + '\n' + dwell, context);
    if (!ok) {
      callback(new Error(`Invalid G-code: name=${name}`));
      return;
    }

    ctrl.emit('gcode:load', name, ctrl.sender.state.gcode, context);
    ctrl.event.trigger('gcode:load');

    log.debug(`Load G-code: name="${ctrl.sender.state.name}", size=${ctrl.sender.state.gcode.length}, total=${ctrl.sender.state.total}`);

    ctrl.workflow.stop();

    callback(null, ctrl.sender.toJSON());
  },
  'gcode:unload': (ctrl) => {
    ctrl.workflow.stop();

    // Sender
    ctrl.sender.unload();

    ctrl.emit('gcode:unload');
    ctrl.event.trigger('gcode:unload');
  },
  'gcode:start': (ctrl) => {
    ctrl.event.trigger('gcode:start');

    ctrl.workflow.start();

    // Feeder
    ctrl.feeder.reset();

    // Sender
    ctrl.sender.next();
  },
  'gcode:pause': (ctrl) => {
    ctrl.event.trigger('gcode:pause');

    ctrl.workflow.pause();
    ctrl.write('!');
  },
  'gcode:resume': (ctrl) => {
    ctrl.event.trigger('gcode:resume');

    ctrl.write('~');
    ctrl.workflow.resume();
  },
  'feeder:feed': (ctrl, args) => {
    const [commands, context] = args;
    ctrl.command('gcode', commands, context);
  },
  'feeder:start': (ctrl) => {
    if (ctrl.workflow.state === WORKFLOW_STATE_RUNNING) {
      return;
    }
    ctrl.write('~');
    ctrl.feeder.unhold();
    ctrl.feeder.next();
  },
  'feeder:stop': (ctrl) => {
    ctrl.feeder.reset();
  },
  'gcode': (ctrl, args) => {
    const [commands, context] = args;
    if (rejectWhileRunning(ctrl, 'G-code')) {
      return;
    }
    feedGcode(ctrl, commands, context);
  },
};
