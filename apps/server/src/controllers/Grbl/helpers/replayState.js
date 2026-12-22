import _ from 'lodash';
import { GRBL, GRBL_CAPABILITIES } from '../constants';

/**
 * Sends the current state of a controller to a newly attached socket, in the
 * order the client relies on: port open, settings, state, feeder, sender (+ the
 * loaded program), workflow, `machine:state` snapshot.
 *
 * These are direct `socket.emit()` calls, not `ctrl.emit()`: the replay goes to
 * one socket and is not part of the machine event stream (PLAN 2.4).
 *
 * @param {GrblController} ctrl
 * @param {object} socket
 */
const replayStateToSocket = (ctrl, socket) => {
  // Every replayed event also goes into the machine session, so the snapshot at the end is a
  // superset of what a legacy client assembles from the replay (feeder/sender are only emitted
  // on change, the runner state is fresher than the last tick's copy).
  const send = (eventName, ...args) => {
    socket.emit(eventName, ...args);
    if (ctrl.machine) {
      ctrl.machine.apply(eventName, ...args);
    }
  };
  if (ctrl.isOpen()) {
    socket.emit('serialport:open', {
      port: ctrl.options.port,
      baudrate: ctrl.options.baudrate,
      controllerType: ctrl.type,
      inuse: true,
      capabilities: GRBL_CAPABILITIES
    });
  }
  // The runner holds the current state; `ctrl.state`/`ctrl.settings` are copies refreshed by the
  // 250 ms tick and can lag one tick behind (B13).
  // Nothing is replayed before the first tick has published them.
  if (!_.isEmpty(ctrl.settings)) {
    const settings = ctrl.runner ? ctrl.runner.settings : ctrl.settings;
    // controller settings
    send('controller:settings', GRBL, settings);
    socket.emit('Grbl:settings', settings); // Backward compatibility
  }
  if (!_.isEmpty(ctrl.state)) {
    const state = ctrl.runner ? ctrl.runner.state : ctrl.state;
    // controller state
    send('controller:state', GRBL, state);
    socket.emit('Grbl:state', state); // Backward compatibility
  }
  if (ctrl.feeder) {
    // feeder status
    send('feeder:status', ctrl.feeder.toJSON());
  }
  if (ctrl.sender) {
    // sender status
    send('sender:status', ctrl.sender.toJSON());

    const { name, gcode, context } = ctrl.sender.state;
    if (gcode) {
      socket.emit('gcode:load', name, gcode, context);
    }
  }
  if (ctrl.workflow) {
    // workflow state
    send('workflow:state', ctrl.workflow.state);
  }
  // Snapshot of the server-side machine state, last: it supersedes everything replayed above.
  // Also sent for a closed controller (the client then knows `isOpen` is false).
  if (ctrl.machine) {
    socket.emit('machine:state', ctrl.machine.snapshot());
  }
};

export default replayStateToSocket;
