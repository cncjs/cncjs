import {
  ensureArray,
  ensurePositiveNumber,
  ensureFiniteNumber,
  ensureString,
} from 'ensure-type';
import fsp from 'fs/promises';
import * as gcodeParser from 'gcode-parser';
import _ from 'lodash';
import * as autolevel from '../../lib/autolevel';
import EventTrigger from '../../lib/EventTrigger';
import Feeder from '../../lib/Feeder';
import MessageSlot from '../../lib/MessageSlot';
import Sender, { SP_TYPE_CHAR_COUNTING } from '../../lib/Sender';
import SerialConnection from '../../lib/SerialConnection';
import Workflow, {
  WORKFLOW_STATE_IDLE,
  WORKFLOW_STATE_PAUSED,
  WORKFLOW_STATE_RUNNING
} from '../../lib/Workflow';
import delay from '../../lib/delay';
import evaluateAssignmentExpression from '../../lib/evaluate-assignment-expression';
import x from '../../lib/json-stringify';
import logger from '../../lib/logger';
import translateExpression from '../../lib/translate-expression';
import config from '../../services/configstore';
import monitor from '../../services/monitor';
import taskRunner from '../../services/taskrunner';
import store from '../../store';
import {
  GLOBAL_OBJECTS as globalObjects,
  // Builtin Commands
  BUILTIN_COMMAND_MSG,
  BUILTIN_COMMAND_WAIT,
  // M6 Tool Change
  TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS,
  TOOL_CHANGE_POLICY_SEND_M6_COMMANDS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING,
  // Units
  IMPERIAL_UNITS,
  METRIC_UNITS,
  // Write Source
  WRITE_SOURCE_CLIENT,
  WRITE_SOURCE_FEEDER
} from '../constants';
import * as builtinCommand from '../utils/builtin-command';
import {
  getClientCommandPolicy as resolveClientCommandPolicy,
  isPausedProgramPending as checkPausedProgramPending,
  CLIENT_COMMAND_POLICY_PAUSED_PENDING,
  toRealtimeCommand,
} from '../utils/client-command-policy';
import { isM0, isM1, isM6, replaceM6 } from '../utils/gcode';
import {
  getSpindleRestoreCommands,
  getSpindleSpinUpDelay,
  hasSpindleCommand,
  toSpindleState,
} from '../utils/spindle-restore';
import { in2mm, mapPositionToUnits, mapValueToUnits } from '../utils/units';
import GrblRunner from './GrblRunner';
import {
  GRBL,
  GRBL_ACTIVE_STATE_IDLE,
  GRBL_ACTIVE_STATE_RUN,
  GRBL_ACTIVE_STATE_JOG,
  GRBL_ACTIVE_STATE_HOLD,
  GRBL_REALTIME_COMMANDS,
  GRBL_ALARMS,
  GRBL_ERRORS,
  GRBL_SETTINGS,
} from './constants';

const log = logger('controller:Grbl');
const noop = _.noop;

// Resume steps that wait before the program continues
const RESUME_STEP_SETTLE = 'settle'; // a client jog or line sent during the pause is still executing
const RESUME_STEP_SPIN_UP = 'spin-up'; // the spindle stop override was released; waiting for the spindle to spin up
const RESUME_STEP_SYNC = 'sync'; // waiting for a parser state that reflects every line written during the pause
const RESUME_STEP_RESTORE = 'restore'; // spindle and coolant commands are being sent

// Milliseconds to wait for a current parser state before restoring the whole pause snapshot
const RESUME_SYNC_TIMEOUT = 3000;

class GrblController {
    type = GRBL;

    // CNCEngine
    engine = null;

    // Sockets
    sockets = {};

    // Connection
    connection = null;

    connectionEventListener = {
      data: (data) => {
        log.silly(`< ${data}`);
        this.runner.parse('' + data);
      },
      close: (err) => {
        this.ready = false;
        if (err) {
          log.warn(`Disconnected from serial port "${this.options.port}":`, err);
        }

        this.close(err => {
          // Remove controller from store
          const port = this.options.port;
          store.unset(`controllers[${JSON.stringify(port)}]`);

          // Destroy controller
          this.destroy();
        }, { lost: true });
      },
      error: (err) => {
        this.ready = false;
        if (err) {
          log.error(`Unexpected error while reading/writing serial port "${this.options.port}":`, err);
        }
      }
    };

    // Grbl
    controller = null;

    ready = false;

    initialized = false;

    state = {};

    settings = {};

    queryTimer = null;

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

    // Number of lines written to Grbl, other than parser state ($G) queries
    lineSeq = 0;

    // Lines from clients or the feeder (not the program) written to Grbl and not yet answered.
    // The feeder stops being pending as soon as it sends its last line, so it cannot tell.
    clientLinesInFlight = 0;

    // Parser state ($G) queries waiting for their reply, oldest first: { lineSeq, settled, frozen }
    parserStateQueries = [];

    // While the program is paused: { snapshot, frozen, spindleStopToggles, spindleOnBeforeStop }
    // - snapshot: the program's spindle and coolant state at the pause (see toSpindleState), or null
    // - frozen: true once a line other than the program was written during the pause
    // - spindleStopToggles: spindle stop override toggles (0x9E) written during the feed hold
    // - spindleOnBeforeStop: true when Grbl reported the spindle running at the last stopping toggle
    pauseState = null;

    // While a resume waits (for client lines to finish, or for the spindle): { step, timer, pendingAcks, drainedAt }
    resumeRestore = null;

    // Message Slot
    messageSlot = null;

    // Event Trigger
    event = null;

    // Auto Level - Probe state tracking
    probeState = {
      // The probed positions in the form of [{x, y, z}, ...]
      probedPositions: [],

      // The minimum and maximum Z values among the probed positions
      minZ: null,
      maxZ: null,

      // The probe points in the form of [{x, y}, ...]
      probePoints: [],

      // The probe configuration
      config: null,
    };

    // Feeder
    feeder = null;

    // Sender
    sender = null;

    // Shared context
    sharedContext = {};

    // Workflow
    workflow = null;

