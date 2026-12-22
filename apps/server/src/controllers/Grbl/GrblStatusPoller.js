import _ from 'lodash';
import logger from '../../lib/logger';
import { WORKFLOW_STATE_IDLE } from '../../lib/Workflow';
import { GRBL } from './constants';

const log = logger('controller:Grbl');

const defaultNow = () => new Date().getTime();

/**
 * The 250 ms tick of a Grbl controller: status report (`?`) and parser state
 * (`$G`) polling, publishing of feeder/sender status and of controller
 * state/settings changes, and detection of the end of a program run.
 *
 * Also owns the poll bookkeeping (`actionMask`, `actionTime`) that the
 * response handlers and the write path update.
 *
 * The timer starts with `start()`; today the controller calls it from its
 * constructor to keep the behaviour unchanged (PLAN 2.6.x B3 moves it to
 * `open()`).
 */
class GrblStatusPoller {
  timer = null;

  actionMask = {
    queryParserState: {
      state: false, // wait for a message containing the current G-code parser modal state
      reply: false // wait for an `ok` or `error` response
    },
    queryStatusReport: false,

    // Respond to user input
    replyParserState: false, // $G
    replyStatusReport: false // ?
  };

  actionTime = {
    queryParserState: 0,
    queryStatusReport: 0,
    senderFinishTime: 0
  };

  /**
   * @param {object} host The controller: `ready`, `state`, `settings`, `runner`,
   *   `feeder`, `sender`, `workflow`, `connection`, `isOpen`, `isClose`, `emit`, `command`.
   * @param {object} [options]
   * @param {number} [options.intervalMs] Tick interval, 250 ms.
   * @param {function} [options.now] Clock in epoch milliseconds.
   */
  constructor(host, { intervalMs = 250, now = defaultNow } = {}) {
    this.host = host;
    this.intervalMs = intervalMs;
    this.now = now;

    // Restrict the function to execute once within the specified time interval, occurring only on the trailing edge of the timeout.
    this.queryActivity = _.throttle(() => {
      if (host.isOpen()) {
        host.link.write('?');
      }
    }, 2000, {
      // For grbl-Mega, it is essential to allow a specific delay before querying the status report to avoid blocking the connection.
      // Therefore, the `leading` option must be set to false.
      // @see https://github.com/cncjs/cncjs/issues/889
      leading: false,
      trailing: true,
    });

    this.queryParserState = _.throttle(() => this.doQueryParserState(), 500);
  }

  start() {
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    // Pending trailing calls of the throttles would fire into a controller that is gone
    this.queryActivity.cancel();
    this.queryParserState.cancel();
  }

  clearActionValues() {
    this.actionMask.queryParserState.state = false;
    this.actionMask.queryParserState.reply = false;
    this.actionMask.queryStatusReport = false;
    this.actionMask.replyParserState = false;
    this.actionMask.replyStatusReport = false;
    this.actionTime.queryParserState = 0;
    this.actionTime.queryStatusReport = 0;
    this.actionTime.senderFinishTime = 0;
  }

  doQueryStatusReport() {
    const { host, actionMask, actionTime } = this;

    // Check the ready flag
    if (!(host.ready)) {
      return;
    }

    const now = this.now();

    // The status report query (?) is a realtime command, it does not consume the receive buffer.
    const lastQueryTime = actionTime.queryStatusReport;
    if (lastQueryTime > 0) {
      const timespan = Math.abs(now - lastQueryTime);
      const toleranceTime = 5000; // 5 seconds

      // Check if it has not been updated for a long time
      if (timespan >= toleranceTime) {
        log.debug(`Continue status report query: timespan=${timespan}ms`);
        actionMask.queryStatusReport = false;
      }
    }

    if (actionMask.queryStatusReport) {
      return;
    }

    if (host.isOpen()) {
      actionMask.queryStatusReport = true;
      actionTime.queryStatusReport = now;
      host.link.write('?');
    }
  }

  doQueryParserState() {
    const { host, actionMask, actionTime } = this;

    // Check the ready flag
    if (!(host.ready)) {
      return;
    }

    const now = this.now();

    // Do not force query parser state ($G) when running a G-code program,
    // it will consume 3 bytes from the receive buffer in each time period.
    // @see https://github.com/cncjs/cncjs/issues/176
    // @see https://github.com/cncjs/cncjs/issues/186
    if ((host.workflow.state === WORKFLOW_STATE_IDLE) && host.runner.isIdle()) {
      const lastQueryTime = actionTime.queryParserState;
      if (lastQueryTime > 0) {
        const timespan = Math.abs(now - lastQueryTime);
        const toleranceTime = 10000; // 10 seconds

        // Check if it has not been updated for a long time
        if (timespan >= toleranceTime) {
          log.debug(`Continue parser state query: timespan=${timespan}ms`);
          actionMask.queryParserState.state = false;
          actionMask.queryParserState.reply = false;
        }
      }
    }

    if (actionMask.queryParserState.state || actionMask.queryParserState.reply) {
      return;
    }

    if (host.isOpen()) {
      actionMask.queryParserState.state = true;
      actionMask.queryParserState.reply = false;
      actionTime.queryParserState = now;
      host.link.write('$G\n');
    }
  }

  tick() {
    const { host, actionTime } = this;

    if (host.isClose()) {
      // Serial port is closed
      return;
    }

    // Feeder
    if (host.feeder.peek()) {
      host.emit('feeder:status', host.feeder.toJSON());
    }

    // Sender
    if (host.sender.peek()) {
      host.emit('sender:status', host.sender.toJSON());
    }

    const zeroOffset = _.isEqual(
      host.runner.getWorkPosition(host.state),
      host.runner.getWorkPosition(host.runner.state)
    );

    // Grbl settings
    if (host.settings !== host.runner.settings) {
      host.settings = host.runner.settings;
      host.emit('controller:settings', GRBL, host.settings);
      host.emit('Grbl:settings', host.settings); // Backward compatibility
    }

    // Grbl state
    if (host.state !== host.runner.state) {
      host.state = host.runner.state;
      host.emit('controller:state', GRBL, host.state);
      host.emit('Grbl:state', host.state); // Backward compatibility
    }

    // Check the ready flag
    if (!(host.ready)) {
      this.queryActivity();
      return;
    }

    // ? - Status Report
    this.doQueryStatusReport();

    // $G - Parser State
    this.queryParserState();

    // Check if the machine has stopped movement after completion
    if (actionTime.senderFinishTime > 0) {
      const machineIdle = zeroOffset && host.runner.isIdle();
      const now = this.now();
      const timespan = Math.abs(now - actionTime.senderFinishTime);
      const toleranceTime = 500; // in milliseconds

      if (!machineIdle) {
        // Extend the sender finish time
        actionTime.senderFinishTime = now;
      } else if (timespan > toleranceTime) {
        log.silly(`Finished sending G-code: timespan=${timespan}`);

        actionTime.senderFinishTime = 0;

        // Stop workflow
        host.command('gcode:stop');
      }
    }
  }
}

export default GrblStatusPoller;
