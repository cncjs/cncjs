import { ensureString } from 'ensure-type';
import _ from 'lodash';
import Feeder from '../../lib/Feeder';
import Sender, { SP_TYPE_CHAR_COUNTING } from '../../lib/Sender';
import Workflow, {
  WORKFLOW_STATE_IDLE,
  WORKFLOW_STATE_PAUSED,
  WORKFLOW_STATE_RUNNING
} from '../../lib/Workflow';
import logger from '../../lib/logger';
import config from '../../services/configstore';
import { BUILTIN_COMMAND_WAIT, WRITE_SOURCE_FEEDER } from '../constants';
import { createLineFilter } from '../utils/line-filter';
import { GRBL_ERRORS } from './constants';
import { guardJogLine } from './helpers/jogGuard';
import buildWriteEventContext from './helpers/writeContext';

const log = logger('controller:Grbl');
const noop = _.noop;

/**
 * Streaming of G-code to the machine: the Feeder (MDI, macros), the Sender
 * (loaded program) and the Workflow that arbitrates between them, plus the
 * `ok`/`error` accounting that acknowledges lines depending on the workflow
 * state and the error-pause policy.
 */
class GrblStreaming {
  feeder = null;

  sender = null;

  workflow = null;

  /**
   * @param {object} host The controller: `options`, `connection`, `runner`,
   *   `event`, `messageSlot`, `actionTime`, `actionMask`, `emit`, `command`,
   *   `isClose`, `populateContext`.
   */
  constructor(host) {
    this.host = host;

    // Feeder
    this.feeder = new Feeder({
      // B8: one line at a time, the next one is written after Grbl's ok/error for the previous one
      waitForAck: true,
      dataFilter: createLineFilter({
        populateContext: (context) => host.populateContext(context),
        getMessageSlot: () => host.messageSlot,
        holdWait: (data, originalLine) => {
          host.feeder.hold({
            data: data,
            msg: host.messageSlot.take() ?? originalLine,
          });
        },
        pause: (data, originalLine) => {
          host.feeder.hold({
            data: data,
            msg: host.messageSlot.take() ?? originalLine,
          });
        },
        onToolChange: () => host.command('tool:change'),
        log,
      }),
    });
    this.feeder.on('data', (line = '', context = {}) => {
      if (host.isClose()) {
        log.error(`Serial port "${host.options.port}" is not accessible`);
        host.feeder.reset();
        return;
      }

      if (host.runner.isAlarm()) {
        host.feeder.reset();
        log.warn('Stopped sending G-code commands in Alarm mode');
        return;
      }

      line = String(line).trim();
      if (line.length === 0) {
        // Nothing is written, so no ok is coming: do not wait for one
        host.feeder.state.pending = false;
        host.feeder.next();
        return;
      }

      // B17: whoever built a jog line, it must stay inside the travel
      const guarded = guardJogLine(host, line);
      if (guarded.drop) {
        log.warn(`Jog line refused (${guarded.drop}): ${line}`);
        host.emit('serialport:read', `Jog refused: ${guarded.drop}`);
        host.feeder.state.pending = false;
        host.feeder.next();
        return;
      }
      line = guarded.line;

      host.emit('serialport:write', line + '\n', buildWriteEventContext(context, WRITE_SOURCE_FEEDER));

      host.connection.write(line + '\n');
      log.silly(`> ${line}`);
    });
    this.feeder.on('hold', noop);
    this.feeder.on('unhold', noop);

    // Sender
    this.sender = new Sender(SP_TYPE_CHAR_COUNTING, {
      // Deduct the buffer size to prevent from buffer overrun
      bufferSize: (128 - 8), // The default buffer size is 128 bytes
      dataFilter: createLineFilter({
        populateContext: (context) => host.populateContext(context),
        getMessageSlot: () => host.messageSlot,
        holdWait: (data, originalLine) => {
          host.sender.hold({
            data: data,
            msg: host.messageSlot.take() ?? originalLine,
          });
        },
        pause: (data, originalLine) => {
          host.event.trigger('gcode:pause');
          host.workflow.pause({
            data: data,
            msg: host.messageSlot.take() ?? originalLine,
          });
        },
        onToolChange: () => host.command('tool:change'),
        getLogDetail: () => {
          const { sent, received } = host.sender.state;
          return `, sent=${sent}, received=${received}`;
        },
        log,
      }),
    });
    this.sender.on('data', (line = '', context = {}) => {
      if (host.isClose()) {
        log.error(`Serial port "${host.options.port}" is not accessible`);
        return;
      }

      if (host.workflow.state === WORKFLOW_STATE_IDLE) {
        log.error(`Unexpected workflow state: ${host.workflow.state}`);
        return;
      }

      line = String(line).trim();
      if (line.length === 0) {
        log.warn(`Expected non-empty line: N=${host.sender.state.sent}`);
        return;
      }

      host.connection.write(line + '\n');
      log.silly(`> ${line}`);
    });
    this.sender.on('hold', noop);
    this.sender.on('unhold', noop);
    this.sender.on('start', (startTime) => {
      host.actionTime.senderFinishTime = 0;
    });
    this.sender.on('end', (finishTime) => {
      host.actionTime.senderFinishTime = finishTime;
    });

    // Workflow
    this.workflow = new Workflow();
    this.workflow.on('start', (...args) => {
      host.emit('workflow:state', host.workflow.state);
      host.sender.rewind();
    });
    this.workflow.on('stop', (...args) => {
      host.emit('workflow:state', host.workflow.state);
      host.sender.rewind();
    });
    this.workflow.on('pause', (...args) => {
      host.emit('workflow:state', host.workflow.state);

      if (args.length > 0) {
        const reason = { ...args[0] };
        host.sender.hold(reason); // Hold reason
      } else {
        host.sender.hold();
      }
    });
    this.workflow.on('resume', (...args) => {
      host.emit('workflow:state', host.workflow.state);

      // Reset feeder prior to resume program execution
      host.feeder.reset();

      // Resume program execution
      host.sender.unhold();
      host.sender.next();
    });
  }