    constructor(engine, options) {
      if (!engine) {
        throw new Error('engine must be specified');
      }
      this.engine = engine;

      const { port, baudrate, rtscts, pin } = { ...options };
      this.options = {
        ...this.options,
        port: port,
        baudrate: baudrate,
        rtscts: rtscts,
        pin,
      };

      // Connection
      this.connection = new SerialConnection({
        path: port,
        baudRate: baudrate,
        rtscts: rtscts,
        writeFilter: (data) => {
          const line = data.trim();

          if (!line) {
            return data;
          }

          { // Grbl settings: $0-$255
            const r = line.match(/^(\$\d{1,3})=([\d\.]+)$/);
            if (r) {
              const name = r[1];
              const value = Number(r[2]);
              if ((name === '$13') && (value >= 0) && (value <= 65535)) {
                const nextSettings = {
                  ...this.runner.settings,
                  settings: {
                    ...this.runner.settings.settings,
                    [name]: value ? '1' : '0'
                  }
                };
                this.runner.settings = nextSettings; // enforce change
              }
            }
          }

          return data;
        }
      });

      // Message Slot
      this.messageSlot = new MessageSlot();

      // Event Trigger
      this.event = new EventTrigger((event, trigger, commands) => {
        log.debug(`EventTrigger: event="${event}", trigger="${trigger}", commands="${commands}"`);
        if (trigger === 'system') {
          taskRunner.run(commands);
        } else {
          this.command('gcode', commands);
        }
      });

      // Feeder
      this.feeder = new Feeder({
        dataFilter: (line, context) => {
          const originalLine = line;
          line = line.trim();
          context = this.populateContext(context);

          if (line[0] === '%') {
            const [command, commandArgs] = ensureArray(builtinCommand.match(line));

            // %msg
            if (command === BUILTIN_COMMAND_MSG) {
              log.debug(`${command}: line=${x(originalLine)}`);
              const msg = translateExpression(commandArgs, context);
              this.messageSlot.put(msg);
              return '';
            }

            // %wait
            if (command === BUILTIN_COMMAND_WAIT) {
              log.debug(`${command}: line=${x(originalLine)}`);
              this.sender.hold({
                data: BUILTIN_COMMAND_WAIT,
                msg: this.messageSlot.take() ?? originalLine,
              });
              const delay = parseFloat(commandArgs) || 0.5; // in seconds
              const pauseValue = delay.toFixed(3) * 1;
              return `G4 P${pauseValue}`; // dwell
            }

            // Expression
            // %_x=posx,_y=posy,_z=posz
            const parts = line.split(/;(.*)/s); // `s` is the modifier for single-line mode
            const expr = ensureString(parts[0]).trim().slice(1);
            log.debug(`%: expr=${x(expr)}, line=${x(originalLine)}`);
            evaluateAssignmentExpression(expr, context);
            return '';
          }

          // Example: `G0 X[posx - 8] Y[ymax]` is converted to `G0 X2 Y50`
          line = translateExpression(line, context);

          const { line: strippedLine, words } = gcodeParser.parseLine(line, {
            flatten: true,
            lineMode: 'stripped',
          });
          line = strippedLine;

          // M0 Program Pause
          if (words.find(isM0)) {
            log.debug(`M0 Program Pause: line=${x(originalLine)}`);

            this.feeder.hold({
              data: 'M0',
              msg: this.messageSlot.take() ?? originalLine,
            });
          }

          // M1 Program Pause
          if (words.find(isM1)) {
            log.debug(`M1 Program Pause: line=${x(originalLine)}`);

            this.feeder.hold({
              data: 'M1',
              msg: this.messageSlot.take() ?? originalLine,
            });
          }

          // M6 Tool Change
          if (words.find(isM6)) {
            log.debug(`M6 Tool Change: line=${x(originalLine)}`);

            const toolChangePolicy = config.get('tool.toolChangePolicy', TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS);
            const isManualToolChange = [
              TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
              TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO,
              TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING,
            ].includes(toolChangePolicy);

            if (toolChangePolicy === TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS) {
              // Ignore M6 commands
              line = replaceM6(line, (x) => `(${x})`); // replace with parentheses

              this.feeder.hold({
                data: 'M6',
                msg: this.messageSlot.take() ?? originalLine,
              });
            } else if (toolChangePolicy === TOOL_CHANGE_POLICY_SEND_M6_COMMANDS) {
              // Send M6 commands
            } else if (isManualToolChange) {
              // Manual Tool Change
              line = replaceM6(line, (x) => `(${x})`); // replace with parentheses

              this.feeder.hold({
                data: 'M6',
                msg: this.messageSlot.take() ?? originalLine,
              });

              this.command('tool:change');
            }
          }

          return line;
        }
      });
      this.feeder.on('data', (line = '', context = {}) => {
        if (this.isClose()) {
          log.error(`Serial port "${this.options.port}" is not accessible`);
          return;
        }

        if (this.runner.isAlarm()) {
          this.feeder.reset();
          log.warn('Stopped sending G-code commands in Alarm mode');
          return;
        }

        line = String(line).trim();
        if (line.length === 0) {
          return;
        }

        this.emit('serialport:write', line + '\n', {
          ...context,
          source: WRITE_SOURCE_FEEDER
        });

        this.noteLineWrite(line, false);
        this.connection.write(line + '\n');
        log.silly(`> ${line}`);
      });
      this.feeder.on('hold', noop);
      this.feeder.on('unhold', noop);

      // Sender
      this.sender = new Sender(SP_TYPE_CHAR_COUNTING, {
        // Deduct the buffer size to prevent from buffer overrun
        bufferSize: (128 - 8), // The default buffer size is 128 bytes
        dataFilter: (line, context) => {
          const originalLine = line;
          const { sent, received } = this.sender.state;
          line = line.trim();
          context = this.populateContext(context);

          if (line[0] === '%') {
            const [command, commandArgs] = ensureArray(builtinCommand.match(line));

            // %msg
            if (command === BUILTIN_COMMAND_MSG) {
              log.debug(`${command}: line=${x(originalLine)}, sent=${sent}, received=${received}`);
              const msg = translateExpression(commandArgs, context);
              this.messageSlot.put(msg);
              return '';
            }

            // %wait
            if (command === BUILTIN_COMMAND_WAIT) {
              log.debug(`${command}: line=${x(originalLine)}, sent=${sent}, received=${received}`);
              this.sender.hold({
                data: BUILTIN_COMMAND_WAIT,
                msg: this.messageSlot.take() ?? originalLine,
              });
              const delay = parseFloat(commandArgs) || 0.5; // in seconds
              const pauseValue = delay.toFixed(3) * 1;
              return `G4 P${pauseValue}`; // dwell
            }

            // Expression
            // %_x=posx,_y=posy,_z=posz
            const parts = line.split(/;(.*)/s); // `s` is the modifier for single-line mode
            const expr = ensureString(parts[0]).trim().slice(1);
            log.debug(`%: expr=${x(expr)}, line=${x(originalLine)}, sent=${sent}, received=${received}`);
            evaluateAssignmentExpression(expr, context);
            return '';
          }

          // Example: `G0 X[posx - 8] Y[ymax]` is converted to `G0 X2 Y50`
          line = translateExpression(line, context);

          const { line: strippedLine, words } = gcodeParser.parseLine(line, {
            flatten: true,
            lineMode: 'stripped',
          });
          line = strippedLine;

          // M0 Program Pause
          if (words.find(isM0)) {
            log.debug(`M0 Program Pause: line=${x(originalLine)}, sent=${sent}, received=${received}`);

            this.event.trigger('gcode:pause');
            this.workflow.pause({
              data: 'M0',
              msg: this.messageSlot.take() ?? originalLine,
            });
          }

          // M1 Program Pause
          if (words.find(isM1)) {
            log.debug(`M1 Program Pause: line=${x(originalLine)}, sent=${sent}, received=${received}`);

            this.event.trigger('gcode:pause');
            this.workflow.pause({
              data: 'M1',
              msg: this.messageSlot.take() ?? originalLine,
            });
          }

          // M6 Tool Change
          if (words.find(isM6)) {
            log.debug(`M6 Tool Change: line=${x(originalLine)}, sent=${sent}, received=${received}`);

            const toolChangePolicy = config.get('tool.toolChangePolicy', TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS);
            const isManualToolChange = [
              TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
              TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO,
              TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING,
            ].includes(toolChangePolicy);

            if (toolChangePolicy === TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS) {
              // Ignore M6 commands
              line = replaceM6(line, (x) => `(${x})`); // replace with parentheses

              this.event.trigger('gcode:pause');
              this.workflow.pause({
                data: 'M6',
                msg: this.messageSlot.take() ?? originalLine,
              });
            } else if (toolChangePolicy === TOOL_CHANGE_POLICY_SEND_M6_COMMANDS) {
              // Send M6 commands
            } else if (isManualToolChange) {
              // Manual Tool Change
              line = replaceM6(line, (x) => `(${x})`); // replace with parentheses

              this.event.trigger('gcode:pause');
              this.workflow.pause({
                data: 'M6',
                msg: this.messageSlot.take() ?? originalLine,
              });

              this.command('tool:change');
            }
          }

          return line;
        }
      });
      this.sender.on('data', (line = '', context = {}) => {
        if (this.isClose()) {
          log.error(`Serial port "${this.options.port}" is not accessible`);
          return;
        }

        if (this.workflow.state === WORKFLOW_STATE_IDLE) {
          log.error(`Unexpected workflow state: ${this.workflow.state}`);
          return;
        }

        line = String(line).trim();
        if (line.length === 0) {
          log.warn(`Expected non-empty line: N=${this.sender.state.sent}`);
          return;
        }

        this.noteLineWrite(line, true);
        this.connection.write(line + '\n');
        log.silly(`> ${line}`);
      });
      this.sender.on('hold', noop);
      this.sender.on('unhold', noop);
      this.sender.on('start', (startTime) => {
        this.actionTime.senderFinishTime = 0;
      });
      this.sender.on('end', (finishTime) => {
        this.actionTime.senderFinishTime = finishTime;
      });

      // Workflow
      this.workflow = new Workflow();
      this.workflow.on('start', (...args) => {
        this.emit('workflow:state', this.workflow.state);
        this.sender.rewind();
      });
      this.workflow.on('stop', (...args) => {
        this.cancelResumeRestore();
        this.pauseState = null;
        this.clientLinesInFlight = 0;
        this.emit('workflow:state', this.workflow.state);
        this.sender.rewind();
      });
      this.workflow.on('pause', (...args) => {
        this.cancelResumeRestore();
        this.pauseState = { snapshot: null, frozen: false, spindleStopToggles: 0, spindleOnBeforeStop: false };
        // Client lines are refused while running; an answer credited to the program must not leave a count behind
        this.clientLinesInFlight = 0;
        this.emit('workflow:state', this.workflow.state);

        if (args.length > 0) {
          const reason = { ...args[0] };
          this.sender.hold(reason); // Hold reason
        } else {
          this.sender.hold();
        }
      });
      this.workflow.on('resume', (...args) => {
        this.cancelResumeRestore();
        this.pauseState = null;
        this.emit('workflow:state', this.workflow.state);

        // Reset feeder prior to resume program execution
        this.feeder.reset();

        // Resume program execution
        this.sender.unhold();
        this.sender.next();
      });

      // Grbl
      this.runner = new GrblRunner();

      this.runner.on('raw', noop);

      this.runner.on('status', (res) => {
        /**
         * Handle the scenario where a startup message is not received during UART communication.
         * A status query (?) will be issued in the `queryActivity` function.
         */
        if (!this.ready) {
          this.ready = true;

          // Reset the state
          this.clearActionValues();
        }
        if (!this.initialized) {
          this.initialized = true;

          // Initialize controller
          this.initController();
        }

        this.actionMask.queryStatusReport = false;

        if (this.actionMask.replyStatusReport) {
          this.actionMask.replyStatusReport = false;
          this.emit('serialport:read', res.raw);
        }

        // A resume may wait for a client jog to finish
        this.continueResumeRestore(true);

        // Check if the receive buffer is available in the status report
        // @see https://github.com/cncjs/cncjs/issues/115
        // @see https://github.com/cncjs/cncjs/issues/133
        const rx = Number(_.get(res, 'buf.rx', 0)) || 0;
        if (rx > 0) {
          // Do not modify the buffer size when running a G-code program
          if (this.workflow.state !== WORKFLOW_STATE_IDLE) {
            return;
          }

          // Check if the streaming protocol is character-counting streaming protocol
          if (this.sender.sp.type !== SP_TYPE_CHAR_COUNTING) {
            return;
          }

          // Check if the queue is empty
          if (this.sender.sp.dataLength !== 0) {
            return;
          }

          // Deduct the receive buffer length to prevent from buffer overrun
          const bufferSize = (rx - 8); // TODO
          if (bufferSize > this.sender.sp.bufferSize) {
            this.sender.sp.bufferSize = bufferSize;
          }
        }
      });

      this.runner.on('ok', (res) => {
        if (this.actionMask.queryParserState.reply) {
          if (this.actionMask.replyParserState) {
            this.actionMask.replyParserState = false;
            this.emit('serialport:read', res.raw);
          }
          this.actionMask.queryParserState.reply = false;
          return;
        }

        const { hold, sent, received } = this.sender.state;

        if (this.workflow.state === WORKFLOW_STATE_RUNNING) {
          if (hold && (received + 1 >= sent)) {
            log.debug(`Continue sending G-code: hold=${hold}, sent=${sent}, received=${received + 1}`);
            this.sender.unhold();
          }
          this.sender.ack();
          this.sender.next();
          return;
        }

        if ((this.workflow.state === WORKFLOW_STATE_PAUSED) && (received < sent)) {
          if (!hold) {
            log.error('The sender does not hold off during the paused state');
          }
          if (received + 1 >= sent) {
            log.debug(`Stop sending G-code: hold=${hold}, sent=${sent}, received=${received + 1}`);
          }
          this.sender.ack();
          this.sender.next();
          return;
        }

        this.emit('serialport:read', res.raw);
        this.noteClientLineAnswered();

        // A restore line before resuming was acknowledged
        if (this.resumeRestore && this.resumeRestore.step === RESUME_STEP_RESTORE) {
          this.resumeRestore.pendingAcks -= 1;
        }

        // Feeder
        this.feeder.next();

        this.continueResumeRestore();
      });

      this.runner.on('error', (res) => {
        const code = Number(res.message) || undefined;
        const error = _.find(GRBL_ERRORS, { code: code });

        if (this.workflow.state === WORKFLOW_STATE_RUNNING) {
          const ignoreErrors = config.get('state.controller.exception.ignoreErrors');
          const pauseError = !ignoreErrors;
          const { lines, received } = this.sender.state;
          const line = ensureString(lines[received - 1]).trim();
          const ln = received + 1;

          this.emit('serialport:read', `> ${line} (ln=${ln})`);
          if (error) {
            // Grbl v1.1
            this.emit('serialport:read', `error:${code} (${error.message})`);

            if (pauseError) {
              this.workflow.pause({
                err: true,
                msg: `error:${code} (${error.message})`,
              });
            }
          } else {
            // Grbl v0.9
            this.emit('serialport:read', res.raw);

            if (pauseError) {
              this.workflow.pause({
                err: true,
                msg: res.raw,
              });
            }
          }

          this.sender.ack();
          this.sender.next();

          return;
        }

        if (error) {
          // Grbl v1.1
          this.emit('serialport:read', `error:${code} (${error.message})`);
        } else {
          // Grbl v0.9
          this.emit('serialport:read', res.raw);
        }
        this.noteClientLineAnswered();

        if (this.resumeRestore && this.resumeRestore.step === RESUME_STEP_RESTORE) {
          // Do not resume with the spindle or coolant in an unknown state
          this.emit('serialport:read', 'Could not restore the spindle and coolant; the program stays paused.');
          this.cancelResumeRestore();
          return;
        }

        // Feeder
        this.feeder.next();
      });

      this.runner.on('alarm', (res) => {
        const code = Number(res.message) || undefined;
        const alarm = _.find(GRBL_ALARMS, { code: code });

        if (alarm) {
          // Grbl v1.1
          this.emit('serialport:read', `ALARM:${code} (${alarm.message})`);
        } else {
          // Grbl v0.9
          this.emit('serialport:read', res.raw);
        }
      });

      this.runner.on('parserstate', (res) => {
        this.actionMask.queryParserState.state = false;
        this.actionMask.queryParserState.reply = true;

        this.handleParserStateReply(this.parserStateQueries.shift());

        if (this.actionMask.replyParserState) {
          this.emit('serialport:read', res.raw);
        }
      });

      this.runner.on('parameters', (res) => {
        this.emit('serialport:read', res.raw);

        const { name, value } = res;

        if (name === 'PRB') {
          log.debug('[autolevel] PRB parameter received:', value);
          // Machine position
          const {
            x: mposx,
            y: mposy,
            z: mposz,
            a: mposa,
            b: mposb,
            c: mposc,
          } = this.runner.getMachinePosition();

          // Work position
          const {
            x: posx,
            y: posy,
            z: posz,
            a: posa,
            b: posb,
            c: posc,
          } = this.runner.getWorkPosition();

          const wco = {
            x: (Number(mposx) - Number(posx)).toFixed(3),
            y: (Number(mposy) - Number(posy)).toFixed(3),
            z: (Number(mposz) - Number(posz)).toFixed(3),
            a: (Number(mposa) - Number(posa)).toFixed(3),
            b: (Number(mposb) - Number(posb)).toFixed(3),
            c: (Number(mposc) - Number(posc)).toFixed(3),
          };

          // [PRB:0.000,0.000,0.000:0]
          // The `PRB:` probe parameter message includes an additional `:` and suffix value is a boolean.
          // It denotes whether the last probe cycle was successful or not.
          if (value.result === 1) {
            // $13=1 means Grbl reports positions in inches (including PRB)
            // PRB units follow $13 (firmware setting), NOT G20/G21 modal state
            const reportInches = this.runner.settings?.settings?.['$13'] === '1';

            // Convert probe result to work coordinates, then to mm
            // Probe data is always stored in mm for consistent compensation math
            const probedPos = {
              x: ensureFiniteNumber(value.x) - Number(wco.x),
              y: ensureFiniteNumber(value.y) - Number(wco.y),
              z: ensureFiniteNumber(value.z) - Number(wco.z),
            };
            if (reportInches) {
              probedPos.x = in2mm(probedPos.x);
              probedPos.y = in2mm(probedPos.y);
              probedPos.z = in2mm(probedPos.z);
            }

            // Track probe data if probing is active
            log.debug('[autolevel] Checking probe state:', {
              probePoints: this.probeState.probePoints.length,
              probedPositions: this.probeState.probedPositions.length,
              probedPos
            });
            if (this.probeState.probePoints.length > 0 && this.probeState.probedPositions.length < this.probeState.probePoints.length) {
              // Record the measurement at the intended grid node's XY and keep only the
              // measured Z. The reported XY is quantised by the motor steps (a commanded
              // Y60 reads back as 59.999), and mixing quantised readings with exact node
              // values splits one grid line into two 0.001 mm apart: the detected grid
              // spacing collapses and the lattice fills with holes, so compensation
              // subdivides every move into thousands of segments over a broken surface.
              //
              // Probe points carry the units the probe G-code was emitted in, which is
              // the modal state -- $13 governs the PRB report only.
              const isImperial = this.runner.getModalGroup().units === 'G20';
              const gridNode = this.probeState.probePoints[this.probeState.probedPositions.length];
              probedPos.x = isImperial ? in2mm(gridNode.x) : gridNode.x;
              probedPos.y = isImperial ? in2mm(gridNode.y) : gridNode.y;

              const newProbedPositions = [...this.probeState.probedPositions, probedPos];
              const isCompleted = newProbedPositions.length >= this.probeState.probePoints.length;

              if (this.probeState.probedPositions.length === 0) {
                this.probeState.minZ = probedPos.z;
                this.probeState.maxZ = probedPos.z;
              } else {
                this.probeState.minZ = Math.min(this.probeState.minZ, probedPos.z);
                this.probeState.maxZ = Math.max(this.probeState.maxZ, probedPos.z);
              }

              this.probeState.probedPositions = newProbedPositions;

              log.debug(`[autolevel] Probed ${newProbedPositions.length}/${this.probeState.probePoints.length}: posX=${probedPos.x.toFixed(3)}, posY=${probedPos.y.toFixed(3)}, posZ=${probedPos.z.toFixed(3)}`);

              this.emit('autolevel:update', {
                current: newProbedPositions.length,
                total: this.probeState.probePoints.length,
                probedPos: { ...probedPos },
                minZ: this.probeState.minZ,
                maxZ: this.probeState.maxZ,
                maxDeviation: this.probeState.maxZ - this.probeState.minZ,
              });

              if (isCompleted) {
                this.emit('autolevel:complete');
                log.info('[autolevel] Probing completed');
              }
            }
          }
        }
      });

      this.runner.on('feedback', (res) => {
        this.emit('serialport:read', res.raw);
      });

      this.runner.on('settings', (res) => {
        const setting = _.find(GRBL_SETTINGS, { setting: res.name });

        if (!res.message && setting) {
          // Grbl v1.1
          this.emit('serialport:read', `${res.name}=${res.value} (${setting.message}, ${setting.units})`);
        } else {
          // Grbl v0.9
          this.emit('serialport:read', res.raw);
        }
      });

      this.runner.on('startup', (res) => {
        this.emit('serialport:read', res.raw);

        // A reset discards the parser state queries and lines Grbl has not answered yet
        this.parserStateQueries = [];
        this.clientLinesInFlight = 0;

        if (!this.ready) {
          // The startup message always prints upon startup, after a reset, or at program end.
          // Setting the initial state when Grbl has completed re-initializing all systems.
          this.clearActionValues();

          // Set ready flag to true when a startup message has arrived
          this.ready = true;
        }

        if (!this.initialized) {
          this.initialized = true;

          // Initialize controller
          this.initController();
        }
      });

      this.runner.on('others', (res) => {
        this.emit('serialport:read', res.raw);
      });

      // Restrict the function to execute once within the specified time interval, occurring only on the trailing edge of the timeout.
      const queryActivity = _.throttle(() => {
        if (this.isOpen()) {
          this.connection.write('?');
        }
      }, 2000, {
        // For grbl-Mega, it is essential to allow a specific delay before querying the status report to avoid blocking the connection.
        // Therefore, the `leading` option must be set to false.
        // @see https://github.com/cncjs/cncjs/issues/889
        leading: false,
        trailing: true,
      });

      const queryStatusReport = () => {
        // Check the ready flag
        if (!(this.ready)) {
          return;
        }

        const now = new Date().getTime();

        // The status report query (?) is a realtime command, it does not consume the receive buffer.
        const lastQueryTime = this.actionTime.queryStatusReport;
        if (lastQueryTime > 0) {
          const timespan = Math.abs(now - lastQueryTime);
          const toleranceTime = 5000; // 5 seconds

          // Check if it has not been updated for a long time
          if (timespan >= toleranceTime) {
            log.debug(`Continue status report query: timespan=${timespan}ms`);
            this.actionMask.queryStatusReport = false;
          }
        }

        if (this.actionMask.queryStatusReport) {
          return;
        }

        if (this.isOpen()) {
          this.actionMask.queryStatusReport = true;
          this.actionTime.queryStatusReport = now;
          this.connection.write('?');
        }
      };

      const queryParserState = _.throttle(() => {
        // Check the ready flag
        if (!(this.ready)) {
          return;
        }

        const now = new Date().getTime();

        // Do not force query parser state ($G) when running a G-code program,
        // it will consume 3 bytes from the receive buffer in each time period.
        // @see https://github.com/cncjs/cncjs/issues/176
        // @see https://github.com/cncjs/cncjs/issues/186
        if ((this.workflow.state === WORKFLOW_STATE_IDLE) && this.runner.isIdle()) {
          const lastQueryTime = this.actionTime.queryParserState;
          if (lastQueryTime > 0) {
            const timespan = Math.abs(now - lastQueryTime);
            const toleranceTime = 10000; // 10 seconds

            // Check if it has not been updated for a long time
            if (timespan >= toleranceTime) {
              log.debug(`Continue parser state query: timespan=${timespan}ms`);
              this.actionMask.queryParserState.state = false;
              this.actionMask.queryParserState.reply = false;
            }
          }
        }

        if (this.actionMask.queryParserState.state || this.actionMask.queryParserState.reply) {
          return;
        }

        this.requestParserState();
      }, 500);

      this.queryTimer = setInterval(() => {
        if (this.isClose()) {
          // Serial port is closed
          return;
        }

        // Feeder
        if (this.feeder.peek()) {
          this.emit('feeder:status', this.feeder.toJSON());
        }

        // Sender
        if (this.sender.peek()) {
          this.emit('sender:status', this.sender.toJSON());
        }

        const zeroOffset = _.isEqual(
          this.runner.getWorkPosition(this.state),
          this.runner.getWorkPosition(this.runner.state)
        );

        // Grbl settings
        if (this.settings !== this.runner.settings) {
          this.settings = this.runner.settings;
          this.emit('controller:settings', GRBL, this.settings);
          this.emit('Grbl:settings', this.settings); // Backward compatibility
        }

        // Grbl state
        if (this.state !== this.runner.state) {
          this.state = this.runner.state;
          this.emit('controller:state', GRBL, this.state);
          this.emit('Grbl:state', this.state); // Backward compatibility
        }

        // Check the ready flag
        if (!(this.ready)) {
          queryActivity();
          return;
        }

        // ? - Status Report
        queryStatusReport();

        // $G - Parser State
        queryParserState();

        // Check if the machine has stopped movement after completion
        if (this.actionTime.senderFinishTime > 0) {
          const machineIdle = zeroOffset && this.runner.isIdle();
          const now = new Date().getTime();
          const timespan = Math.abs(now - this.actionTime.senderFinishTime);
          const toleranceTime = 500; // in milliseconds

          if (!machineIdle) {
            // Extend the sender finish time
            this.actionTime.senderFinishTime = now;
          } else if (timespan > toleranceTime) {
            log.silly(`Finished sending G-code: timespan=${timespan}`);

            this.actionTime.senderFinishTime = 0;

            // Stop workflow
            this.command('gcode:stop');
          }
        }
      }, 250);
    }

