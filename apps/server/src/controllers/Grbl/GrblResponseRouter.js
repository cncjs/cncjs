import _ from 'lodash';
import { WORKFLOW_STATE_IDLE } from '../../lib/Workflow';
import { SP_TYPE_CHAR_COUNTING } from '../../lib/Sender';
import {
  GRBL_ALARMS,
  GRBL_SETTINGS,
} from './constants';

const noop = _.noop;

/**
 * Routes the events of the Grbl runner (one per kind of response line) to the
 * collaborators: streaming (`ok`/`error`), the probe session (`PRB`), the
 * poll bookkeeping (`status`, `parserstate`) and the clients (`serialport:read`
 * echo texts).
 */
class GrblResponseRouter {
  /**
   * @param {object} host The controller: `runner`, `ready`, `initialized`,
   *   `actionMask`, `workflow`, `sender`, `emit`, `clearActionValues`, `initController`.
   * @param {object} deps
   * @param {GrblStreaming} deps.streaming
   * @param {ProbeSession} deps.probe
   */
  constructor(host, { streaming, probe }) {
    const { runner } = host;

    runner.on('raw', noop);

    runner.on('status', (res) => {
      host.jog.noteStatus();
      host.watchdog.noteStatus();
      /**
       * Handle the scenario where a startup message is not received during UART communication.
       * A status query (?) will be issued in the `queryActivity` function.
       */
      if (!host.ready) {
        host.ready = true;

        // Reset the state
        host.clearActionValues();

        // B5: ready again after a connection error, read the settings anew
        if (host.initialized) {
          host.reinitController();
        }
      }
      if (!host.initialized) {
        host.initialized = true;

        // Initialize controller
        host.initController();
      }

      host.actionMask.queryStatusReport = false;

      if (host.actionMask.replyStatusReport) {
        host.actionMask.replyStatusReport = false;
        host.emit('serialport:read', res.raw);
      }

      // Check if the receive buffer is available in the status report
      // @see https://github.com/cncjs/cncjs/issues/115
      // @see https://github.com/cncjs/cncjs/issues/133
      const rx = Number(_.get(res, 'buf.rx', 0)) || 0;
      if (rx > 0) {
        // Do not modify the buffer size when running a G-code program
        if (host.workflow.state !== WORKFLOW_STATE_IDLE) {
          return;
        }

        // Check if the streaming protocol is character-counting streaming protocol
        if (host.sender.sp.type !== SP_TYPE_CHAR_COUNTING) {
          return;
        }

        // Check if the queue is empty
        if (host.sender.sp.dataLength !== 0) {
          return;
        }

        // Deduct the receive buffer length to prevent from buffer overrun
        const bufferSize = (rx - 8); // TODO
        if (bufferSize > host.sender.sp.bufferSize) {
          host.sender.sp.bufferSize = bufferSize;
        }
      }
    });

    runner.on('ok', (res) => {
      host.watchdog.homingDone();
      streaming.handleOk(res);
    });

    runner.on('error', (res) => {
      host.watchdog.homingDone();
      streaming.handleError(res);
    });

    runner.on('alarm', (res) => {
      host.watchdog.homingDone();
      const code = Number(res.message) || undefined;
      const alarm = _.find(GRBL_ALARMS, { code: code });

      // An alarm flushes Grbl's buffer: the reply to an MDI line in flight will not come
      streaming.resetFeeder();

      if (alarm) {
        // Grbl v1.1
        host.emit('serialport:read', `ALARM:${code} (${alarm.message})`);
      } else {
        // Grbl v0.9
        host.emit('serialport:read', res.raw);
      }
    });

    runner.on('parserstate', (res) => {
      host.actionMask.queryParserState.state = false;
      host.actionMask.queryParserState.reply = true;

      if (host.actionMask.replyParserState) {
        host.emit('serialport:read', res.raw);
      }
    });

    runner.on('parameters', (res) => {
      host.emit('serialport:read', res.raw);

      const { name, value } = res;

      if (name === 'PRB') {
        probe.handlePRB(value);
      }
    });

    runner.on('feedback', (res) => {
      host.emit('serialport:read', res.raw);
    });

    runner.on('settings', (res) => {
      const setting = _.find(GRBL_SETTINGS, { setting: res.name });

      if (!res.message && setting) {
        // Grbl v1.1
        host.emit('serialport:read', `${res.name}=${res.value} (${setting.message}, ${setting.units})`);
      } else {
        // Grbl v0.9
        host.emit('serialport:read', res.raw);
      }
    });

    runner.on('startup', (res) => {
      host.emit('serialport:read', res.raw);

      // B5: a banner while already initialized means Grbl restarted (soft reset ^X): the
      // poll bookkeeping is stale and the settings are read again.
      const restarted = host.ready && host.initialized;

      // A (re)start discards what was in flight: the reply to an MDI line will not come
      streaming.resetFeeder();

      if (!host.ready || restarted) {
        // The startup message always prints upon startup, after a reset, or at program end.
        // Setting the initial state when Grbl has completed re-initializing all systems.
        host.clearActionValues();

        // Set ready flag to true when a startup message has arrived
        host.ready = true;
      }

      if (!host.initialized) {
        host.initialized = true;

        // Initialize controller
        host.initController();
      } else {
        host.reinitController();
      }
    });

    runner.on('others', (res) => {
      host.emit('serialport:read', res.raw);
    });
  }
}

export default GrblResponseRouter;
