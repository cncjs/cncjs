import {
  ensureArray,
  ensureFiniteNumber,
  ensurePositiveNumber,
  ensureString,
} from 'ensure-type';
import fsp from 'fs/promises';
import * as gcodeParser from 'gcode-parser';
import _ from 'lodash';
import uuid from 'uuid';
import * as autolevel from '../../lib/autolevel';
import SerialConnection from '../../lib/SerialConnection';
import EventTrigger from '../../lib/EventTrigger';
import Feeder from '../../lib/Feeder';
import MessageSlot from '../../lib/MessageSlot';
import Sender, { SP_TYPE_SEND_RESPONSE } from '../../lib/Sender';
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
  WRITE_SOURCE_SERVER,
  WRITE_SOURCE_FEEDER,
  WRITE_SOURCE_SENDER
} from '../constants';
import * as builtinCommand from '../utils/builtin-command';
import {
  checkClientRequestDuringJob,
  checkFeederContinueRequest,
  checkFeederStopRequest,
  checkJobResumeRequest,
  checkJobStartRequest,
  checkProgramChangeDuringJob,
  getPromptId,
} from '../utils/client-requests';
import { isM0, isM1, isM6, isM109, isM190, replaceM6 } from '../utils/gcode';
import JobStreamReservation, {
  JOB_STREAM_ACTIVE,
  JOB_STREAM_SETTLING,
  JOB_STREAM_STARTING,
  M6_HANDOFF_PENDING,
  M6_HANDOFF_SETTLED,
} from '../utils/job-stream-reservation';
import ManualWriteTracker from '../utils/manual-writes';
import {
  ProbeRunner,
  createModalRestoreLines,
  createProbedPositionVariables,
  createProbeSequence,
  getProbeStartError,
} from '../utils/probe-sequence';
import { findToolNumber, getToolChangeMessage, isToolNumber } from '../utils/tool-change';
import { in2mm, mapPositionToUnits, mapValueToUnits } from '../utils/units';
import MarlinRunner from './MarlinRunner';
import interpret from './interpret';
import {
  MARLIN,
  QUERY_TYPE_POSITION,
  QUERY_TYPE_TEMPERATURE,
  MARLIN_COMMANDS_DURING_JOB,
} from './constants';

const log = logger('controller:Marlin');

// Marlin answers M400 once its planned moves have finished; it has no Idle report
const MOTION_BARRIER = 'M400';
const noop = _.noop;

// Marlin answers a line that chains a command after G53 ("G53 G0 Z0") with two oks: G53() in
// gcode/geometry/G53-G59.cpp runs the chained command through process_parsed_command(), which sends
// its own ok, and the G53 line then gets the usual one (Marlin bugfix-2.1.x, CNC_COORDINATE_SYSTEMS).
// The built-in tool-change sequence writes such lines, and so do CAM programs.
// The controller credits each ok to the last line written. Counting both oks would credit every
// later ok one line early: Feeder or Sender lines go out while Marlin is still busy, and Continue
// or Resume is admitted while it still waits in an M0 or a dwell. The first ok is the one skipped,
// because it is the chained command's; the second, sent after G53() returns, is the line's reply.
export const isChainedG53Line = (line) => /^G0*53\s*[GMT]\d/i.test(line);

class MarlinController {
    type = MARLIN;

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

    // Marlin
    controller = null;

    ready = false;

    state = {};

    settings = {};

    feedOverride = 100;

    spindleOverride = 100;

    history = {
      // The write source is one of the following:
      // * WRITE_SOURCE_CLIENT
      // * WRITE_SOURCE_SERVER
      // * WRITE_SOURCE_FEEDER
      // * WRITE_SOURCE_SENDER
      writeSource: null,

      writeLine: '',

      // Replies still to skip for the last line: Marlin answers a G53-prefixed line twice (see
      // isChainedG53Line()), and only the second ok is the line's reply
      extraOks: 0
    };

    // The tool the program selected last (its last T word sent), or null. The prompt of the
    // tool-change sequence names it.
    programTool = null;

    // True from Reset (M112) until Marlin's start message: Marlin has halted, answers nothing, and
    // only a restart (power cycle or reset button) or closing the connection gets out of it
    isHaltedUntilRestart = false;

    // Message Slot
    messageSlot = null;

    // Event Trigger
    event = null;

    // Feeder
    feeder = null;

    // Manual writes: lines written outside the program stream, until Marlin answers them.
    // - What counts: CR or LF ends a line. Marlin keeps every character before a `;`, spaces
    //   included, and answers any line that keeps one: a line of spaces gets "Unknown command"
    //   and `ok`. A line that is empty before its `;` gets no reply. Parentheses are no comment
    //   unless the firmware is built with PAREN_COMMENTS (off by default), so `(note)` is answered.
    //   Source (Marlin bugfix-2.1.x): process_stream_char(), process_line_done() and
    //   get_serial_commands() in gcode/queue.cpp; process_parsed_command() in gcode/gcode.cpp.
    // - Whose reply: an `ok` unless the write history credits it to a program line (sender) or to
    //   the controller's own query (server). The history keeps only the last line written, so an
    //   `ok` without a source answers a further line of a raw write. Marlin's `ok` follows an error
    //   message, so only `ok` counts as the reply.
    // - Cleared: on Marlin's `start` message, after M112 (reset) and when the connection closes.
    manualWrites = new ManualWriteTracker({
      lineTerminator: /\r|\n/,
      producesReply: (line) => line.replace(/;.*$/, '').length > 0,
    });

    // Sender
    sender = null;

    senderFinishTime = 0;

    // The M0 or M1 the job paused at: { linesBefore, isWaitingForUser }, or null. linesBefore is the
    // number of program lines written before the pause line; isWaitingForUser is true once Marlin
    // reports that it waits at that line for the user
    programPause = null;

    // Shared context
    sharedContext = {};

    // The work position in mm where the last probe move found the surface; null without a result
    probedPosition = null;

    // Runs the probe sequences
    probeRunner = null;

    // The lines that put back the modal state after a probe sequence that did not finish, until they
    // are sent; or null
    modalRestoreLines = null;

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