    async initController() {
      // https://github.com/cncjs/cncjs/issues/206
      // $13=0 (report in mm)
      // $13=1 (report in inches)
      this.writeln('$$');

      await delay(50);
      this.event.trigger('controller:ready');
    }

    populateContext(context) {
      // Machine position
      const {
        x: mposx,
        y: mposy,
        z: mposz,
        a: mposa,
        b: mposb,
        c: mposc
      } = this.runner.getMachinePosition();

      // Work position
      const {
        x: posx,
        y: posy,
        z: posz,
        a: posa,
        b: posb,
        c: posc
      } = this.runner.getWorkPosition();

      // Modal group
      const modal = this.runner.getModalGroup();

      // Tool
      const tool = this.runner.getTool();

      // G-code parameters
      const parameters = this.runner.getParameters();

      return Object.assign(context || {}, {
        // User-defined global variables
        global: this.sharedContext,

        // Bounding box
        xmin: Number(context.xmin) || 0,
        xmax: Number(context.xmax) || 0,
        ymin: Number(context.ymin) || 0,
        ymax: Number(context.ymax) || 0,
        zmin: Number(context.zmin) || 0,
        zmax: Number(context.zmax) || 0,

        // Machine position
        mposx: Number(mposx) || 0,
        mposy: Number(mposy) || 0,
        mposz: Number(mposz) || 0,
        mposa: Number(mposa) || 0,
        mposb: Number(mposb) || 0,
        mposc: Number(mposc) || 0,

        // Work position
        posx: Number(posx) || 0,
        posy: Number(posy) || 0,
        posz: Number(posz) || 0,
        posa: Number(posa) || 0,
        posb: Number(posb) || 0,
        posc: Number(posc) || 0,

        // Modal group
        modal: {
          motion: modal.motion,
          wcs: modal.wcs,
          plane: modal.plane,
          units: modal.units,
          distance: modal.distance,
          feedrate: modal.feedrate,
          program: modal.program,
          spindle: modal.spindle,
          // M7 and M8 may be active at the same time, but a modal group violation might occur when issuing M7 and M8 together on the same line. Using the new line character (\n) to separate lines can avoid this issue.
          coolant: ensureArray(modal.coolant).join('\n'),
        },

        // Tool
        tool: Number(tool) || 0,

        // G-code parameters
        params: parameters,

        // Global objects
        ...globalObjects,
      });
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
      this.parserStateQueries = [];
    }