  // Runner `ok` response.
  handleOk(res) {
    const { host } = this;
    const { actionMask } = host;

    if (actionMask.queryParserState.reply) {
      if (actionMask.replyParserState) {
        actionMask.replyParserState = false;
        host.emit('serialport:read', res.raw);
      }
      actionMask.queryParserState.reply = false;
      return;
    }

    // The ok of a streamed jog segment or of the `G4P0` that follows a jog cancel
    if (host.jog.noteOk()) {
      if (!host.feeder.isPending()) {
        host.feeder.next();
      }
      return;
    }

    const { hold, sent, received } = host.sender.state;

    if (host.workflow.state === WORKFLOW_STATE_RUNNING) {
      if (hold && (received + 1 >= sent)) {
        log.debug(`Continue sending G-code: hold=${hold}, sent=${sent}, received=${received + 1}`);
        host.sender.unhold();
      }
      host.sender.ack();
      host.sender.next();
      return;
    }

    if ((host.workflow.state === WORKFLOW_STATE_PAUSED) && (received < sent)) {
      if (!hold) {
        log.error('The sender does not hold off during the paused state');
      }
      if (received + 1 >= sent) {
        log.debug(`Stop sending G-code: hold=${hold}, sent=${sent}, received=${received + 1}`);
      }
      host.sender.ack();
      host.sender.next();
      return;
    }

    host.emit('serialport:read', res.raw);

    // Feeder
    this.releaseFeederWait();
    host.feeder.next();
  }

  // Drops queued MDI lines and the wait for a reply that will not come (alarm, restart).
  // No-op (no `feeder:status`) when the feeder is idle.
  resetFeeder() {
    const { feeder } = this.host;
    if (feeder.isPending() || feeder.size() > 0 || feeder.state.hold) {
      feeder.reset();
    }
  }

  // The `ok` of the dwell that `%wait` became releases the feeder.
  releaseFeederWait() {
    const { feeder } = this.host;
    if (feeder.state.hold && feeder.state.holdReason?.data === BUILTIN_COMMAND_WAIT) {
      feeder.unhold();
    }
  }

  // Runner `error` response.
  handleError(res) {
    const { host } = this;
    const code = Number(res.message) || undefined;
    const error = _.find(GRBL_ERRORS, { code: code });

    // An error for a streamed jog segment or for the `G4P0` that follows a jog cancel
    if (host.jog.noteError(code)) {
      host.emit('serialport:read', error ? `error:${code} (${error.message})` : res.raw);
      if (!host.feeder.isPending()) {
        host.feeder.next();
      }
      return;
    }

    if (host.workflow.state === WORKFLOW_STATE_RUNNING) {
      const ignoreErrors = config.get('state.controller.exception.ignoreErrors');
      const pauseError = !ignoreErrors;
      const { lines, received } = host.sender.state;
      // `received` lines are acknowledged, so the one that failed is lines[received] (ln = received + 1)
      const line = ensureString(lines[received]).trim();
      const ln = received + 1;

      host.emit('serialport:read', `> ${line} (ln=${ln})`);
      if (error) {
        // Grbl v1.1
        host.emit('serialport:read', `error:${code} (${error.message})`);

        if (pauseError) {
          host.workflow.pause({
            err: true,
            msg: `error:${code} (${error.message})`,
          });
        }
      } else {
        // Grbl v0.9
        host.emit('serialport:read', res.raw);

        if (pauseError) {
          host.workflow.pause({
            err: true,
            msg: res.raw,
          });
        }
      }

      host.sender.ack();
      host.sender.next();

      return;
    }

    if (error) {
      // Grbl v1.1
      host.emit('serialport:read', `error:${code} (${error.message})`);
    } else {
      // Grbl v0.9
      host.emit('serialport:read', res.raw);
    }

    // Feeder
    this.releaseFeederWait();
    host.feeder.next();
  }

  destroy() {
    this.feeder = null;
    this.sender = null;
    this.workflow = null;
  }
}

export default GrblStreaming;
