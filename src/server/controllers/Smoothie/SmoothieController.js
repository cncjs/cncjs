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
import Sender, { SP_TYPE_CHAR_COUNTING } from '../../lib/Sender';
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
  checkClientRequestDuringJob,
  checkFeederContinueRequest,
  checkFeederStopRequest,
  checkJobResumeRequest,
  checkJobStartRequest,
  checkProgramChangeDuringJob,
  getPromptId,
} from '../utils/client-requests';
import { isM0, isM1, isM6, replaceM6 } from '../utils/gcode';
import JobStreamReservation, {
  JOB_STREAM_ACTIVE,
  JOB_STREAM_FREE,
  JOB_STREAM_SETTLING,
  JOB_STREAM_STARTING,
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
import { isRealtimeCommand } from '../utils/realtime';
import StatusQueries from '../utils/status-queries';
import { findToolNumber, getToolChangeMessage, isToolNumber } from '../utils/tool-change';
import { in2mm, mapPositionToUnits, mapValueToUnits } from '../utils/units';
import { isUnknownConsoleCommandError, producesReply as producesSmoothieReply } from './replies';
import SmoothieRunner from './SmoothieRunner';
import {
  SMOOTHIE,
  SMOOTHIE_ACTIVE_STATE_ALARM,
  SMOOTHIE_ACTIVE_STATE_HOLD,
  SMOOTHIE_ACTIVE_STATE_IDLE,
  SMOOTHIE_REALTIME_COMMANDS,
  SMOOTHIE_COMMANDS_DURING_JOB,
  SMOOTHIE_REALTIME_COMMANDS_DURING_JOB,
} from './constants';

const log = logger('controller:Smoothie');
const noop = _.noop;

// How long the answer to $G at an M6 may take before it is asked for again, in ms
const HANDOFF_PARSER_STATE_TIMEOUT = 2000;

class SmoothieController {
    type = SMOOTHIE;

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

    // Smoothie
    controller = null;

    ready = false;

    state = {};

    settings = {};

    queryTimer = null;

    actionMask = {
      queryParserState: {
        state: false, // wait for a message containing the current G-code parser modal state
        reply: false // wait for an `ok` or `error` response
      },

      // Respond to user input
      replyParserState: false, // $G
      replyStatusReport: false // ?
    };

    actionTime = {
      queryParserState: 0,
      senderFinishTime: 0
    };

    // Status queries (?): one outstanding at a time, each report matched to its query
    statusQueries = new StatusQueries({ timeout: 5000 });

    // True from a suspend line until Smoothie reports that it has resumed ("// Resuming print") or was
    // not suspended: while suspended, it finishes its queue, saves its state and may run
    // after_suspend_gcode, and shows Idle meanwhile (Player.cpp)
    isSuspended = false;

    // The machine has stopped at an M6, and the parser state there was asked for ($G)
    isHandoffAwaitingParserState = false;

    feedOverride = 100;

    spindleOverride = 100;

    // The tool the program selected last (its last T word sent), or null. The prompt of the
    // tool-change sequence names it.
    programTool = null;

    // Message Slot
    messageSlot = null;

    // Event Trigger
    event = null;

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
    };

    // Feeder
    feeder = null;

    // Manual writes: lines written outside the program stream, until Smoothie answers them.
    // - What counts: CR, LF or a CRLF pair ends a line. Smoothie answers G-code, comments, empty and
    //   other uppercase lines, and some `$` commands; console commands (suspend, resume, version,
    //   ...) and `$I`, `$S`, `$J` get no reply (see replies.js). Realtime commands
    //   (SMOOTHIE_REALTIME_COMMANDS) get no reply and are not counted. A CRLF pair split across two
    //   writes counts as two lines.
    //   Source (Smoothieware edge): on_serial_char_received() in SerialConsole.cpp and USBSerial.cpp
    //   (CR ends a line, the LF of a CRLF pair is dropped), on_console_line_received() in
    //   GcodeDispatch.cpp and SimpleShell.cpp.
    // - Whose reply: an `ok` or `error` that the Sender does not take (job running, or paused with
    //   program lines unanswered) and that does not end the controller's own $G query.
    // - Cleared: on the reset command and when the connection closes.
    manualWrites = new ManualWriteTracker({
      lineTerminator: /\r\n|\r|\n/,
      producesReply: (line) => producesSmoothieReply(line, {
        isHalted: _.get(this.runner, 'state.status.activeState') === SMOOTHIE_ACTIVE_STATE_ALARM,
      }),
    });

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

          // M0 Program Pause
          if (words.find(isM0)) {
            log.debug('M0 Program Pause');

            this.feeder.hold(this.toFeederPrompt({
              data: 'M0',
              msg: this.messageSlot.take() ?? originalLine,
            }));
          }

          // M1 Program Pause
          if (words.find(isM1)) {
            log.debug('M1 Program Pause');

            this.feeder.hold(this.toFeederPrompt({
              data: 'M1',
              msg: this.messageSlot.take() ?? originalLine,
            }));
          }

          // M6 Tool Change
          if (words.find(isM6)) {
            log.debug('M6 Tool Change');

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
        this.connection.write(line + '\n');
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

              // Manual intervention waits until the machine has stopped at the M6
              this.jobStreamReservation.beginHandoff({ runToolChange: false });
              this.isHandoffAwaitingParserState = false;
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

              // The tool-change sequence starts once the machine has stopped at the M6
              this.jobStreamReservation.beginHandoff({ runToolChange: true, tool: this.programTool });
              this.isHandoffAwaitingParserState = false;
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
        this.programTool = null;
        this.sender.rewind();
        this.isSuspended = false;
      });
      this.workflow.on('stop', (...args) => {
        this.emit('workflow:state', this.workflow.state);
        this.sender.rewind();
        this.isSuspended = false;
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

        // The pause at the M6, if any, is over
        this.jobStreamReservation.endHandoff();

        // Resume program execution
        this.sender.unhold();
        this.sender.next();
      });

      // Smoothie
      this.runner = new SmoothieRunner();

      this.runner.on('raw', noop);

      this.runner.on('status', (res) => {
        // The query this report answers, matched by order
        const queryReply = this.statusQueries.takeReport();

        this.settleStoppedJob(res.activeState);

        if (this.actionMask.replyStatusReport) {
          this.actionMask.replyStatusReport = false;
          this.emit('serialport:read', res.raw);
        }

        this.settleToolChangeHandoff(res.activeState, queryReply);
        this.restoreModalAfterProbing();

        // Check if the receive buffer is available in the status report (#115)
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
            // A client's $G: its reply ends with this ok
            this.actionMask.replyParserState = false;
            this.manualWrites.noteReply();
            this.emit('serialport:read', res.raw);
          }
          this.actionMask.queryParserState.reply = false;
          this.finishToolChangeHandoff();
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

          // The last program reply before the M6: ask where the machine is now
          this.advanceToolChangeHandoff();
          return;
        }

        // A late reply to a line of the stopped program: it is no manual line's reply
        if (this.jobStreamReservation.noteProgramReply()) {
          log.debug('Received a reply to a line of the stopped program');
          return;
        }

        this.manualWrites.noteReply();
        this.emit('serialport:read', res.raw);

        // Feeder
        this.feeder.next();

        // The reply may have answered the start hook's last line
        this.continueJobStart();
      });

      this.runner.on('error', (res) => {
        // SimpleShell's answer to an unknown console command (a lowercase line). Console commands
        // get no reply otherwise, so no line waits for this one (see replies.js): it is shown and
        // credited to no line, neither a program line nor a manual line still waiting.
        if (isUnknownConsoleCommandError(res.raw)) {
          this.emit('serialport:read', res.raw);
          return;
        }

        // A program line answers before any manual line written later: while the job runs, and
        // while it is paused with program lines still unanswered (an error can arrive after Pause)
        const isRunning = (this.workflow.state === WORKFLOW_STATE_RUNNING);
        const isPausedWithProgramPending = (this.workflow.state === WORKFLOW_STATE_PAUSED) &&
          (this.sender.state.received < this.sender.state.sent);

        if (isRunning || isPausedWithProgramPending) {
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

        // A late error for a line of the stopped program: show it, it is no manual line's reply
        if (this.jobStreamReservation.noteProgramReply()) {
          this.emit('serialport:read', res.raw);
          return;
        }

        this.manualWrites.noteReply();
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

      this.runner.on('alarm', (res) => {
        this.emit('serialport:read', res.raw);

        // E.g. a probe that did not touch: the rest of the sequence must not run
        this.abortToolChangeSequence(`Smoothie raised ${res.raw}.`);
        this.failProbeSequence(`Smoothie raised ${res.raw}.`);
      });

      // Action commands
      //
      // ```
      // //action:<command>
      // ```
      this.runner.on('action', (res) => {
        log.debug(`action command: action:${res.message}`);

        if (res.message === 'pause') {
          this.workflow.pause({ data: 'action:pause' });
          return;
        }

        if (res.message === 'resume') {
          this.workflow.resume({ data: 'action:resume' });
          return;
        }

        if (res.message === 'cancel') {
          this.workflow.stop();
          return;
        }

        log.error(`Unknown action command: action:${res.message}`);
      });

      this.runner.on('parserstate', (res) => {
        this.actionMask.queryParserState.state = false;
        this.actionMask.queryParserState.reply = true;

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
          this.probedPosition = null;
          if (value.result === 1) {
            const modal = this.runner.getModalGroup();
            const isImperial = modal.units === 'G20';

            // Convert probe result to work coordinates, then to mm
            // Probe data is always stored in mm for consistent compensation math
            const probedPos = {
              x: ensureFiniteNumber(value.x) - Number(wco.x),
              y: ensureFiniteNumber(value.y) - Number(wco.y),
              z: ensureFiniteNumber(value.z) - Number(wco.z),
            };
            if (isImperial) {
              probedPos.x = in2mm(probedPos.x);
              probedPos.y = in2mm(probedPos.y);
              probedPos.z = in2mm(probedPos.z);
            }

            // The autolevel code below changes probedPos
            this.probedPosition = { ...probedPos };
            this.probeRunner.addContact(this.probedPosition);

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
        }
      });

      this.runner.on('version', (res) => {
        this.emit('serialport:read', res.raw);
      });

      this.runner.on('others', (res) => {
        this.emit('serialport:read', res.raw);

        // Smoothie has resumed after a suspend, or was not suspended (resume_command() in Player.cpp)
        if (/^\/\/ (Resuming print|Suspend cleared)|^Not suspended|^Resume aborted/.test(res.raw)) {
          this.isSuspended = false;
          this.advanceToolChangeHandoff();
        }
      });

      const queryStatusReport = () => {
        // Check the ready flag
        if (!(this.ready)) {
          return;
        }

        this.queryStatusReport();
      };

      // The throttle function is executed on the trailing edge of the timeout,
      // the function might be executed even if the query timer has been destroyed.
      const queryParserState = _.throttle(() => {
        // Check the ready flag
        if (!(this.ready)) {
          return;
        }

        // No $G while a job owns the stream: it takes receive buffer space the Sender counts on, and
        // a missed poll is not made up for; the next one after the job releases the stream asks
        // again. A $G sent just before Start is answered before the first program line, and its
        // 3 bytes fit in the 8 bytes the Sender leaves free in the receive buffer.
        if (!this.jobStreamReservation.isFree()) {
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

        if (this.isOpen()) {
          this.writeParserStateQuery(now);
        }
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

        // Smoothie settings
        if (this.settings !== this.runner.settings) {
          this.settings = this.runner.settings;
          this.emit('controller:settings', SMOOTHIE, this.settings);
          this.emit('Smoothie:settings', this.settings); // Backward compatibility
        }

        // Smoothie state
        if (this.state !== this.runner.state) {
          this.state = this.runner.state;
          this.emit('controller:state', SMOOTHIE, this.state);
          this.emit('Smoothie:state', this.state); // Backward compatibility
        }

        // Check the ready flag
        if (!(this.ready)) {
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

        // Last probe result
        ...createProbedPositionVariables(this.probedPosition, modal),

        // Tool
        tool: Number(tool) || 0,

        // Global objects
        ...globalObjects,
      });
    }

    clearActionValues() {
      this.actionMask.queryParserState.state = false;
      this.actionMask.queryParserState.reply = false;
      this.actionMask.replyParserState = false;
      this.actionMask.replyStatusReport = false;
      this.actionTime.queryParserState = 0;
      this.actionTime.senderFinishTime = 0;
      this.isHandoffAwaitingParserState = false;

      // On a new connection, Smoothie owes no status report
      this.statusQueries.clear();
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

    async initController() {
      // Check if it is Smoothieware
      this.command('gcode', 'version');

      await delay(50);
      this.event.trigger('controller:ready');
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

        // Set ready flag to true
        this.ready = true;

        // Initialize controller
        this.initController();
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
        socket.emit('controller:settings', SMOOTHIE, this.settings);
        socket.emit('Smoothie:settings', this.settings); // Backward compatibility
      }
      if (!_.isEmpty(this.state)) {
        // controller state
        socket.emit('controller:state', SMOOTHIE, this.state);
        socket.emit('Smoothie:state', this.state); // Backward compatibility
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
        socket.emit(eventName, ...args);
      });
    }

    /**
     * @brief Moves the job's reservation on from a status report. Alarm means Smoothie halted (reset,
     *   kill or limit) and flushed its queue, so the job's lines and moves are gone. In a stopped job,
     *   Hold keeps the moves until a reset discards them, and Idle with every program line and manual
     *   line (e.g. of a cancelled start hook) answered means the job has settled. Smoothie writes replies and reports in order, so a report read
     *   after the last reply describes the machine after that reply.
     * @param activeState - the active state from the status report
     */
    settleStoppedJob(activeState) {
      const phase = this.jobStreamReservation.getPhase();

      if (phase === JOB_STREAM_FREE) {
        return;
      }

      if (activeState === SMOOTHIE_ACTIVE_STATE_ALARM) {
        this.cancelJobStart('Cancelled the program start: Smoothie halted.');
        this.failProbeSequence('Smoothie halted.');
        if (phase === JOB_STREAM_ACTIVE) {
          this.emit('serialport:read', 'Stopped the program: Smoothie halted and discarded its remaining lines.');
          this.workflow.stop();
        }
        this.dropJobStream('Smoothie halted');
        return;
      }

      if (phase !== JOB_STREAM_SETTLING) {
        return;
      }

      if (activeState === SMOOTHIE_ACTIVE_STATE_HOLD) {
        this.jobStreamReservation.stop({ held: true });
        return;
      }

      const isEveryLineAnswered = !this.jobStreamReservation.hasUnansweredProgramLines() &&
        (this.manualWrites.getUnansweredLineCount() === 0);
      if (isEveryLineAnswered && (activeState === SMOOTHIE_ACTIVE_STATE_IDLE)) {
        this.releaseJobStream();
      }
    }

    /**
     * @brief Writes one of Smoothie's job-control lines (suspend, resume). Smoothie answers neither
     *   with a reply (console commands, see replies.js). A suspend counts until Smoothie reports
     *   that it has resumed.
     * @param line - 'suspend' or 'resume'
     */
    writeJobControlLine(line) {
      if (line === 'suspend') {
        this.isSuspended = true;
      }
      this.writeln(line);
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
     * @param reason - why the stop hook does not run, for the Console (e.g. 'Smoothie was reset')
     */
    dropJobStream(reason) {
      const stopHookCommands = this.jobStreamReservation.release();
      if (stopHookCommands.length > 0) {
        this.emit('serialport:read', `Did not run the stop hook: ${reason}.`);
      }
    }

    /**
     * @brief Tells whether Smoothie has reached the point where the job paused (M0, M1 or M6): every
     *   program line written is answered, and Smoothie is Idle or in Hold.
     * @return true if the machine has stopped at the pause point
     */
    hasReachedPausePoint() {
      // At an M6: the M6 handoff has settled (see settleToolChangeHandoff())
      if (this.jobStreamReservation.getHandoffPhase() !== null) {
        return this.jobStreamReservation.getHandoffPhase() === M6_HANDOFF_SETTLED;
      }

      const { sent, received } = this.sender.state;
      const activeState = _.get(this.runner.state, 'status.activeState');

      return (received >= sent) &&
        ((activeState === SMOOTHIE_ACTIVE_STATE_IDLE) || (activeState === SMOOTHIE_ACTIVE_STATE_HOLD));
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
     * @brief Tells whether the operator held Smoothie (suspend, or a raw feed hold) on its way to the
     *   M6 the job paused at. The tool change waits for Idle, so cycle start must release this hold
     *   without resuming the program.
     * @return true if Smoothie is suspended or in Hold and the M6 handoff has not settled
     */
    isFeedHeldBeforePausePoint() {
      const phase = this.jobStreamReservation.getHandoffPhase();
      const activeState = _.get(this.runner.state, 'status.activeState');

      return (phase !== null) && (phase !== M6_HANDOFF_SETTLED) &&
        (this.isSuspended || (activeState === SMOOTHIE_ACTIVE_STATE_HOLD));
    }

    /**
     * @brief Writes a status query (?) unless one is outstanding: the poll, the named statusreport
     *   command and a client's raw ? share one outstanding query, and its report answers all of
     *   them. The query keeps a mark of the program lines written and answered at this moment, so
     *   its report can tell whether it describes Smoothie after the last program reply.
     * @return true if a query was written
     */
    queryStatusReport() {
      if (!this.isOpen()) {
        return false;
      }

      const now = new Date().getTime();
      if (this.statusQueries.isOverdue(now)) {
        log.debug('Continue status report query: no report for 5 seconds');
      }

      if (!this.statusQueries.canQuery(now)) {
        return false;
      }

      const { sent, received } = this.sender.state;
      // A query written while a suspend is still in effect describes the suspended machine
      const mark = {
        programLinesSent: sent,
        isAfterProgramReplies: (received >= sent) && !this.manualWrites.hasOutstandingWrites() && !this.isSuspended,
      };
      this.statusQueries.noteQuery(now, mark);
      this.connection.write('?');
      log.silly('> ?');

      if (mark.isAfterProgramReplies) {
        this.jobStreamReservation.confirmHandoff();
      }

      return true;
    }

    /**
     * @brief Asks Smoothie for a status report once every line written before the M6 is answered;
     *   its report settles the handoff (see settleToolChangeHandoff()).
     */
    advanceToolChangeHandoff() {
      const phase = this.jobStreamReservation.getHandoffPhase();
      if ((phase === null) || (phase === M6_HANDOFF_SETTLED)) {
        return;
      }

      const { sent, received } = this.sender.state;
      if ((received >= sent) && !this.manualWrites.hasOutstandingWrites()) {
        this.queryStatusReport();
      }
    }

    /**
     * @brief Forgets the parser state query ($G) in flight, because a reset has discarded it. Otherwise
     *   the next query would wait 10 seconds for its answer, and a command that depends on the units or
     *   the work coordinate system would use those from before the reset.
     */
    discardParserStateQuery() {
      this.actionMask.queryParserState.state = false;
      this.actionMask.queryParserState.reply = false;
      this.actionMask.replyParserState = false;
    }

    /**
     * @brief Asks Smoothie for its parser state ($G). The caller has checked that no other $G is unanswered.
     * @param now - the current time in milliseconds
     */
    writeParserStateQuery(now) {
      this.actionMask.queryParserState.state = true;
      this.actionMask.queryParserState.reply = false;
      this.actionTime.queryParserState = now;
      this.connection.write('$G\n');
    }

    /**
     * @brief Asks for the parser state at the M6. While a program runs, no $G is written, so the last one is
     *   from before the start. The tool change needs what the program has set since: the units, the work
     *   coordinate system and the spindle. Every program line is answered, so $G has room in the receive
     *   buffer. Asks again if there is no answer in time.
     */
    requestHandoffParserState() {
      const now = new Date().getTime();
      const isUnanswered = this.isHandoffAwaitingParserState &&
        (now - this.actionTime.queryParserState < HANDOFF_PARSER_STATE_TIMEOUT);
      if (isUnanswered) {
        return;
      }

      this.isHandoffAwaitingParserState = true;
      this.writeParserStateQuery(now);
    }

    /**
     * @brief Settles the M6 handoff once the parser state at the M6 is known. The built-in tool-change
     *   sequence, if any, starts now.
     */
    finishToolChangeHandoff() {
      if (!this.isHandoffAwaitingParserState) {
        return;
      }
      this.isHandoffAwaitingParserState = false;

      const phase = this.jobStreamReservation.getHandoffPhase();
      if ((phase === null) || (phase === M6_HANDOFF_SETTLED)) {
        return; // stopped in the meantime
      }

      const handoff = this.jobStreamReservation.settleHandoff();
      log.debug(`The machine has stopped at the M6: runToolChange=${handoff.runToolChange}`);

      if (handoff.runToolChange) {
        this.jobStreamReservation.startToolChangeSequence();
        this.command('tool:change', { tool: handoff.tool });
      } else {
        // Ignore M6: manual intervention, through the Console, widgets and macros, until Resume
        this.feeder.unlock();
        this.emit('serialport:read', 'The machine has stopped at the tool change (M6). Manual commands are accepted, one at a time, until you resume the program.');
      }
    }

    /**
     * @brief Settles the M6 handoff on a status report that answers a query written after the last
     *   program and job-control reply, with no program line written since, and that shows Smoothie
     *   Idle and not suspended. Smoothie answers `suspend` before it has suspended: it waits for its
     *   queue to empty, saves its state and may run after_suspend_gcode, and shows Idle meanwhile,
     *   so Idle during a suspend is no evidence. A report that answers an earlier query is no
     *   evidence either. The parser state is asked for before the handoff settles.
     * @param activeState - the active state from the status report
     * @param queryReply - { mark } of the query the report answers, or null if no query was in line
     */
    settleToolChangeHandoff(activeState, queryReply) {
      const phase = this.jobStreamReservation.getHandoffPhase();
      if ((phase === null) || (phase === M6_HANDOFF_SETTLED)) {
        return;
      }

      const mark = queryReply ? queryReply.mark : null;
      const isAfterLastReply = !!mark && mark.isAfterProgramReplies &&
        (mark.programLinesSent === this.sender.state.sent);

      if (isAfterLastReply && !this.isSuspended && (activeState === SMOOTHIE_ACTIVE_STATE_IDLE)) {
        this.requestHandoffParserState();
        return;
      }

      // The report answered a query from before the last reply: ask again now
      if (!isAfterLastReply) {
        this.advanceToolChangeHandoff();
      }
    }

    /**
     * @brief Collects the job and manual-write state that the admission checks decide on.
     * @return { reservationPhase, workflowState, isProgramLoaded, isFeederIdle, unansweredManualLines,
     *   hasPartialManualLine, isFeederHeld, isProbeSequenceRunning, pauseReason, hasReachedPausePoint,
     *   isFeedHeldBeforePausePoint, manualIntervention, isJogging, isToolChangeRunning,
     *   toolChangeAbortReason, feederPromptId } (see controllers/utils/client-requests.js)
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
        isFeedHeldBeforePausePoint: this.isFeedHeldBeforePausePoint(),
        manualIntervention: this.jobStreamReservation.getManualIntervention(),
        isJogging: false, // jog lines queue in Smoothie like any other line
        isToolChangeRunning: this.jobStreamReservation.isToolChangeSequenceRunning(),
        toolChangeAbortReason: this.jobStreamReservation.getToolChangeAbortReason(),
        feederPromptId: this.feeder.state.hold ? _.get(this.feeder.state, 'holdReason.promptId', null) : null,
      };
    }

    /**
     * @brief Checks whether a client request may go to Smoothie now.
     * @param request - { type: 'command', cmd, args } or { type: 'write' | 'writeln', data }
     * @return { allowed: true }, or { allowed: false, reason } with the refusal message for the requester
     */
    checkClientRequest(request) {
      return checkClientRequestDuringJob(request, {
        jobState: this.getJobState(),
        commandsDuringJob: SMOOTHIE_COMMANDS_DURING_JOB,
        realtimeCommandsDuringJob: SMOOTHIE_REALTIME_COMMANDS_DURING_JOB,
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
     * @brief Puts back the modal state after a probe sequence that did not finish, e.g. G90. Waits until
     *   the machine is idle: in an alarm, the lines would be refused.
     */
    restoreModalAfterProbing() {
      const canSend = this.runner.isIdle() && this.jobStreamReservation.isFree() && !this.probeRunner.isBusy() &&
        !this.manualWrites.hasOutstandingWrites() && (this.feeder.size() === 0) && !this.feeder.state.hold;
      if (!this.modalRestoreLines || !canSend) {
        return;
      }

      const lines = this.modalRestoreLines;
      this.modalRestoreLines = null;
      this.command('gcode', lines);
    }

    /**
     * @brief Collects what a probe sequence depends on.
     * @return { controllerType, modal, isReady, isProbeActive } (see controllers/utils/probe-sequence.js)
     */
    getProbeMachineState() {
      return {
        controllerType: SMOOTHIE,
        modal: this.runner.getModalGroup(),
        isReady: this.runner.isIdle(),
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

          // The stopped job keeps the stream until its unanswered lines are answered and Smoothie is
          // Idle. In Hold, Smoothie keeps the job's moves until a reset discards them; writing
          // `resume` here would run them to the end.
          const { sent, received } = this.sender.state;
          const isHeld = (_.get(this.state, 'status.activeState', '') === SMOOTHIE_ACTIVE_STATE_HOLD);
          const isJobStopped = !this.jobStreamReservation.isFree();

          this.workflow.stop();
          this.jobStreamReservation.stop({
            unansweredProgramLines: sent - received,
            held: isHeld,
            stopHookCommands,
          });

          if (isJobStopped) {
            // Stop ends the job's tool-change sequence: its queued lines and its prompt are discarded
            this.feeder.reset();
          } else if (stopHookCommands.length > 0) {
            // No job owns the stream: the stop hook runs now
            this.command('gcode', stopHookCommands);
          }
        },
        'pause': () => {
          log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
          this.command('gcode:pause');
        },
        'gcode:pause': () => {
          this.event.trigger('gcode:pause');

          this.workflow.pause();

          this.writeJobControlLine('suspend');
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

          // A hold on the way to the M6: release it, and keep the program paused at the M6
          if (this.isFeedHeldBeforePausePoint()) {
            if (this.isSuspended) {
              this.writeJobControlLine('resume');
            } else {
              this.write('~');
            }
            this.emit('serialport:read', 'Released the hold. The program stays paused until the machine has stopped at the tool change (M6).');
            return;
          }

          this.event.trigger('gcode:resume');

          this.writeJobControlLine('resume');

          this.workflow.resume();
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
          this.writeJobControlLine('resume');
          this.feeder.unhold();

          // In the tool-change sequence, a line still unanswered sends the next one with its reply:
          // one line of the sequence is in flight, so the line after a failing one does not run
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

          this.writeJobControlLine('suspend');
        },
        'cyclestart': () => {
          // At a paused job, Cycle Start is the job's Resume, with its checks
          if (this.isJobPaused()) {
            this.command('gcode:resume');
            return;
          }

          this.event.trigger('cyclestart');

          this.writeJobControlLine('resume');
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

          // Not supported
        },
        'unlock': () => {
          this.writeln('$X');
        },
        'reset': () => {
          this.cancelJobStart('Cancelled the program start: the controller is being reset.');

          // Taken before workflow.stop() rewinds the Sender: a reply written before the reset takes
          // effect still belongs to the job
          const { sent, received } = this.sender.state;
          this.workflow.stop();

          // The job keeps the stream until Smoothie reports the halt that discards its moves
          this.jobStreamReservation.stop({ unansweredProgramLines: sent - received, held: true });

          this.feeder.reset();

          this.write('\x18'); // ^x

          // The reset discards the lines Smoothie has not answered
          this.manualWrites.reset();
          this.discardParserStateQuery();
        },
        // Feed Overrides
        // @param {number} value A percentage value between 10 and 200. A value of zero will reset to 100%.
        'feedOverride': () => {
          const [value] = args;
          let feedOverride = this.runner.state.status.ovF;

          if (value === 0) {
            feedOverride = 100;
          } else if ((feedOverride + value) > 200) {
            feedOverride = 200;
          } else if ((feedOverride + value) < 10) {
            feedOverride = 10;
          } else {
            feedOverride += value;
          }
          this.command('gcode', 'M220S' + feedOverride);

          // enforce state change
          this.runner.state = {
            ...this.runner.state,
            status: {
              ...this.runner.state.status,
              ovF: feedOverride
            }
          };
        },
        // Spindle Speed Overrides
        // @param {number} value A percentage value between 10 and 200. A value of zero will reset to 100%.
        'spindleOverride': () => {
          const [value] = args;
          let spindleOverride = this.runner.state.status.ovS;

          if (value === 0) {
            spindleOverride = 100;
          } else if ((spindleOverride + value) > 200) {
            spindleOverride = 200;
          } else if ((spindleOverride + value) < 10) {
            spindleOverride = 10;
          } else {
            spindleOverride += value;
          }
          this.command('gcode', 'M221S' + spindleOverride);

          // enforce state change
          this.runner.state = {
            ...this.runner.state,
            status: {
              ...this.runner.state.status,
              ovS: spindleOverride
            }
          };
        },
        // Rapid Overrides
        'rapidOverride': () => {
          // Not supported
        },
        'lasertest:on': () => {
          const [power = 0, duration = 0] = args;

          this.writeln('M3');
          // Firing laser at <power>% power and entering manual mode
          this.writeln('fire ' + ensurePositiveNumber(power));
          if (duration > 0) {
            // http://smoothieware.org/g4
            // Dwell S<seconds> or P<milliseconds>
            // Note that if `grbl_mode` is set to `true`, then the `P` parameter
            // is the duration to wait in seconds, not milliseconds, as a float value.
            // This is to confirm to G-code standards.
            this.writeln('G4P' + ensurePositiveNumber(duration / 1000));
            // Turning laser off and returning to auto mode
            this.writeln('fire off');
            this.writeln('M5');
          }
        },
        'lasertest:off': () => {
          // Turning laser off and returning to auto mode
          this.writeln('fire off');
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
          lines.push(`%msg ${getToolChangeMessage(tool)}`);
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
              this.modalRestoreLines = createModalRestoreLines(machineState.modal, SMOOTHIE);
            }
            callback(err);
          };
          if (!this.probeRunner.start(request, sequence, onEnd)) {
            callback({ message: 'The feeder is not available for probing.' });
            return;
          }

          this.feeder.next();
        },
        // Stops the running probe sequence and the machine
        'probe:stop': () => {
          if (!this.probeRunner.requestStop()) {
            return;
          }

          // Smoothie halts on a reset, also in the middle of a probe move
          this.command('reset');
          this.probeRunner.finishStop('Smoothie was halted. Unlock it, and check the work position before you continue.');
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

      if (isRealtimeCommand(data, SMOOTHIE_REALTIME_COMMANDS)) {
        // The character alone: Smoothie reads a line ending after it as an empty line and answers
        // it with `ok`, which the Sender would take for a program line's reply
        const realtimeCommand = data.charAt(0);

        this.emit('serialport:write', realtimeCommand, {
          ...context,
          source: WRITE_SOURCE_CLIENT
        });

        // A client's status query shares the outstanding query, if any: its report answers both
        if (realtimeCommand === '?') {
          this.actionMask.replyStatusReport = true;
          this.queryStatusReport();
          return;
        }

        this.connection.write(realtimeCommand);
        log.silly(`> ${JSON.stringify(realtimeCommand)}`);
        return;
      }

      const cmd = data.trim();
      this.actionMask.replyStatusReport = (cmd === '?') || this.actionMask.replyStatusReport;
      this.actionMask.replyParserState = (cmd === '$G') || this.actionMask.replyParserState;

      this.emit('serialport:write', data, {
        ...context,
        source: WRITE_SOURCE_CLIENT
      });
      this.manualWrites.noteWrite(data);
      this.connection.write(data);
      log.silly(`> ${data}`);
    }

    writeln(data, context) {
      if (isRealtimeCommand(data, SMOOTHIE_REALTIME_COMMANDS)) {
        this.write(data, context);
      } else {
        this.write(data + '\n', context);
      }
    }
}

export default SmoothieController;