    destroy() {
      if (this.queryTimer) {
        clearInterval(this.queryTimer);
        this.queryTimer = null;
      }

      this.cancelResumeRestore();

      if (this.runner) {
        this.runner.removeAllListeners();
        this.runner = null;
      }

      this.sockets = {};

      if (this.connection) {
        this.connection = null;
      }

      if (this.messageSlot) {
        this.messageSlot = null;
      }

      if (this.event) {
        this.event = null;
      }

      if (this.feeder) {
        this.feeder = null;
      }

      if (this.sender) {
        this.sender = null;
      }

      if (this.workflow) {
        this.workflow = null;
      }
    }

    get status() {
      return {
        port: this.options.port,
        baudrate: this.options.baudrate,
        rtscts: this.options.rtscts,
        sockets: Object.keys(this.sockets),
        ready: this.ready,
        controller: {
          type: this.type,
          settings: this.settings,
          state: this.state
        },
        feeder: this.feeder.toJSON(),
        sender: this.sender.toJSON(),
        workflow: {
          state: this.workflow.state
        }
      };
    }

    open(callback = noop) {
      const { port, baudrate, pin } = this.options;

      // Assertion check
      if (this.isOpen()) {
        log.error(`Cannot open serial port "${port}"`);
        return;
      }

      this.connection.on('data', this.connectionEventListener.data);
      this.connection.on('close', this.connectionEventListener.close);
      this.connection.on('error', this.connectionEventListener.error);

      this.connection.open(async (err) => {
        if (err) {
          log.error(`Error opening serial port "${port}":`, err);
          this.emit('serialport:error', { err: err, port: port });
          callback(err); // notify error
          return;
        }

        let setOptions = null;
        try {
          // Set DTR and RTS control flags if they exist
          if (typeof pin?.dtr === 'boolean') {
            setOptions = {
              ...setOptions,
              dtr: pin?.dtr,
            };
          }
          if (typeof pin?.rts === 'boolean') {
            setOptions = {
              ...setOptions,
              rts: pin?.rts,
            };
          }

          if (setOptions) {
            await delay(100);
            await this.connection.port.set(setOptions);
            await delay(100);
          }
        } catch (err) {
          log.error('Failed to set control flags:', { err, port });
        }

        this.emit('serialport:open', {
          port: port,
          baudrate: baudrate,
          controllerType: this.type,
          inuse: true
        });

        // Emit a change event to all connected sockets
        if (this.engine.io) {
          this.engine.io.emit('serialport:change', {
            port: port,
            inuse: true
          });
        }

        callback(); // register controller

        log.debug(`Connected to serial port "${port}"`);

        this.workflow.stop();

        // Clear action values
        this.clearActionValues();

        if (this.sender.state.gcode) {
          // Unload G-code
          this.command('unload');
        }
      });
    }