      // Flag indicating we're waiting to capture probe position after M114 query
      pendingProbeCapture: false,
    };

    // Workflow
    workflow = null;

    // Query
    queryTimer = null;

    query = {
      // state
      type: null,
      lastQueryTime: 0,

      // action
      issue: () => {
        if (!this.query.type) {
          return;
        }

        const now = new Date().getTime();

        if (this.query.type === QUERY_TYPE_POSITION) {
          this.connection.write('M114\n', {
            source: WRITE_SOURCE_SERVER
          });
          this.query.lastQueryTime = now;
        } else if (this.query.type === QUERY_TYPE_TEMPERATURE) {
          this.connection.write('M105\n', {
            source: WRITE_SOURCE_SERVER
          });
          this.query.lastQueryTime = now;
        } else {
          log.error('Unsupported query type:', this.query.type);
        }

        this.query.type = null;
      }
    };

    // Get the current position of the active nozzle and stepper values.
    queryPosition = (() => {
      let lastQueryTime = 0;

      return _.throttle(() => {
        // Check the ready flag
        if (!(this.ready)) {
          return;
        }

        const now = new Date().getTime();

        if (!this.query.type) {
          this.query.type = QUERY_TYPE_POSITION;
          lastQueryTime = now;
        } else if (lastQueryTime > 0) {
          const timespan = Math.abs(now - lastQueryTime);
          const toleranceTime = 5000; // 5 seconds

          if (timespan >= toleranceTime) {
            log.silly(`Reschedule current position query: now=${now}ms, timespan=${timespan}ms`);
            this.query.type = QUERY_TYPE_POSITION;
            lastQueryTime = now;
          }
        }
      }, 500);
    })();

    // Request a temperature report to be sent to the host at some point in the future.
    queryTemperature = (() => {
      let lastQueryTime = 0;

      return _.throttle(() => {
        // Check the ready flag
        if (!(this.ready)) {
          return;
        }

        const now = new Date().getTime();

        if (!this.query.type) {
          this.query.type = QUERY_TYPE_TEMPERATURE;
          lastQueryTime = now;
        } else if (lastQueryTime > 0) {
          const timespan = Math.abs(now - lastQueryTime);
          const toleranceTime = 10000; // 10 seconds

          if (timespan >= toleranceTime) {
            log.silly(`Reschedule temperture report query: now=${now}ms, timespan=${timespan}ms`);
            this.query.type = QUERY_TYPE_TEMPERATURE;
            lastQueryTime = now;
          }
        }
      }, 1000);
    })();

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
        writeFilter: (data, context) => {
          const { source = null } = { ...context };
          const line = data.trim();

          // Update write history
          this.noteWrittenLine(source, line);

          if (!line) {
            return data;
          }

          const nextState = {
            ...this.runner.state,
            modal: {
              ...this.runner.state.modal
            }
          };

          interpret(line, (cmd, params) => {
            // motion
            if (_.includes(['G0', 'G1', 'G2', 'G3', 'G38.2', 'G38.3', 'G38.4', 'G38.5', 'G80'], cmd)) {
              nextState.modal.motion = cmd;

              if (params.F !== undefined) {
                if (cmd === 'G0') {
                  nextState.rapidFeedrate = params.F;
                } else {
                  nextState.feedrate = params.F;
                }
              }
            }

            // wcs
            if (_.includes(['G54', 'G55', 'G56', 'G57', 'G58', 'G59'], cmd)) {
              nextState.modal.wcs = cmd;
            }

            // plane
            if (_.includes(['G17', 'G18', 'G19'], cmd)) {
              // G17: xy-plane, G18: xz-plane, G19: yz-plane
              nextState.modal.plane = cmd;
            }

            // units
            if (_.includes(['G20', 'G21'], cmd)) {
              // G20: Inches, G21: Millimeters
              nextState.modal.units = cmd;
            }

            // distance
            if (_.includes(['G90', 'G91'], cmd)) {
              // G90: Absolute, G91: Relative
              nextState.modal.distance = cmd;
            }

            // feedrate
            if (_.includes(['G93', 'G94'], cmd)) {
              // G93: Inverse time mode, G94: Units per minute
              nextState.modal.feedrate = cmd;
            }

            // program
            if (_.includes(['M0', 'M1', 'M2', 'M30'], cmd)) {
              nextState.modal.program = cmd;
            }

            // spindle or head
            if (_.includes(['M3', 'M4', 'M5'], cmd)) {
              // M3: Spindle (cw), M4: Spindle (ccw), M5: Spindle off
              nextState.modal.spindle = cmd;

              if (cmd === 'M3' || cmd === 'M4') {
                if (params.S !== undefined) {
                  nextState.spindle = params.S;
                }
              }
            }

            // coolant
            if (_.includes(['M7', 'M8', 'M9'], cmd)) {
              const coolant = nextState.modal.coolant;

              // M7: Mist coolant, M8: Flood coolant, M9: Coolant off, [M7,M8]: Both on
              if (cmd === 'M9' || coolant === 'M9') {
                nextState.modal.coolant = cmd;
              } else {
                nextState.modal.coolant = _.uniq(ensureArray(coolant).concat(cmd)).sort();
                if (nextState.modal.coolant.length === 1) {
                  nextState.modal.coolant = nextState.modal.coolant[0];
                }
              }
            }
          });

          if (!_.isEqual(this.runner.state, nextState)) {
            this.runner.state = nextState; // enforce change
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
              // On Marlin and Smoothie, the "S" parameter will wait for seconds, while the "P" parameter will wait for milliseconds.
              // "G4 S2" and "G4 P2000" are equivalent.
              const delay = parseFloat(commandArgs) || 0.5; // in seconds
              const pauseValue = delay.toFixed(3) * 1;
              return `G4 S${pauseValue}`; // dwell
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

          // M109 Set extruder temperature and wait for the target temperature to be reached
          if (words.find(isM109)) {
            log.debug(`M109 Wait for extruder temperature to reach target temperature: line=${x(originalLine)}`);

            this.feeder.hold({
              data: 'M109',
              msg: this.messageSlot.take() ?? originalLine,
            });
          }

          // M190 Set heated bed temperature and wait for the target temperature to be reached
          if (words.find(isM190)) {
            log.debug(`M190 Wait for heated bed temperature to reach target temperature: line=${x(originalLine)}`);

            this.feeder.hold({
              data: 'M190',
              msg: this.messageSlot.take() ?? originalLine,
            });
          }

          // M0 Program Pause
          if (words.find(isM0)) {
            log.debug(`M0 Program Pause: line=${x(originalLine)}`);

            this.feeder.hold(this.toFeederPrompt({
              data: 'M0',
              msg: this.messageSlot.take() ?? originalLine,
            }));
          }

          // M1 Program Pause
          if (words.find(isM1)) {
            log.debug(`M1 Program Pause: line=${x(originalLine)}`);

            this.feeder.hold(this.toFeederPrompt({
              data: 'M1',
              msg: this.messageSlot.take() ?? originalLine,
            }));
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

              this.command('tool:change', { tool: findToolNumber(words) });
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

        this.manualWrites.noteWrite(line + '\n');
        this.connection.write(line + '\n', {
          source: WRITE_SOURCE_FEEDER
        });
        log.silly(`> ${line}`);
      });
      this.feeder.on('hold', noop);
      this.feeder.on('unhold', () => {
        // The start hook may have waited at a %wait or a prompt as its last step
        this.continueJobStart();
      });

      this.probeRunner = new ProbeRunner({
        feeder: this.feeder,
        onChange: (state) => {
          this.emit('probe:state', state);
        },
      });

      // The job's reservation of the serial stream, from Start until the stopped job has settled.
      // It locks the Feeder while the job owns the stream.
      this.jobStreamReservation = new JobStreamReservation({ feeder: this.feeder });

      // Sender
      this.sender = new Sender(SP_TYPE_SEND_RESPONSE, {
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
              // On Marlin and Smoothie, the "S" parameter will wait for seconds, while the "P" parameter will wait for milliseconds.
              // "G4 S2" and "G4 P2000" are equivalent.
              const delay = parseFloat(commandArgs) || 0.5; // in seconds
              const pauseValue = delay.toFixed(3) * 1;
              return `G4 S${pauseValue}`; // dwell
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

          // M109 Set extruder temperature and wait for the target temperature to be reached
          if (words.find(isM109)) {
            log.debug(`M109 Wait for extruder temperature to reach target temperature: line=${x(originalLine)}, sent=${sent}, received=${received}`);

            this.sender.hold({
              data: 'M109',
              msg: this.messageSlot.take() ?? originalLine,
            });
          }

          // M190 Set heated bed temperature and wait for the target temperature to be reached
          if (words.find(isM190)) {
            log.debug(`M190 Wait for heated bed temperature to reach target temperature: line=${x(originalLine)}, sent=${sent}, received=${received}`);

            this.sender.hold({
              data: 'M190',
              msg: this.messageSlot.take() ?? originalLine,
            });
          }

          // The tool the program selects, for the tool-change prompt
          const toolNumber = findToolNumber(words);
          if (toolNumber !== null) {
            this.programTool = toolNumber;
          }

          // M0 Program Pause
          if (words.find(isM0)) {
            log.debug(`M0 Program Pause: line=${x(originalLine)}, sent=${sent}, received=${received}`);

            this.event.trigger('gcode:pause');
            this.workflow.pause({
              data: 'M0',
              msg: this.messageSlot.take() ?? originalLine,
            });
            this.programPause = { linesBefore: sent, isWaitingForUser: false };
          }

          // M1 Program Pause
          if (words.find(isM1)) {
            log.debug(`M1 Program Pause: line=${x(originalLine)}, sent=${sent}, received=${received}`);

            this.event.trigger('gcode:pause');
            this.workflow.pause({
              data: 'M1',
              msg: this.messageSlot.take() ?? originalLine,
            });
            this.programPause = { linesBefore: sent, isWaitingForUser: false };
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

              // Manual intervention waits until Marlin has finished the moves before the M6
              this.jobStreamReservation.beginHandoff({ runToolChange: false });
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

              // The tool-change sequence starts once Marlin has finished the moves before the M6
              this.jobStreamReservation.beginHandoff({ runToolChange: true, tool: this.programTool });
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

        this.connection.write(line + '\n', {
          source: WRITE_SOURCE_SENDER
        });
        log.silly(`> ${line}`);
      });
      this.sender.on('hold', noop);
      this.sender.on('unhold', noop);
      this.sender.on('start', (startTime) => {
        this.senderFinishTime = 0;
      });
      this.sender.on('end', (finishTime) => {
        this.senderFinishTime = finishTime;
      });

      // Workflow
      this.workflow = new Workflow();
      this.workflow.on('start', (...args) => {
        this.emit('workflow:state', this.workflow.state);
        this.programTool = null;
        this.sender.rewind();
        this.programPause = null;
      });
      this.workflow.on('stop', (...args) => {
        this.emit('workflow:state', this.workflow.state);
        this.sender.rewind();
        this.programPause = null;
      });
      this.workflow.on('pause', (...args) => {
        this.emit('workflow:state', this.workflow.state);

        if (args.length > 0) {
          const reason = { ...args[0] };
          this.sender.hold(reason); // Hold reason
        } else {
          this.sender.hold();
        }
      });
      this.workflow.on('resume', (...args) => {
        this.emit('workflow:state', this.workflow.state);

        // Reset feeder prior to resume program execution
        this.feeder.reset();

        // A tool-change sequence had the Feeder during the pause; the job owns the stream again
        if (!this.jobStreamReservation.isFree()) {
          this.feeder.lock();
        }

        // The pause at the M0, M1 or M6, if any, is over
        this.jobStreamReservation.endHandoff();
        this.programPause = null;

        // Resume program execution. Send-response keeps one line in flight: while Marlin waits at
        // an M0 for the user, the next line goes out with the M0's ok
        this.sender.unhold();
        const { sent, received } = this.sender.state;
        if (received >= sent) {
          this.sender.next();
        }
      });

      // Marlin
      this.runner = new MarlinRunner();

      this.runner.on('raw', noop);

      this.runner.on('start', (res) => {
        this.emit('serialport:read', res.raw);

        // Marlin restarted: it answers nothing written before
        this.manualWrites.reset();
        this.failProbeSequence('Marlin restarted.');
        this.modalRestoreLines = null;
        this.history.extraOks = 0;
        this.isHaltedUntilRestart = false;

        // The restart also discarded the job's lines and moves: a running job cannot continue, and a
        // stopped one has nothing left to settle
        if (!this.jobStreamReservation.isFree()) {
          this.cancelJobStart('Cancelled the program start: Marlin restarted.');
          if (this.jobStreamReservation.getPhase() === JOB_STREAM_ACTIVE) {
            this.emit('serialport:read', 'Stopped the program: Marlin restarted and discarded its remaining lines.');
            this.workflow.stop();
          }
          this.dropJobStream('Marlin restarted');
        }
        // Marlin sends 'start' as the first message after
        // power-on, but not when the serial port is closed and
        // then re-opened.  Marlin has no software-initiated
        // restart, so 'start' is not dependable as a readiness
        // indicator.  Instead, we send M115 on connection open
        // to request a firmware report, whose response signals
        // Marlin readiness.  On initial power-up, Marlin might
        // miss that first M115 as it boots, so we send this
        // possibly-redundant M115 when we see 'start'.
        this.connection.write('M115\n', {
          source: WRITE_SOURCE_SERVER
        });
      });

      this.runner.on('echo', (res) => {
        this.emit('serialport:read', res.raw);

        // Without CNC_COORDINATE_SYSTEMS, G53 is unknown: Marlin skips the chained command and
        // answers the line once
        if (/^echo:\s*Unknown command:\s*"?G0*53\b/i.test(res.raw)) {
          this.history.extraOks = 0;
        }

        // Host keepalive (HOST_KEEPALIVE_FEATURE, on by default), every 2 seconds while Marlin
        // waits for the user, e.g. in M0 (wait_for_user_response() in MarlinCore.cpp)
        if (/^echo:\s*busy:\s*paused for user/i.test(res.raw)) {
          this.notePausedForUser();
        }
      });

      this.runner.on('firmware', (res) => {
        this.emit('serialport:read', res.raw);
        if (!this.ready) {
          this.ready = true;
          // Initialize controller
          this.event.trigger('controller:ready');
        }
      });

      this.runner.on('pos', (res) => {
        log.silly(`controller.on('pos'): source=${this.history.writeSource}, line=${JSON.stringify(this.history.writeLine)}, res=${JSON.stringify(res)}`);

        // Auto Level - Capture probe position after M114 query
        if (this.probeState.pendingProbeCapture) {
          this.probeState.pendingProbeCapture = false;

          const {
            x: posx,
            y: posy,
            z: posz,
          } = this.runner.getWorkPosition();

          const modal = this.runner.getModalGroup();
          const isImperial = modal.units === 'G20';

          // Convert probe result to mm
          // Probe data is always stored in mm for consistent compensation math
          const probedPos = {
            x: ensureFiniteNumber(Number(posx)),
            y: ensureFiniteNumber(Number(posy)),
            z: ensureFiniteNumber(Number(posz)),
          };
          if (isImperial) {
            probedPos.x = in2mm(probedPos.x);
            probedPos.y = in2mm(probedPos.y);
            probedPos.z = in2mm(probedPos.z);
          }

          // The autolevel code below changes probedPos
          this.probedPosition = { ...probedPos };
          this.probeRunner.addContact(this.probedPosition);

          log.debug('[autolevel] Probe position captured:', { probedPos });

          if (this.probeState.probePoints.length > 0 && this.probeState.probedPositions.length < this.probeState.probePoints.length) {
            // Record the measurement at the intended grid node's XY and keep only the
            // measured Z. The reported XY is quantised by the motor steps (a commanded
            // Y60 reads back as 59.999), and mixing quantised readings with exact node
            // values splits one grid line into two 0.001 mm apart: the detected grid
            // spacing collapses and the lattice fills with holes, so compensation
            // subdivides every move into thousands of segments over a broken surface.
            //
            // Probe points carry the units the probe G-code was emitted in; probe
            // data is stored in mm.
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

        if (_.includes([WRITE_SOURCE_CLIENT, WRITE_SOURCE_FEEDER], this.history.writeSource)) {
          this.emit('serialport:read', res.raw);
        }
      });

      this.runner.on('temperature', (res) => {
        log.silly(`controller.on('temperature'): source=${this.history.writeSource}, line=${JSON.stringify(this.history.writeLine)}, res=${JSON.stringify(res)}`);

        if (_.includes([WRITE_SOURCE_CLIENT, WRITE_SOURCE_FEEDER], this.history.writeSource)) {
          this.emit('serialport:read', res.raw);
        }
      });

      this.runner.on('ok', (res) => {
        log.silly(`controller.on('ok'): source=${this.history.writeSource}, line=${JSON.stringify(this.history.writeLine)}, res=${JSON.stringify(res)}`);

        // The first of the two oks Marlin sends for a G53-prefixed line answers nothing
        if (this.history.extraOks > 0) {
          this.history.extraOks -= 1;
          return;
        }

        // The line this ok answers; the history is cleared further down
        const { writeSource, writeLine } = this.history;

        // Not the reply to a program line or to the controller's own query. The history keeps only
        // the last line written, so an ok without a source answers a further line of a raw write.
        if (!_.includes([WRITE_SOURCE_SENDER, WRITE_SOURCE_SERVER], this.history.writeSource)) {
          this.manualWrites.noteReply();
        }

        if (res) {
          if (_.includes([WRITE_SOURCE_CLIENT, WRITE_SOURCE_FEEDER], this.history.writeSource)) {
            this.emit('serialport:read', res.raw);
          } else if (!this.history.writeSource) {
            this.emit('serialport:read', res.raw);
            log.error('"history.writeSource" should not be empty');
          }
        }

        // Auto Level - Track probe position after G38.x completes
        // Marlin does not report PRB parameters like Grbl. After probe completes,
        // we query M114 to get the updated position, then capture it in the 'pos' handler.
        {
          const writeLine = this.history.writeLine;
          if (writeLine && /G38\.[2-5]/i.test(writeLine)) {
            log.debug('[autolevel] Probe command completed, querying position with M114');

            // Clear history before sending M114
            this.history.writeSource = null;
            this.history.writeLine = '';

            // Query position immediately after probe completes
            this.writeln('M114');
            // Flag that we're waiting to capture the probe position
            this.probeState.pendingProbeCapture = true;

            // CRITICAL: Return here to preserve Send-Response protocol.
            // We must wait for M114 response before sending the next command.
            return;
          }
        }

        this.history.writeSource = null;
        this.history.writeLine = '';

        // A stopped job's reply or its motion barrier: nothing else may be written yet
        if (this.settleStoppedJob({ writeSource, writeLine })) {
          return;
        }

        // The reply to the motion barrier at the M6: the tool change, if any, now owns the stream
        if (this.settleToolChangeHandoff({ writeSource, writeLine })) {
          return;
        }

        // Every line before the M6 is answered: the motion barrier comes before any query
        if (this.advanceToolChangeHandoff()) {
          return;
        }

        // Perform preemptive query to prevent starvation
        const now = new Date().getTime();
        const timespan = Math.abs(now - this.query.lastQueryTime);
        if (this.query.type && timespan > 2000) {
          this.query.issue();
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

          // The last program reply before the M6: Marlin takes the motion barrier next
          this.advanceToolChangeHandoff();
          return;
        }

        this.probeRunner.finishStop('The last move has finished. Check the work position before you continue.');

        // The probe sequence did not finish, e.g. because this line failed
        if (this.modalRestoreLines) {
          this.feeder.feed(this.modalRestoreLines);
          this.modalRestoreLines = null;
        }

        // Feeder
        if (this.feeder.next()) {
          return;
        }

        // The ok may have answered the start hook's last line; the program's first line is now out
        if (this.continueJobStart()) {
          return;
        }

        // The Feeder's last queued line has just gone out: Feeder.next() reports nothing pending once
        // its queue is empty. A query now would put a second line in flight, and the line's ok would
        // be credited to the query.
        if (this.history.writeSource) {
          return;
        }

        this.query.issue();
      });

      this.runner.on('error', (res) => {
        // Sender
        if (this.workflow.state === WORKFLOW_STATE_RUNNING) {
          const ignoreErrors = config.get('state.controller.exception.ignoreErrors');
          const pauseError = !ignoreErrors;
          const { lines, received } = this.sender.state;
          const line = ensureString(lines[received - 1]).trim();
          const ln = received + 1;

          this.emit('serialport:read', `> ${line} (ln=${ln})`);
          this.emit('serialport:read', res.raw);

          if (pauseError) {
            this.workflow.pause({
              err: true,
              msg: res.raw,
            });
          }

          this.sender.ack();
          this.sender.next();

          return;
        }

        this.emit('serialport:read', res.raw);

        // A failed start hook line cancels the Start before the Feeder sends the hook's next line
        if (this.cancelJobStart('Cancelled the program start: a line of the start hook failed.')) {
          return;
        }

        // A failed line of a probe sequence, e.g. a probe move without a feedrate: do not set an offset
        if (this.failProbeSequence(`a line failed with ${res.raw}.`)) {
          return;
        }

        // A failed line of the tool-change sequence ends it before the Feeder sends its next line
        if (this.abortToolChangeSequence(`a line failed with ${res.raw}.`)) {
          return;
        }

        // Feeder
        this.feeder.next();
      });

      this.runner.on('others', (res) => {
        this.emit('serialport:read', res.raw);

        // Host prompt (HOST_PROMPT_SUPPORT) that M0 and M1 open: hostui.continue_prompt() in M0_M1.cpp
        if (/^\/\/action:prompt_begin M[01] Stop/i.test(res.raw)) {
          this.notePausedForUser();
        }
      });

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

        // Marlin settings
        if (this.settings !== this.runner.settings) {
          this.settings = this.runner.settings;
          this.emit('controller:settings', MARLIN, this.settings);
          this.emit('Marlin:settings', this.settings); // Backward compatibility
        }

        // Marlin state
        if (this.state !== this.runner.state) {
          this.state = this.runner.state;
          this.emit('controller:state', MARLIN, this.state);
          this.emit('Marlin:state', this.state); // Backward compatibility
        }

        // Check the ready flag
        if (!(this.ready)) {
          return;
        }

        // M114: Get Current Position
        this.queryPosition();

        // M105: Report Temperatures
        this.queryTemperature();

        { // The following criteria must be met to issue a query
          const notBusy = !(this.history.writeSource);
          const senderIdle = (this.sender.state.sent === this.sender.state.received);
          const feederEmpty = (this.feeder.size() === 0);

          // The motion barrier at the M6 comes before any query
          const isBarrierWritten = notBusy && senderIdle && this.advanceToolChangeHandoff();

          if (!isBarrierWritten && notBusy && senderIdle && feederEmpty) {
            this.query.issue();
          }
        }

        // Check if the machine has stopped movement after completion
        if (this.senderFinishTime > 0) {
          const machineIdle = zeroOffset;
          const now = new Date().getTime();
          const timespan = Math.abs(now - this.senderFinishTime);
          const toleranceTime = 500; // in milliseconds

          if (!machineIdle) {
            // Extend the sender finish time
            this.senderFinishTime = now;
          } else if (timespan > toleranceTime) {
            log.silly(`Finished sending G-code: timespan=${timespan}`);

            this.senderFinishTime = 0;

            // Stop workflow
            this.command('gcode:stop');
          }
        }
      }, 250);
    }

    populateContext(context) {
      // Work position
      const {
        x: posx,
        y: posy,
        z: posz,
        e: pose
      } = this.runner.getWorkPosition();

      // Modal group
      const modal = this.runner.getModalGroup();

      // Tool
      const tool = this.runner.getTool();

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

        // Work position
        posx: Number(posx) || 0,
        posy: Number(posy) || 0,
        posz: Number(posz) || 0,
        pose: Number(pose) || 0,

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

        // Last probe result
        ...createProbedPositionVariables(this.probedPosition, modal),

        // Tool
        tool: Number(tool) || 0,

        // Global objects
        ...globalObjects,
      });
    }

    destroy() {
      if (this.queryTimer) {
        clearInterval(this.queryTimer);
        this.queryTimer = null;
      }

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

        // M115: Get firmware version and capabilities
        // The response to this will take us to the ready state
        this.connection.write('M115\n', {
          source: WRITE_SOURCE_SERVER
        });

        this.workflow.stop();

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

      // No reply will arrive for lines written to the closed connection
      this.manualWrites.reset();
      this.failProbeSequence('the connection was closed.');
      this.modalRestoreLines = null;

      // The closed connection ends the job's hold on the stream
      this.dropJobStream('the connection was closed');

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
        socket.emit('controller:settings', MARLIN, this.settings);
        socket.emit('Marlin:settings', this.settings); // Backward compatibility
      }
      if (!_.isEmpty(this.state)) {
        // controller state
        socket.emit('controller:state', MARLIN, this.state);
        socket.emit('Marlin:state', this.state); // Backward compatibility
      }
      if (this.probeRunner?.isBusy()) {
        socket.emit('probe:state', this.probeRunner.getState());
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
        socket.emit.apply(socket, [eventName].concat(args));
      });
    }

    /**
     * @brief Settles a stopped job from the line an ok answers. Its program line's ok counts down the
     *   unanswered lines; once all are answered, the server writes an M400, and the M400's ok means
     *   the job's moves have finished and releases the stream.
     * @param writeSource - the source of the line the ok answers, or null if none is outstanding
     * @param writeLine - the line the ok answers
     * @return true if a line for the stopped job, its M400 or the stop hook is now outstanding and
     *   nothing else may be written
     */
    settleStoppedJob({ writeSource, writeLine }) {
      if (this.jobStreamReservation.getPhase() !== JOB_STREAM_SETTLING) {
        return false;
      }

      if ((writeSource === WRITE_SOURCE_SERVER) && (writeLine === MOTION_BARRIER)) {
        // The stop hook, if any, now owns the stream: nothing else may be written
        return this.releaseJobStream();
      }

      if (writeSource === WRITE_SOURCE_SENDER) {
        this.jobStreamReservation.noteProgramReply();
      }

      // A line of the stopped job, or of its cancelled start hook, is still unanswered
      if (this.jobStreamReservation.hasUnansweredProgramLines() || (this.manualWrites.getUnansweredLineCount() > 0)) {
        return true;
      }

      this.connection.write(`${MOTION_BARRIER}\n`, {
        source: WRITE_SOURCE_SERVER
      });
      log.silly(`> ${MOTION_BARRIER}`);

      return true;
    }

    /**
     * @brief Runs an event's system hooks and returns its G-code hooks' commands instead of feeding
     *   them, for the caller to run when the stream allows it.
     * @param eventKey - the event, e.g. 'gcode:start'
     * @return the G-code hooks' commands, one entry per hook
     */
    triggerEventAndCollectGcode(eventKey) {
      const gcodeCommands = [];

      this.event.trigger(eventKey, (event, trigger, commands) => {
        log.debug(`EventTrigger: event="${event}", trigger="${trigger}", commands="${commands}"`);
        if (trigger === 'system') {
          taskRunner.run(commands);
        } else {
          gcodeCommands.push(commands);
        }
      });

      return gcodeCommands;
    }

    /**
     * @brief Starts streaming the loaded program. The stream must be reserved for the job.
     */
    startProgram() {
      this.workflow.start();

      // Feeder
      this.feeder.reset();

      // Sender
      this.sender.next();
    }

    /**
     * @brief Starts the program once its start hook has finished: every hook line sent and answered,
     *   and the Feeder not held at a %wait or a prompt.
     * @return true if the program started
     */
    continueJobStart() {
      if (this.jobStreamReservation.getPhase() !== JOB_STREAM_STARTING) {
        return false;
      }

      const isStartHookDone = (this.feeder.size() === 0) && !this.feeder.state.hold &&
        !this.manualWrites.hasOutstandingWrites();
      if (!isStartHookDone) {
        return false;
      }

      this.jobStreamReservation.activate();
      this.startProgram();

      return true;
    }

    /**
     * @brief Cancels a Start that waits for its start hook. The hook's unsent lines are discarded, and
     *   the stream stays reserved until the lines already sent are answered and the machine is idle,
     *   so a late reply to a hook line cannot start the program.
     * @param reason - the message for the Console
     * @return true if a waiting Start was cancelled
     */
    cancelJobStart(reason) {
      if (this.jobStreamReservation.getPhase() !== JOB_STREAM_STARTING) {
        return false;
      }

      this.feeder.reset();
      this.jobStreamReservation.stop();

      log.warn(reason);
      this.emit('serialport:read', reason);

      return true;
    }

    /**
     * @brief Ends the reservation of a stopped job that has settled, and runs the stop hook's G-code,
     *   which waited for the free stream.
     * @return true if stop hook lines were fed
     */
    releaseJobStream() {
      const stopHookCommands = this.jobStreamReservation.release();
      if (stopHookCommands.length === 0) {
        return false;
      }

      this.command('gcode', stopHookCommands);
      return true;
    }

    /**
     * @brief Ends the reservation after a reset or a closed connection. The stop hook's G-code that
     *   waited for the free stream is not run: the machine was reset, or is gone.
     * @param reason - why the stop hook does not run, for the Console (e.g. 'Marlin was reset')
     */
    dropJobStream(reason) {
      const stopHookCommands = this.jobStreamReservation.release();
      if (stopHookCommands.length > 0) {
        this.emit('serialport:read', `Did not run the stop hook: ${reason}.`);
      }
    }

    /**
     * @brief Notes that Marlin waits for the user: at the M0 or M1 the job paused at, if that line
     *   is written and the only one unanswered.
     */
    notePausedForUser() {
      if (!this.programPause || !this.isJobPaused()) {
        return;
      }

      const { sent, received } = this.sender.state;
      if ((sent > this.programPause.linesBefore) && (received === sent - 1)) {
        this.programPause.isWaitingForUser = true;
      }
    }

    /**
     * @brief Tells whether Marlin has reached the point where the job paused (M0, M1 or M6).
     *   At an M0 or M1 Marlin finishes the moves before it (planner.synchronize()), then waits for
     *   the user and answers the line only once the user continues on the machine
     *   (wait_for_user_response(); from the host only M108 with EMERGENCY_PARSER). So with the line
     *   written it is reached when it is the only unanswered line and Marlin has reported that it
     *   waits for the user (host keepalive "busy: paused for user", or the M0/M1 host prompt). Once
     *   the user has continued, every line is answered. Without keepalive or prompt, Resume stays
     *   refused until then.
     *   At an M6: the M6 handoff has settled (see settleToolChangeHandoff()).
     * @return true if the machine has stopped at the pause point
     */
    hasReachedPausePoint() {
      // At an M6: the M6 handoff has settled (see settleToolChangeHandoff())
      if (this.jobStreamReservation.getHandoffPhase() !== null) {
        return this.jobStreamReservation.getHandoffPhase() === M6_HANDOFF_SETTLED;
      }

      const { sent, received } = this.sender.state;
      if (received >= sent) {
        return true;
      }

      return !!this.programPause && this.programPause.isWaitingForUser && (received === sent - 1);
    }

    /**
     * @brief Writes the motion barrier (M400) at the M6 once every program line written before it
     *   is answered and nothing else waits for a reply. Marlin answers a move when it has queued
     *   it and has no reliable Idle report; it answers M400 once its queue has run empty.
     * @return true if the barrier was written
     */
    advanceToolChangeHandoff() {
      if (this.jobStreamReservation.getHandoffPhase() !== M6_HANDOFF_PENDING) {
        return false;
      }

      const { sent, received } = this.sender.state;
      const isEveryLineAnswered = (received >= sent) && !this.history.writeSource &&
        !this.manualWrites.hasOutstandingWrites();
      if (!isEveryLineAnswered) {
        return false;
      }

      this.jobStreamReservation.confirmHandoff();
      this.connection.write(`${MOTION_BARRIER}\n`, {
        source: WRITE_SOURCE_SERVER
      });
      log.silly(`> ${MOTION_BARRIER}`);

      return true;
    }

    /**
     * @brief Settles the M6 handoff on the reply to its motion barrier: the moves before the M6 are
     *   done. The built-in tool-change sequence, if any, starts now and owns the stream.
     * @param writeSource - the source of the line the ok answers
     * @param writeLine - the line the ok answers
     * @return true if the ok answered the motion barrier at the M6
     */
    settleToolChangeHandoff({ writeSource, writeLine }) {
      const isBarrierReply = (writeSource === WRITE_SOURCE_SERVER) && (writeLine === MOTION_BARRIER);
      if (!isBarrierReply || (this.jobStreamReservation.getHandoffPhase() === null)) {
        return false;
      }

      const handoff = this.jobStreamReservation.settleHandoff();
      if (!handoff) {
        return false;
      }

      log.debug(`Marlin has finished the moves before the M6: runToolChange=${handoff.runToolChange}`);
      if (handoff.runToolChange) {
        this.jobStreamReservation.startToolChangeSequence();
        this.command('tool:change', { tool: handoff.tool });
      } else {
        // Ignore M6: manual intervention, through the Console, widgets and macros, until Resume
        this.feeder.unlock();
        this.emit('serialport:read', 'The machine has stopped at the tool change (M6). Manual commands are accepted, one at a time, until you resume the program.');
      }

      return true;
    }

    /**
     * @brief Tells whether a job owns the stream and is paused, so that cycle start means its Resume.
     * @return true while the job is paused
     */
    isJobPaused() {
      return (this.jobStreamReservation.getPhase() === JOB_STREAM_ACTIVE) &&
        (this.workflow.state === WORKFLOW_STATE_PAUSED);
    }

    /**
     * @brief Collects the job and manual-write state that the admission checks decide on.
     * @return { reservationPhase, workflowState, isProgramLoaded, isFeederIdle, unansweredManualLines,
     *   hasPartialManualLine, isFeederHeld, isProbeSequenceRunning, pauseReason, hasReachedPausePoint, manualIntervention,
     *   isJogging, isToolChangeRunning,
     *   toolChangeAbortReason, feederPromptId, isHaltedUntilRestart } (see controllers/utils/client-requests.js)
     */
    getJobState() {
      return {
        reservationPhase: this.jobStreamReservation.getPhase(),
        workflowState: this.workflow.state,
        isProgramLoaded: (this.sender.state.total > 0),
        isFeederIdle: (this.feeder.size() === 0) && !this.feeder.state.hold,
        unansweredManualLines: this.manualWrites.getUnansweredLineCount(),
        hasPartialManualLine: this.manualWrites.hasPartialLine(),
        isFeederHeld: this.feeder.state.hold,
        isProbeSequenceRunning: this.probeRunner.isBusy(),
        pauseReason: _.get(this.sender.state, 'holdReason.data') || null,
        hasReachedPausePoint: this.hasReachedPausePoint(),
        manualIntervention: this.jobStreamReservation.getManualIntervention(),
        isJogging: false, // jog lines queue in Marlin like any other line
        isToolChangeRunning: this.jobStreamReservation.isToolChangeSequenceRunning(),
        toolChangeAbortReason: this.jobStreamReservation.getToolChangeAbortReason(),
        feederPromptId: this.feeder.state.hold ? _.get(this.feeder.state, 'holdReason.promptId', null) : null,
        isHaltedUntilRestart: this.isHaltedUntilRestart,
      };
    }

    /**
     * @brief Checks whether a client request may go to Marlin now.
     * @param request - { type: 'command', cmd, args } or { type: 'write' | 'writeln', data }
     * @return { allowed: true }, or { allowed: false, reason } with the refusal message for the requester
     */
    checkClientRequest(request) {
      return checkClientRequestDuringJob(request, {
        jobState: this.getJobState(),
        commandsDuringJob: MARLIN_COMMANDS_DURING_JOB,
        realtimeCommandsDuringJob: [], // Marlin has no realtime commands
      });
    }

    /**
     * @brief Checks whether the loaded program may be replaced or unloaded now.
     * @param description - what asks for the change, for the refusal message (e.g. `upload "part.gcode"`)
     * @return { allowed: true }, or { allowed: false, reason } with the refusal message
     */
    checkProgramChange(description) {
      return checkProgramChangeDuringJob(this.getJobState(), description);
    }

    /**
     * @brief Checks whether the job may resume now; every resume path goes through this check.
     * @param description - what asks for the resume, for the refusal message (e.g. `command "gcode:resume"`)
     * @return { allowed: true }, or { allowed: false, reason } with the refusal message
     */
    checkJobResume(description) {
      return checkJobResumeRequest(this.getJobState(), description);
    }

    /**
     * @brief Checks whether the Feeder may continue now: during a job, only at a Feeder prompt, and
     *   at a prompt of the tool-change sequence only with its ID.
     * @param description - what asks to continue, for the refusal message
     * @param promptId - the prompt ID the request carries, if any
     * @return { allowed: true }, or { allowed: false, reason } with the refusal message
     */
    checkFeederContinue(description, promptId = null) {
      return checkFeederContinueRequest(this.getJobState(), description, promptId);
    }

    /**
     * @brief Checks whether the Feeder may be stopped now: the tool-change sequence only at its
     *   prompt, with the prompt's ID.
     * @param description - what asks to stop, for the refusal message
     * @param promptId - the prompt ID the request carries, if any
     * @return { allowed: true }, or { allowed: false, reason } with the refusal message
     */
    checkFeederStop(description, promptId = null) {
      return checkFeederStopRequest(this.getJobState(), description, promptId);
    }

    /**
     * @brief Gives a Feeder prompt (M0 or M1) of the tool-change sequence a new ID. The prompt is
     *   published with the Feeder status, and only feeder:start or feeder:stop with this ID answers
     *   it (#1101 §6). A random ID cannot match a prompt from before a restart either.
     * @param reason - the Feeder's hold reason
     * @return the hold reason, with a promptId while the sequence runs
     */
    toFeederPrompt(reason) {
      if (!this.jobStreamReservation.isToolChangeSequenceRunning()) {
        return reason;
      }

      return { ...reason, promptId: uuid.v4() };
    }

    /**
     * @brief Records the line just written, for crediting Marlin's next ok (send-response keeps one
     *   line in flight).
     * @param source - the write source (WRITE_SOURCE_*)
     * @param line - the line, trimmed
     */
    noteWrittenLine(source, line) {
      this.history.writeSource = source;
      this.history.writeLine = line;
      this.history.extraOks = isChainedG53Line(line) ? 1 : 0;
    }

    /**
     * @brief Tells whether a line of the running tool-change sequence waits for its reply. The
     *   sequence sends its next line only with that reply, one line at a time.
     * @return true if the sequence runs and a line of it is unanswered
     */
    isToolChangeLineUnanswered() {
      return this.jobStreamReservation.isToolChangeSequenceRunning() && this.manualWrites.hasOutstandingWrites();
    }

    /**
     * @brief Ends the running probe sequence because it failed: its unsent lines are discarded.
     * @param reason - what went wrong, for the Console and the client (e.g. 'a line failed with error:9 (...).')
     * @return true if a running sequence was ended
     */
    failProbeSequence(reason) {
      const message = `Probing stopped: ${reason} The rest of the sequence was not sent.`;
      if (!this.probeRunner.fail(message)) {
        return false;
      }

      log.warn(message);
      this.emit('serialport:read', message);

      return true;
    }

    /**
     * @brief Collects what a probe sequence depends on.
     * @return { controllerType, modal, isReady, isProbeActive } (see controllers/utils/probe-sequence.js)
     */
    getProbeMachineState() {
      return {
        controllerType: MARLIN,
        modal: this.runner.getModalGroup(),
        isReady: true, // Marlin does not report whether it moves
        isProbeActive: false,
      };
    }

    /**
     * @brief Aborts the running tool-change sequence: its unsent lines and its prompt are discarded,
     *   and the job stays paused and refuses Resume past the unfinished tool change (#1101 §6).
     * @param reason - what went wrong, for the Console and refusal messages (e.g. 'a line failed with error:...')
     * @return true if a running sequence was aborted
     */
    abortToolChangeSequence(reason) {
      const abortReason = `The tool change did not finish: ${reason}`;
      if (!this.jobStreamReservation.abortToolChangeSequence(abortReason)) {
        return false;
      }

      this.feeder.reset();

      const message = `${abortReason} The rest of the tool change was not sent. The program stays paused; stop the program.`;
      log.warn(message);
      this.emit('serialport:read', message);

      return true;
    }

    /**
     * @brief Checks whether the loaded program may start now.
     * @param description - what asks for the start, for the refusal message (e.g. `command "gcode:start"`)
     * @return { allowed: true }, or { allowed: false, reason } with the refusal message
     */
    checkJobStart(description) {
      return checkJobStartRequest(this.getJobState(), description);
    }

    command(cmd, ...args) {
      const handler = {
        'gcode:load': () => {
          let [name, gcode, context = {}, callback = noop] = args;
          if (typeof context === 'function') {
            callback = context;
            context = {};
          }

          const programChange = this.checkProgramChange('command "gcode:load"');
          if (!programChange.allowed) {
            log.warn(programChange.reason);
            callback(new Error(programChange.reason));
            return;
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
          const programChange = this.checkProgramChange('command "gcode:unload"');
          if (!programChange.allowed) {
            log.warn(programChange.reason);
            return;
          }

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
          // Check and reserve the stream before the start hook, the Workflow, the Feeder or the
          // Sender change anything, so a refused or duplicate Start has no side effects
          const jobStart = this.checkJobStart('command "gcode:start"');
          if (!jobStart.allowed) {
            log.warn(jobStart.reason);
            return;
          }
          // Reserved before any hook runs. The start hook's G-code runs as a sequence before the
          // program, which starts once its lines are answered (continueJobStart); system hooks run now.
          this.jobStreamReservation.reserve({ withStartHook: true });
          const startHookCommands = this.triggerEventAndCollectGcode('gcode:start');
          if (startHookCommands.length > 0) {
            this.feeder.unlock(); // the Feeder runs the start hook for the job
            this.command('gcode', startHookCommands);
            this.continueJobStart();
            return;
          }

          // No start hook G-code: the program starts now
          this.jobStreamReservation.activate();
          this.startProgram();
        },
        'stop': () => {
          log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
          this.command('gcode:stop', ...args);
        },
        // @param {object} options The options object.
        // @param {boolean} [options.force] Whether to force stop a G-code program. Defaults to false.
        'gcode:stop': () => {
          // Stop during the start hook cancels the waiting Start before anything else
          this.cancelJobStart('Cancelled the program start: Stop arrived while the start hook was running.');

          // The stop hook's G-code runs once the stopped job has released the stream
          const stopHookCommands = this.triggerEventAndCollectGcode('gcode:stop');

          // The stopped job keeps the stream until its unanswered line is answered and an M400
          // confirms that its moves have finished
          const { sent, received } = this.sender.state;
          const isJobStopped = !this.jobStreamReservation.isFree();

          this.workflow.stop();
          this.jobStreamReservation.stop({
            unansweredProgramLines: sent - received,
            stopHookCommands,
          });

          if (isJobStopped) {
            // Stop ends the job's tool-change sequence: its queued lines and its prompt are discarded
            this.feeder.reset();
          } else if (stopHookCommands.length > 0) {
            // No job owns the stream: the stop hook runs now
            this.command('gcode', stopHookCommands);
          }

          // Nothing is waiting for a reply: Marlin can take the motion barrier now
          if (!this.history.writeSource) {
            this.settleStoppedJob({ writeSource: null, writeLine: '' });
          }
        },
        'pause': () => {
          log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
          this.command('gcode:pause');
        },
        'gcode:pause': () => {
          this.event.trigger('gcode:pause');

          this.workflow.pause();
        },
        'resume': () => {
          log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
          this.command('gcode:resume');
        },
        'gcode:resume': () => {
          // Every resume path ends here: check before any cycle start write, workflow.resume() or
          // sender.next()
          const jobResume = this.checkJobResume('command "gcode:resume"');
          if (!jobResume.allowed) {
            log.warn(jobResume.reason);
            return;
          }

          // Marlin still waits at the M0 for the user: the program goes on once it is continued there
          const isWaitingForUser = !!this.programPause && this.programPause.isWaitingForUser;
          const pausePoint = _.get(this.sender.state, 'holdReason.data') || 'M0';

          this.event.trigger('gcode:resume');

          this.workflow.resume();

          if (isWaitingForUser) {
            this.emit('serialport:read', `Marlin waits at the ${pausePoint} for you to continue it on the machine. The program goes on after that.`);
          }
        },
        'feeder:feed': () => {
          const [commands, context = {}] = args;
          this.command('gcode', commands, context);
        },
        'feeder:start': () => {
          if (this.workflow.state === WORKFLOW_STATE_RUNNING) {
            return;
          }

          // During a job, feeder:start continues a Feeder prompt, never the program
          const [options] = args;
          const feederContinue = this.checkFeederContinue('command "feeder:start"', getPromptId(options));
          if (!feederContinue.allowed) {
            log.warn(feederContinue.reason);
            return;
          }
          this.feeder.unhold();

          // In the tool-change sequence, Marlin answers the prompt's M0 only once the operator
          // continues it on the machine, and its reply sends the next line: one line of the sequence
          // is in flight, so the line after a failing one does not run
          if (!this.isToolChangeLineUnanswered()) {
            this.feeder.next();
          }
        },
        'feeder:stop': () => {
          const [options] = args;
          const feederStop = this.checkFeederStop('command "feeder:stop"', getPromptId(options));
          if (!feederStop.allowed) {
            log.warn(feederStop.reason);
            return;
          }

          this.cancelJobStart('Cancelled the program start: the start hook was stopped.');
          this.abortToolChangeSequence('it was stopped at its prompt.');
          this.feeder.reset();
        },
        'feedhold': () => {
          this.event.trigger('feedhold');
        },
        'cyclestart': () => {
          this.event.trigger('cyclestart');
        },
        'homing': () => {
          this.event.trigger('homing');

          // G28: Auto Home
          this.writeln('G28');
        },
        'sleep': () => {
          this.event.trigger('sleep');

          // Unupported
        },
        'unlock': () => {
          // Unsupported
        },
        'reset': () => {
          this.cancelJobStart('Cancelled the program start: the controller is being reset.');

          // Taken before workflow.stop() rewinds the Sender: a reply written before the reset takes
          // effect still belongs to the job
          const { sent, received } = this.sender.state;
          this.workflow.stop();

          // The job keeps the stream until Marlin restarts: M112 halts it, and only its start message
          // confirms that the job's lines and moves are gone
          this.jobStreamReservation.stop({ unansweredProgramLines: sent - received, held: true });

          this.feeder.reset();

          // M112: Emergency Stop
          this.writeln('M112');
          this.isHaltedUntilRestart = true;
          this.modalRestoreLines = null;

          // Marlin halts and answers no line written before
          this.manualWrites.reset();
        },
        // Feed Overrides
        // @param {number} value A percentage value between 10 and 500. A value of zero will reset to 100%.
        'feedOverride': () => {
          const [value] = args;
          let feedOverride = this.runner.state.ovF;

          if (value === 0) {
            feedOverride = 100;
          } else if ((feedOverride + value) > 500) {
            feedOverride = 500;
          } else if ((feedOverride + value) < 10) {
            feedOverride = 10;
          } else {
            feedOverride += value;
          }
          // M220: Set speed factor override percentage
          this.command('gcode', 'M220S' + feedOverride);

          // enforce state change
          this.runner.state = {
            ...this.runner.state,
            ovF: feedOverride
          };
        },
        // Spindle Speed Overrides
        // @param {number} value A percentage value between 10 and 500. A value of zero will reset to 100%.
        'spindleOverride': () => {
          const [value] = args;
          let spindleOverride = this.runner.state.ovS;

          if (value === 0) {
            spindleOverride = 100;
          } else if ((spindleOverride + value) > 500) {
            spindleOverride = 500;
          } else if ((spindleOverride + value) < 10) {
            spindleOverride = 10;
          } else {
            spindleOverride += value;
          }
          // M221: Set extruder factor override percentage
          this.command('gcode', 'M221S' + spindleOverride);

          // enforce state change
          this.runner.state = {
            ...this.runner.state,
            ovS: spindleOverride
          };
        },
        'rapidOverride': () => {
          // Unsupported
        },
        'motor:enable': () => {
          // M17 Enable all stepper motors
          this.command('gcode', 'M17');
        },
        'motor:disable': () => {
          // M18/M84 Disable steppers immediately (until the next move)
          this.command('gcode', 'M18');
        },
        'laser:on': () => {
          const [power = 0, maxS = 255] = args;
          const commands = [
            'M3S' + ensurePositiveNumber(maxS * (power / 100))
          ];

          this.command('gcode', commands);
        },
        'lasertest:on': () => {
          const [power = 0, duration = 0, maxS = 255] = args;
          const commands = [
            'M3S' + ensurePositiveNumber(maxS * (power / 100))
          ];
          if (duration > 0) {
            // G4 [P<time in ms>] [S<time in sec>]
            // If both S and P are included, S takes precedence.
            commands.push('G4 P' + ensurePositiveNumber(duration));
            commands.push('M5');
          }
          this.command('gcode', commands);
        },
        'lasertest:off': () => {
          this.writeln('M5');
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

          if (!this.feeder.feed(data, context)) {
            // The Feeder is locked while a job owns the stream (e.g. lines of an event hook)
            const reason = `Refused command "gcode" (${data.length} line(s)): the feeder is locked while a program owns the serial stream.`;
            log.warn(reason);
            this.emit('serialport:read', reason);
            return;
          }

          { // The following criteria must be met to trigger the feeder
            const notBusy = !(this.history.writeSource);
            const senderIdle = (this.sender.state.sent === this.sender.state.received);
            const feederIdle = !(this.feeder.isPending());

            if (notBusy && senderIdle && feederIdle) {
              this.feeder.next();
            }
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
          // The tool the M6 changes to, from the program; otherwise the controller's current tool
          const [options] = args;
          const { tool: programTool } = { ...options };
          const tool = isToolNumber(programTool) ? programTool : this.runner.getTool();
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

            // Note: Marlin does not support the World Coordinate System (WCS)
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
          lines.push(`%msg ${getToolChangeMessage(tool)}`);
          lines.push('M0');

          // Move to the tool probe position
          lines.push('G53 G0 X[tool_probe_x] Y[tool_probe_y]');
          lines.push('G53 G0 Z[tool_probe_z]');
          lines.push('%wait');

          if (toolChangePolicy === TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS) {
            // Probe the tool
            lines.push('G91 [tool_probe_command] F[tool_probe_feedrate] Z[tool_probe_z - posz - tool_probe_distance]');
            // Set the current work Z position (posz) to the touch plate height
            lines.push('G92 Z[touch_plate_height]');
          } else if (toolChangePolicy === TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO) {
            // Probe the tool
            lines.push('G91 [tool_probe_command] F[tool_probe_feedrate] Z[tool_probe_z - posz - tool_probe_distance]');
            // Pause for 1 second
            lines.push('%wait 1');
            // Adjust the work Z position by subtracting the touch plate height from the current work Z position (posz)
            lines.push('G92 Z[posz - touch_plate_height]');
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

          // Once the machine has stopped at the M6, the job gives the Feeder to this sequence. Client requests stay
          // refused while the job owns the stream, and Resume locks the Feeder again.
          this.feeder.unlock();

          this.command('gcode', lines, context);
        },
        // Returns the steps and the G-code of a probe operation without running it
        'probe:preview': () => {
          const [request, callback = noop] = args;
          try {
            const { profile, wcs, steps, lines } = createProbeSequence(request, this.getProbeMachineState());
            callback(null, { profile, wcs, steps, lines });
          } catch (err) {
            callback({ message: err.message });
          }
        },
        // Runs a probe operation. The callback reports the end of the sequence, and probe:state events
        // the progress.
        'probe:run': () => {
          const [request, callback = noop] = args;
          const machineState = this.getProbeMachineState();
          const startError = getProbeStartError(this.getJobState(), machineState);
          if (startError) {
            log.warn(startError.message);
            callback({ message: startError.message });
            return;
          }

          let sequence;
          try {
            sequence = createProbeSequence(request, machineState);
          } catch (err) {
            callback({ message: err.message });
            return;
          }

          this.probedPosition = null;

          // An autolevel run that did not finish would take the results of this sequence for its own
          if (this.probeState.probedPositions.length < this.probeState.probePoints.length) {
            this.probeState.probePoints = [];
          }

          const onEnd = (err) => {
            if (err) {
              this.modalRestoreLines = createModalRestoreLines(machineState.modal, MARLIN);
            }
            callback(err);
          };
          if (!this.probeRunner.start(request, sequence, onEnd)) {
            callback({ message: 'The feeder is not available for probing.' });
            return;
          }

          // Marlin answers one line at a time. While a query is unanswered, its reply starts the Feeder.
          if (!this.history.writeSource) {
            this.feeder.next();
          }
        },
        // Stops the running probe sequence and the machine
        'probe:stop': () => {
          if (!this.probeRunner.requestStop()) {
            return;
          }

          // Marlin cannot stop a move without halting. The Stop ends with the reply to the line in flight.
          this.emit('serialport:read', 'Probing stops after the current move.');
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

            probeGCodes.push('G90'); // Absolute positioning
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

      this.emit('serialport:write', data, {
        ...context,
        source: WRITE_SOURCE_CLIENT
      });
      this.manualWrites.noteWrite(data);
      this.connection.write(data, {
        source: WRITE_SOURCE_CLIENT
      });
      log.silly(`> ${data}`);
    }

    writeln(data, context) {
      this.write(data + '\n', context);
    }
}

export default MarlinController;