    close(callback, { lost = false } = {}) {
      const { port } = this.options;

      // Assertion check
      if (!this.connection) {
        const err = `Serial port "${port}" is not available`;
        callback(new Error(err));
        return;
      }

      // Stop status query
      this.ready = false;

      // Drop a resume that waits for the spindle
      this.cancelResumeRestore();
      this.pauseState = null;
      this.clientLinesInFlight = 0;

      // Clear initialized flag
      this.initialized = false;

      this.emit('serialport:close', {
        port: port,
        inuse: false,
        lost: lost
      });

      // Emit a change event to all connected sockets
      if (this.engine.io) {
        this.engine.io.emit('serialport:change', {
          port: port,
          inuse: false
        });
      }

      if (this.isClose()) {
        callback(null);
        return;
      }

      this.connection.removeAllListeners();
      this.connection.close(callback);
    }

    isOpen() {
      return this.connection && this.connection.isOpen;
    }

    isClose() {
      return !(this.isOpen());
    }

    /**
     * @brief Collects the job and controller state that decides whether commands from clients may reach the controller.
     * @return the arguments for getClientCommandPolicy and isPausedProgramPending
     */
    getClientCommandState() {
      // Grbl does not parse new lines while in a feed hold, and a paused program can still have
      // lines in Grbl's receive buffer and planner. A line written now would run after them,
      // inside the program, once the program resumes.
      return {
        workflowState: this.workflow.state,
        machineIdle: this.runner.isIdle(),
        // A jog runs, and Grbl has answered the last jog line (so at most one jog waits in Grbl)
        machineJogging: (_.get(this.runner, 'state.status.activeState') === GRBL_ACTIVE_STATE_JOG) && (this.clientLinesInFlight === 0),
        senderState: this.sender.state,
        feederPending: this.feeder.isPending(),
        pauseReason: this.sender.state.holdReason,
      };
    }

    /**
     * @brief Decides whether commands from clients may reach the controller in the current job state.
     * @return one of the CLIENT_COMMAND_POLICY_* values (allowed, running, paused-pending, paused-locked, paused-jogging)
     */
    getClientCommandPolicy() {
      return resolveClientCommandPolicy(this.getClientCommandState());
    }

    /**
     * @brief Checks whether a paused program is still pending in the controller, so that a line command from a client would run inside the program once it resumes.
     * @return true when the job is paused and the controller still holds part of it
     */
    isPausedProgramPending() {
      return checkPausedProgramPending(this.getClientCommandState());
    }

    /**
     * @brief Adds a hint to the refusal of a client line: during a feed hold, Grbl's spindle stop override is the way to stop or restore the spindle.
     * @param line - the refused G-code
     * @param policy - the CLIENT_COMMAND_POLICY_* value that caused the refusal
     * @return the hint, or an empty string
     */
    getClientCommandRefusalHint(line, policy) {
      const activeState = _.get(this.runner, 'state.status.activeState');
      if (policy === CLIENT_COMMAND_POLICY_PAUSED_PENDING && activeState === GRBL_ACTIVE_STATE_HOLD && hasSpindleCommand(line)) {
        return 'To stop or restore the spindle during a feed hold, use the M3, M4 and M5 buttons of the Spindle widget, which send the spindle stop override.';
      }
      return '';
    }

    /**
     * @brief Records a line about to be written to Grbl: a parser state ($G) query, or a line that may change Grbl's state.
     * @param line - the line, without its line ending
     * @param fromProgram - true when the line is part of the running program (written by the sender)
     */
    noteLineWrite(line, fromProgram) {
      if (line === '$G') {
        this.noteParserStateQuery();
        return;
      }

      this.lineSeq += 1;
      if (!fromProgram) {
        this.clientLinesInFlight += 1;
      }

      // From now on Grbl's parser state no longer shows where the paused program stopped
      if (!fromProgram && this.pauseState && this.workflow.isPaused()) {
        this.pauseState.frozen = true;
      }
    }

    /**
     * @brief Records that Grbl answered (ok or error) a line from a client or the feeder.
     */
    noteClientLineAnswered() {
      this.clientLinesInFlight = Math.max(0, this.clientLinesInFlight - 1);
    }

    /**
     * @brief Checks whether a line from a client or the feeder is queued or waits for Grbl's answer.
     * @return true while the feeder has lines queued or a written line is unanswered
     */
    isClientLineInFlight() {
      return this.feeder.isPending() || (this.clientLinesInFlight > 0);
    }

    /**
     * @brief Records a parser state ($G) query about to be written, so that its reply can be matched to what Grbl had received before it.
     */
    noteParserStateQuery() {
      const { sent, received } = this.sender.state;
      this.parserStateQueries.push({
        lineSeq: this.lineSeq,
        // Every program line sent before the pause has been parsed, and nothing else was fed
        settled: this.workflow.isPaused() && (received >= sent) && !this.feeder.isPending(),
        frozen: this.pauseState ? this.pauseState.frozen : true,
      });
    }

    /**
     * @brief Writes a parser state ($G) query.
     */
    requestParserState() {
      if (!this.isOpen()) {
        return;
      }

      this.actionMask.queryParserState.state = true;
      this.actionMask.queryParserState.reply = false;
      this.actionTime.queryParserState = new Date().getTime();
      this.noteParserStateQuery();
      this.connection.write('$G\n');
    }

    /**
     * @brief Takes the spindle and coolant state from a parser state reply: as the paused program's state, or as the current state a waiting resume needs.
     * @param query - the query the reply answers (see noteParserStateQuery), or undefined when unknown
     */
    handleParserStateReply(query) {
      if (!query) {
        return;
      }

      const spindleState = toSpindleState(_.get(this.runner, 'state.parserstate'));

      // The reply reflects every line written so far (and no line was written since)
      const isCurrent = (query.lineSeq === this.lineSeq);

      if (this.pauseState && this.workflow.isPaused() && query.settled && !query.frozen && isCurrent && spindleState) {
        this.pauseState.snapshot = spindleState;
      }

      if (this.resumeRestore && this.resumeRestore.step === RESUME_STEP_SYNC && isCurrent && !this.feeder.isPending()) {
        this.restoreSpindleBeforeResume(spindleState);
      }
    }

    /**
     * @brief Records a spindle stop override toggle (0x9E) written while the paused program is in a feed hold.
     */
    noteSpindleStopToggle() {
      const activeState = _.get(this.runner, 'state.status.activeState');
      if (!this.pauseState || !this.workflow.isPaused() || this.resumeRestore || activeState !== GRBL_ACTIVE_STATE_HOLD) {
        return;
      }

      // A toggle from an even count stops the spindle, but Grbl only does so when it is running.
      // Take that from the status report: a parser state ($G) reply waits behind the queued program.
      if ((this.pauseState.spindleStopToggles % 2) === 0) {
        const accessoryState = String(_.get(this.runner, 'state.status.accessoryState') || '');
        this.pauseState.spindleOnBeforeStop = /[SC]/.test(accessoryState);
      }
      this.pauseState.spindleStopToggles += 1;
    }

    /**
     * @brief Checks whether the spindle stop override stopped the spindle during the current feed hold.
     * @return true when the override was toggled an odd number of times and Grbl reported the spindle running when it was stopped
     */
    isSpindleStoppedByOverride() {
      return Boolean(this.pauseState) &&
        (this.pauseState.spindleStopToggles % 2) === 1 &&
        this.pauseState.spindleOnBeforeStop === true;
    }

    /**
     * @brief Resumes the paused program, after restoring the spindle and coolant when they were changed during the pause.
     */
    resumeProgram() {
      if (this.resumeRestore) {
        log.debug(`Resume is already waiting for the spindle: step=${this.resumeRestore.step}`);
        return;
      }

      if (!this.workflow.isPaused() || !this.pauseState) {
        this.finishResume();
        return;
      }

      const spinUpDelay = getSpindleSpinUpDelay(config.get('state.controller.spindleSpinUpDelay'));
      const activeState = _.get(this.runner, 'state.status.activeState');

      // A jog or line a client sent during the pause (e.g. at a tool change) is still executing.
      // Grbl would reject the program's G-code while jogging (error:9), so wait until it is done.
      if (activeState === GRBL_ACTIVE_STATE_JOG || this.isClientLineInFlight()) {
        this.resumeRestore = { step: RESUME_STEP_SETTLE, timer: null, drainedAt: 0 };
        this.emit('serialport:read', 'Waiting for the jog or command in progress to finish before resuming the program.');
        this.continueResumeRestore(false);
        return;
      }

      // Feed hold: release the spindle stop override, then give the spindle time to spin up.
      // Grbl restores the spindle on cycle start too, but continues without waiting for it.
      if (activeState === GRBL_ACTIVE_STATE_HOLD && this.isSpindleStoppedByOverride()) {
        this.resumeRestore = { step: RESUME_STEP_SPIN_UP, timer: null };
        this.pauseState.spindleStopToggles = 0;
        this.emit('serialport:read', `Restoring the spindle; resuming the program in ${spinUpDelay} s.`);
        this.write('\x9e');
        this.resumeRestore.timer = setTimeout(() => this.finishResume(), spinUpDelay * 1000);
        return;
      }

      // Idle at the pause, and lines were sent since: bring the spindle and coolant back to
      // the program's state once a parser state shows what those lines changed.
      if (activeState === GRBL_ACTIVE_STATE_IDLE && this.pauseState.frozen && this.pauseState.snapshot) {
        this.resumeRestore = { step: RESUME_STEP_SYNC, timer: null };
        this.continueResumeRestore();
        return;
      }

      this.finishResume();
    }

    /**
     * @brief Sends the spindle and coolant commands that bring the controller back to the paused program's state, or resumes when nothing changed.
     * @param current - the current spindle state (see toSpindleState), or null when unknown, which restores the whole snapshot
     */
    restoreSpindleBeforeResume(current) {
      if (!this.resumeRestore || this.resumeRestore.step !== RESUME_STEP_SYNC) {
        return;
      }

      clearTimeout(this.resumeRestore.timer);
      this.resumeRestore.timer = null;

      const spinUpDelay = getSpindleSpinUpDelay(config.get('state.controller.spindleSpinUpDelay'));
      const lines = getSpindleRestoreCommands(this.pauseState && this.pauseState.snapshot, current, spinUpDelay);
      if (lines.length === 0) {
        this.finishResume();
        return;
      }

      this.resumeRestore.step = RESUME_STEP_RESTORE;
      // The feeder is no longer pending once its last line is sent, so count acknowledgements
      this.resumeRestore.pendingAcks = lines.length;
      this.emit('serialport:read', `Restoring the spindle and coolant before resuming the program: ${lines.join(', ')}`);
      this.feeder.feed(lines);
      if (!this.feeder.isPending()) {
        this.feeder.next();
      }
    }

    /**
     * @brief Moves a waiting resume on: resumes once client lines sent during the pause have finished, asks for the parser state once the lines written during the pause are acknowledged, or resumes once the restore commands are acknowledged.
     * @param fromStatusReport - true when called for a status report, which tells whether Grbl is still jogging
     */
    continueResumeRestore(fromStatusReport = false) {
      if (!this.resumeRestore) {
        return;
      }

      if (this.resumeRestore.step === RESUME_STEP_SETTLE) {
        if (this.isClientLineInFlight()) {
          this.resumeRestore.drainedAt = 0;
          return;
        }
        // Only a status report queried after the last client line was acknowledged shows
        // whether that line (a jog) is still executing
        if (!this.resumeRestore.drainedAt) {
          this.resumeRestore.drainedAt = new Date().getTime();
          return;
        }
        const activeState = _.get(this.runner, 'state.status.activeState');
        const isCurrent = (this.actionTime.queryStatusReport > this.resumeRestore.drainedAt);
        if (!fromStatusReport || !isCurrent || activeState === GRBL_ACTIVE_STATE_JOG) {
          return;
        }
        this.resumeRestore = null;
        this.resumeProgram();
        return;
      }

      if (this.resumeRestore.step === RESUME_STEP_SYNC) {
        if (this.feeder.isPending()) {
          return;
        }

        const isQueued = this.parserStateQueries.some(query => query.lineSeq === this.lineSeq);
        if (!isQueued) {
          this.requestParserState();
        }
        // Without a reply, restore the whole snapshot rather than wait forever
        if (!this.resumeRestore.timer) {
          this.resumeRestore.timer = setTimeout(() => this.restoreSpindleBeforeResume(null), RESUME_SYNC_TIMEOUT);
        }
        return;
      }

      // Every restore line is acknowledged; the dwell after spinning up is acknowledged when it ends
      if (this.resumeRestore.step === RESUME_STEP_RESTORE && this.resumeRestore.pendingAcks <= 0) {
        this.finishResume();
      }
    }

    /**
     * @brief Resumes program execution.
     */
    finishResume() {
      this.cancelResumeRestore();
      this.write('~');
      this.workflow.resume();
    }

    /**
     * @brief Drops a resume that waits for the spindle; the program stays paused. Restore commands not yet sent are discarded.
     */
    cancelResumeRestore() {
      if (!this.resumeRestore) {
        return;
      }

      const { step, timer } = this.resumeRestore;
      this.resumeRestore = null;
      clearTimeout(timer);

      if (step === RESUME_STEP_RESTORE) {
        this.feeder.reset();
      }
    }

    addConnection(socket) {
      if (!socket) {
        log.error('The socket parameter is not specified');
        return;
      }

      log.debug(`Add socket connection: id=${socket.id}`);
      this.sockets[socket.id] = socket;

      //
      // Send data to newly connected client
      //
      if (this.isOpen()) {
        socket.emit('serialport:open', {
          port: this.options.port,
          baudrate: this.options.baudrate,
          controllerType: this.type,
          inuse: true
        });
      }
      if (!_.isEmpty(this.settings)) {
        // controller settings
        socket.emit('controller:settings', GRBL, this.settings);
        socket.emit('Grbl:settings', this.settings); // Backward compatibility
      }
      if (!_.isEmpty(this.state)) {
        // controller state
        socket.emit('controller:state', GRBL, this.state);
        socket.emit('Grbl:state', this.state); // Backward compatibility
      }
      if (this.feeder) {
        // feeder status
        socket.emit('feeder:status', this.feeder.toJSON());
      }
      if (this.sender) {
        // sender status
        socket.emit('sender:status', this.sender.toJSON());

        const { name, gcode, context } = this.sender.state;
        if (gcode) {
          socket.emit('gcode:load', name, gcode, context);
        }
      }
      if (this.workflow) {
        // workflow state
        socket.emit('workflow:state', this.workflow.state);
      }
    }

    removeConnection(socket) {
      if (!socket) {
        log.error('The socket parameter is not specified');
        return;
      }

      log.debug(`Remove socket connection: id=${socket.id}`);
      this.sockets[socket.id] = undefined;
      delete this.sockets[socket.id];
    }

    emit(eventName, ...args) {
      Object.keys(this.sockets).forEach(id => {
        const socket = this.sockets[id];
        socket.emit(eventName, ...args);
      });
    }

    command(cmd, ...args) {
      const handler = {
        'gcode:load': () => {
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
          const ok = this.sender.load(name, gcode + '\n' + dwell, context);
          if (!ok) {
            callback(new Error(`Invalid G-code: name=${name}`));
            return;
          }

          this.emit('gcode:load', name, this.sender.state.gcode, context);
          this.event.trigger('gcode:load');

          log.debug(`Load G-code: name="${this.sender.state.name}", size=${this.sender.state.gcode.length}, total=${this.sender.state.total}`);

          this.workflow.stop();

          callback(null, this.sender.toJSON());
        },
        'gcode:unload': () => {
          this.workflow.stop();

          // Sender
          this.sender.unload();

          this.emit('gcode:unload');
          this.event.trigger('gcode:unload');
        },
        'start': () => {
          log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
          this.command('gcode:start');
        },
        'gcode:start': () => {
          this.event.trigger('gcode:start');

          this.workflow.start();

          // Feeder
          this.feeder.reset();

          // Sender
          this.sender.next();
        },
        'stop': () => {
          log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
          this.command('gcode:stop', ...args);
        },
        // @param {object} options The options object.
        // @param {boolean} [options.force] Whether to force stop a G-code program. Defaults to false.
        'gcode:stop': async () => {
          this.event.trigger('gcode:stop');

          this.workflow.stop();

          const [options] = args;
          const { force = false } = { ...options };
          if (force) {
            let activeState;

            activeState = _.get(this.state, 'status.activeState', '');
            if (activeState === GRBL_ACTIVE_STATE_RUN) {
              this.write('!'); // hold
            }

            await delay(500); // delay 500ms

            activeState = _.get(this.state, 'status.activeState', '');
            if (activeState === GRBL_ACTIVE_STATE_HOLD) {
              this.write('\x18'); // ^x
            }
          }
        },
        'pause': () => {
          log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
          this.command('gcode:pause');
        },
        'gcode:pause': () => {
          this.event.trigger('gcode:pause');

          // Pausing while a resume waits for the spindle keeps the program paused
          this.cancelResumeRestore();
          this.workflow.pause();
          this.write('!');
        },
        'resume': () => {
          log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
          this.command('gcode:resume');
        },
        'gcode:resume': () => {
          this.event.trigger('gcode:resume');

          this.resumeProgram();
        },
        'feeder:feed': () => {
          const [commands, context] = args;
          this.command('gcode', commands, context);
        },
        'feeder:start': () => {
          if (this.workflow.state === WORKFLOW_STATE_RUNNING) {
            return;
          }
          this.write('~');
          this.feeder.unhold();
          this.feeder.next();
        },
        'feeder:stop': () => {
          this.feeder.reset();
        },
        'feedhold': () => {
          this.event.trigger('feedhold');

          this.cancelResumeRestore();

          this.write('!');
        },
        'cyclestart': () => {
          this.event.trigger('cyclestart');

          this.write('~');
        },
        'statusreport': () => {
          this.write('?');
        },
        'homing': () => {
          this.event.trigger('homing');

          this.writeln('$H');
        },
        'sleep': () => {
          this.event.trigger('sleep');

          this.writeln('$SLP');
        },
        'unlock': () => {
          this.writeln('$X');
        },
        'reset': () => {
          this.cancelResumeRestore();
          this.workflow.stop();

          this.feeder.reset();

          this.write('\x18'); // ^x
        },
        'jogCancel': () => {
          // https://github.com/gnea/grbl/blob/master/doc/markdown/jogging.md
          this.write('\x85');
        },
        // Feed Overrides
        // @param {number} value The amount of percentage increase or decrease.
        //   0: Set 100% of programmed rate.
        //  10: Increase 10%
        // -10: Decrease 10%
        //   1: Increase 1%
        //  -1: Decrease 1%
        'feedOverride': () => {
          const [value] = args;

          if (value === 0) {
            this.write('\x90');
          } else if (value === 10) {
            this.write('\x91');
          } else if (value === -10) {
            this.write('\x92');
          } else if (value === 1) {
            this.write('\x93');
          } else if (value === -1) {
            this.write('\x94');
          }
        },
        // Spindle Speed Overrides
        // @param {number} value The amount of percentage increase or decrease.
        //   0: Set 100% of programmed spindle speed
        //  10: Increase 10%
        // -10: Decrease 10%
        //   1: Increase 1%
        //  -1: Decrease 1%
        'spindleOverride': () => {
          const [value] = args;

          if (value === 0) {
            this.write('\x99');
          } else if (value === 10) {
            this.write('\x9a');
          } else if (value === -10) {
            this.write('\x9b');
          } else if (value === 1) {
            this.write('\x9c');
          } else if (value === -1) {
            this.write('\x9d');
          }
        },
        // Rapid Overrides
        // @param {number} value A percentage value of 25, 50, or 100. A value of zero will reset to 100%.
        // 100: Set to 100% full rapid rate.
        //  50: Set to 50% of rapid rate.
        //  25: Set to 25% of rapid rate.
        'rapidOverride': () => {
          const [value] = args;

          if (value === 0 || value === 100) {
            this.write('\x95');
          } else if (value === 50) {
            this.write('\x96');
          } else if (value === 25) {
            this.write('\x97');
          }
        },
        // Toggle Spindle Stop (Grbl v1.1 realtime command 0x9E).
        // Grbl only acts on it in the Hold state: the first toggle stops the spindle without
        // changing the parser state, the second restores it. Resuming (cycle start) while the
        // spindle is stopped restores it and waits for it to spin up before moving.
        'spindleStopOverride': () => {
          if (this.resumeRestore) {
            // Toggling now would stop the spindle the resume is waiting for
            this.emit('serialport:read', 'The spindle is being restored for the resume; pause the program to toggle the spindle.');
            return;
          }
          this.write('\x9e');
        },
        'lasertest:on': () => {
          const [power = 0, duration = 0, maxS = 1000] = args;
          const commands = [
            // https://github.com/gnea/grbl/wiki/Grbl-v1.1-Laser-Mode
            // The laser will only turn on when Grbl is in a G1, G2, or G3 motion mode.
            'G1F1',
            'M3S' + ensurePositiveNumber(maxS * (power / 100))
          ];
          if (duration > 0) {
            commands.push('G4P' + ensurePositiveNumber(duration / 1000));
            commands.push('M5S0');
          }
          this.command('gcode', commands);
        },
        'lasertest:off': () => {
          const commands = [
            'M5S0'
          ];
          this.command('gcode', commands);
        },
        'gcode': () => {
          const [commands, context] = args;
          const data = ensureArray(commands)
            .join('\n')
            .split(/\r?\n/)
            .filter(line => {
              if (typeof line !== 'string') {
                return false;
              }

              return line.trim().length > 0;
            });

          this.feeder.feed(data, context);

          if (!this.feeder.isPending()) {
            this.feeder.next();
          }
        },
        'macro:run': () => {
          let [id, context = {}, callback = noop] = args;
          if (typeof context === 'function') {
            callback = context;
            context = {};
          }

          const macros = config.get('macros');
          const macro = _.find(macros, { id: id });

          if (!macro) {
            log.error(`Cannot find the macro: id=${id}`);
            return;
          }

          this.event.trigger('macro:run');

          this.command('gcode', macro.content, context);
          callback(null);
        },
        'macro:load': () => {
          let [id, context = {}, callback = noop] = args;
          if (typeof context === 'function') {
            callback = context;
            context = {};
          }

          const macros = config.get('macros');
          const macro = _.find(macros, { id: id });

          if (!macro) {
            log.error(`Cannot find the macro: id=${id}`);
            return;
          }

          this.event.trigger('macro:load');

          this.command('gcode:load', macro.name, macro.content, context, callback);
        },
        'watchdir:load': () => {
          const [file, callback = noop] = args;
          const context = {}; // empty context

          monitor.readFile(file, (err, data) => {
            if (err) {
              callback(err);
              return;
            }

            this.command('gcode:load', file, data, context, callback);
          });
        },
        'tool:change': () => {
          const modal = this.runner.getModalGroup();
          const units = {
            'G20': IMPERIAL_UNITS,
            'G21': METRIC_UNITS,
          }[modal.units];
          const toolChangePolicy = config.get('tool.toolChangePolicy', TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS);
          const toolChangeX = mapPositionToUnits(config.get('tool.toolChangeX', 0), units);
          const toolChangeY = mapPositionToUnits(config.get('tool.toolChangeY', 0), units);
          const toolChangeZ = mapPositionToUnits(config.get('tool.toolChangeZ', 0), units);
          const toolProbeX = mapPositionToUnits(config.get('tool.toolProbeX', 0), units);
          const toolProbeY = mapPositionToUnits(config.get('tool.toolProbeY', 0), units);
          const toolProbeZ = mapPositionToUnits(config.get('tool.toolProbeZ', 0), units);
          const toolProbeCustomCommands = ensureString(config.get('tool.toolProbeCustomCommands')).split('\n');
          const toolProbeCommand = config.get('tool.toolProbeCommand', 'G38.2');
          const toolProbeDistance = mapValueToUnits(config.get('tool.toolProbeDistance', 1), units);
          const toolProbeFeedrate = mapValueToUnits(config.get('tool.toolProbeFeedrate', 10), units);
          const touchPlateHeight = mapValueToUnits(config.get('tool.touchPlateHeight', 0), units);

          const context = {
            'tool_change_x': toolChangeX,
            'tool_change_y': toolChangeY,
            'tool_change_z': toolChangeZ,
            'tool_probe_x': toolProbeX,
            'tool_probe_y': toolProbeY,
            'tool_probe_z': toolProbeZ,
            'tool_probe_command': toolProbeCommand,
            'tool_probe_distance': toolProbeDistance,
            'tool_probe_feedrate': toolProbeFeedrate,
            'touch_plate_height': touchPlateHeight,

            // internal functions
            'mapWCSToPValue': function (wcs) {
              return {
                'G54': 1,
                'G55': 2,
                'G56': 3,
                'G57': 4,
                'G58': 5,
                'G59': 6,
              }[wcs] || 0;
            },
          };

          const lines = [];

          // Wait until the planner queue is empty
          lines.push('%wait');

          // Remember original position and spindle state
          lines.push('%_posx=posx');
          lines.push('%_posy=posy');
          lines.push('%_posz=posz');
          lines.push('%_modal_spindle=modal.spindle');

          // Stop the spindle
          lines.push('M5');

          // Absolute positioning
          lines.push('G90');

          // Move to the tool change position
          lines.push('G53 G0 Z[tool_change_z]');
          lines.push('G53 G0 X[tool_change_x] Y[tool_change_y]');
          lines.push('%wait');

          // Prompt the user to change the tool
          lines.push('%msg Tool Change T[tool]');
          lines.push('M0');

          // Move to the tool probe position
          lines.push('G53 G0 X[tool_probe_x] Y[tool_probe_y]');
          lines.push('G53 G0 Z[tool_probe_z]');
          lines.push('%wait');

          if (toolChangePolicy === TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS) {
            // Probe the tool
            lines.push('G91 [tool_probe_command] F[tool_probe_feedrate] Z[tool_probe_z - mposz - tool_probe_distance]');
            // Set coordinate system offset
            lines.push('G10 L20 P[mapWCSToPValue(modal.wcs)] Z[touch_plate_height]');
          } else if (toolChangePolicy === TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO) {
            // Probe the tool
            lines.push('G91 [tool_probe_command] F[tool_probe_feedrate] Z[tool_probe_z - mposz - tool_probe_distance]');
            // Pause for 1 second
            lines.push('%wait 1');
            // Set tool length offset
            lines.push('G43.1 Z[posz - touch_plate_height]');
          } else if (toolChangePolicy === TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING) {
            lines.push(...toolProbeCustomCommands);
          }

          // Move to the tool change position
          lines.push('G53 G0 Z[tool_change_z]');
          lines.push('G53 G0 X[tool_change_x] Y[tool_change_y]');
          lines.push('%wait');

          // Prompt the user to restart the spindle
          lines.push('%msg Restart Spindle');
          lines.push('M0');

          // Restore the position and spindle state
          lines.push('G90');
          lines.push('G0 X[_posx] Y[_posy]');
          lines.push('G0 Z[_posz]');
          lines.push('[_modal_spindle]');

          // Wait 5 seconds for the spindle to speed up
          lines.push('%wait 5');

          this.command('gcode', lines, context);
        },
        'autolevel:start': () => {
          const [params = {}] = args;
          const {
            mode = 'full',
            startX,
            endX,
            stepX,
            startY,
            endY,
            stepY,
            clearanceZ,
            startZ,
            endZ,
            feedrate,
            scanDirection = 'x',
            scanPattern = 'raster',
          } = params;

          if (mode === 'test') {
            // Test mode: single probe at current XY position, no probe results
            const testGCode = [
              'G90',
              `G0 Z${clearanceZ}`,
              `G0 Z${startZ}`,
              `G38.2 Z${endZ} F${feedrate}`,
              `G0 Z${clearanceZ}`,
            ];
            log.info(`[autolevel:start] Test probe: clearanceZ=${clearanceZ}, startZ=${startZ}, endZ=${endZ}, F=${feedrate}`);
            this.command('gcode', testGCode);
            return;
          }

          // Full mode: multi-point probe grid
          const probePoints = autolevel.createProbeXYPoints({
            startX,
            endX,
            stepX,
            startY,
            endY,
            stepY,
            scanDirection,
            scanPattern,
          });

          // Reset probe state
          this.probeState = {
            probedPositions: [],
            probePoints,
            minZ: null,
            maxZ: null,
            config: {
              startX,
              endX,
              stepX,
              startY,
              endY,
              stepY,
              clearanceZ,
              startZ,
              endZ,
              feedrate,
            },
          };

          log.info(`[autolevel:start] Start probing with ${probePoints.length} points`);

          // Generate probe G-code
          const probeGCodes = [];
          probePoints.forEach((point, index) => {
            const { x, y } = point;

            probeGCodes.push(`(Auto Level: probing point ${index})`);

            probeGCodes.push('G90');
            probeGCodes.push(`G0 Z${clearanceZ}`);
            probeGCodes.push(`G0 X${x} Y${y}`);
            probeGCodes.push(`G0 Z${startZ}`);
            if (index === 0) {
              probeGCodes.push(`G38.2 Z${endZ} F${feedrate / 2}`);
            } else {
              probeGCodes.push(`G38.2 Z${endZ} F${feedrate}`);
            }
            probeGCodes.push(`G0 Z${clearanceZ}`);
          });

          log.info(`[autolevel:start] Starting probing with ${probePoints.length} points`);
          this.command('gcode', probeGCodes);
        },
        'autolevel:stop': () => {
          // Reset the machine to cancel the probe cycle immediately
          this.command('reset');

          // Clear probe state
          this.probeState = {
            probedPositions: [],
            probePoints: [],
            minZ: null,
            maxZ: null,
            config: null,
          };
          log.info('[autolevel:stop] Probe stopped and state cleared');
        },
        'autolevel:getProbeState': () => {
          const [, callback] = args;
          if (typeof callback === 'function') {
            callback(null, { state: this.probeState });
          }
        },
        'autolevel:loadFromFile': async () => {
          const [filepath, callback] = args;

          try {
            const data = await fsp.readFile(filepath, 'utf8');
            const lines = data.split('\n').filter(line => line.trim().length > 0);

            const probedPositions = [];
            let minZ = Infinity;
            let maxZ = -Infinity;

            lines.forEach(line => {
              const regex = /(-?\d*\.?\d+)?(\s+|$)/g;
              const matches = [...line.matchAll(regex)];
              const values = matches.map(match => (match[1] ? Number(match[1]) : undefined));
              const [x, y, z] = values;

              probedPositions.push({ x, y, z });
              minZ = Math.min(z, minZ);
              maxZ = Math.max(z, maxZ);
            });

            this.probeState.probedPositions = probedPositions;
            this.probeState.minZ = minZ;
            this.probeState.maxZ = maxZ;

            if (typeof callback === 'function') {
              callback(null, { success: true, state: this.probeState });
            }

            log.info(`[autolevel:load] Loaded ${probedPositions.length} points from ${filepath}`);
          } catch (err) {
            log.error('[autolevel:load] Error loading probe data:', err);
            if (typeof callback === 'function') {
              callback(err.message, { success: false, state: null });
            }
          }
        },
        'autolevel:saveToFile': async () => {
          const [filepath, callback] = args;

          try {
            const { probedPositions } = this.probeState;
            const data = probedPositions.map(({ x, y, z }) => {
              const a = 0, b = 0, c = 0;
              const u = 0, v = 0, w = 0;
              return `${x} ${y} ${z} ${a} ${b} ${c} ${u} ${v} ${w}`;
            }).join('\n');

            await fsp.writeFile(filepath, data, 'utf8');

            if (typeof callback === 'function') {
              callback(null, { success: true, filepath });
            }

            log.info(`[autolevel:saveToFile] Saved ${probedPositions.length} points to ${filepath}`);
          } catch (err) {
            log.error('[autolevel:saveToFile] Error saving probe data:', err);
            if (typeof callback === 'function') {
              callback(err.message, { success: false, filepath });
            }
          }
        },
        'autolevel:applyProbeCompensation': () => {
          const [params, callback] = args;
          const {
            gcode: gcodeStr,
            probeData,
          } = params;

          // Use AutoLevel static method for compensation (step size auto-detected from probeData)
          const compensatedGcode = autolevel.applyProbeCompensation(gcodeStr, probeData);

          log.info('[autolevel:applyProbeCompensation] Probe compensation applied');

          if (typeof callback === 'function') {
            callback(null, { compensatedGcode });
          }
        },
      }[cmd];

      if (!handler) {
        log.error(`Unknown command: ${cmd}`);
        return;
      }

      handler();
    }

    write(data, context) {
      // Assertion check
      if (this.isClose()) {
        log.error(`Serial port "${this.options.port}" is not accessible`);
        return;
      }

      const cmd = data.trim();
      this.actionMask.replyStatusReport = (cmd === '?') || this.actionMask.replyStatusReport;
      this.actionMask.replyParserState = (cmd === '$G') || this.actionMask.replyParserState;

      if (toRealtimeCommand(data) === null) {
        this.noteLineWrite(cmd, false);
      } else if (data.includes('\x9e')) {
        this.noteSpindleStopToggle();
      }

      this.emit('serialport:write', data, {
        ...context,
        source: WRITE_SOURCE_CLIENT
      });
      this.connection.write(data);
      log.silly(`> ${data}`);
    }

    writeln(data, context) {
      // https://github.com/gnea/grbl/blob/master/doc/markdown/commands.md#grbl-v11-realtime-commands
      const isASCIIRealtimeCommand = _.includes(GRBL_REALTIME_COMMANDS, data);
      const isExtendedASCIIRealtimeCommand = String(data).match(/[\x80-\xff]/);
      const isRealtimeCommand = isASCIIRealtimeCommand || isExtendedASCIIRealtimeCommand;

      if (isRealtimeCommand) {
        this.write(data, context);
      } else {
        this.write(data + '\n', context);
      }
    }
}

export default GrblController;
