import {
  ensureArray,
  ensureFiniteNumber,
  ensureNumber,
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
  JOB_STREAM_AWAITING_DISCARD,
  JOB_STREAM_SETTLING,
  JOB_STREAM_STARTING,
  M6_HANDOFF_CONFIRMING,
  M6_HANDOFF_PENDING,
  M6_HANDOFF_SETTLED,
} from '../utils/job-stream-reservation';
import ManualWriteTracker from '../utils/manual-writes';
import {
  PROBE_STOP_MAX_TIME,
  PROBE_STOP_MIN_TIME,
  ProbeRunner,
  createModalRestoreLines,
  createProbedPositionVariables,
  createProbeSequence,
  getProbeStartError,
} from '../utils/probe-sequence';
import { isRealtimeCommand } from '../utils/realtime';
import { findToolNumber, getToolChangeMessage, isToolNumber } from '../utils/tool-change';
import { in2mm, mapPositionToUnits, mapValueToUnits } from '../utils/units';
import TinyGRunner from './TinyGRunner';
import {
  TINYG,
  TINYG_PLANNER_BUFFER_LOW_WATER_MARK,
  TINYG_SINGLE_CHARACTER_COMMANDS,
  TINYG_PLANNER_BUFFER_HIGH_WATER_MARK,
  TINYG_SERIAL_BUFFER_LIMIT,
  TINYG_STATUS_CODES,
  TINYG_COMMANDS_DURING_JOB,
  TINYG_SINGLE_CHARACTER_COMMANDS_DURING_JOB,
  TINYG_MACHINE_STATE_HOLD,
} from './constants';

const SENDER_STATUS_NONE = 'none';
const SENDER_STATUS_NEXT = 'next';
const SENDER_STATUS_ACK = 'ack';

const log = logger('controller:TinyG');
const noop = () => {};

class TinyGController {
    type = TINYG;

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

    // TinyG
    tinyg = null;

    ready = false;

    state = {};

    settings = {};

    sr = {
      stat: true, // machine state
      line: true, // runtime line number
      vel: true, // current velocity
      feed: true, // feed rate
      unit: true, // units mode
      coor: true, // coordinate system
      momo: true, // motion mode
      plan: true, // plane select
      path: true, // path control mode
      dist: true, // distance mode
      admo: true, // arc distance mode
      frmo: true, // feed rate mode
      tool: true, // active tool
      posx: true,
      posy: true,
      posz: true,
      posa: true,
      posb: true,
      posc: true,
      mpox: true,
      mpoy: true,
      mpoz: true,
      mpoa: true,
      mpob: true,
      mpoc: true,
      //spe: true, // [edge-082.10] Spindle enable (removed in edge-101.03)
      //spd: true, // [edge-082.10] Spindle direction (removed in edge-101.03)
      spc: true, // [edge-101.03] Spindle control
      sps: true, // [edge-082.10] Spindle speed
      com: true, // [edge-082.10] Mist coolant
      cof: true, // [edge-082.10] Flood coolant
      // Tool table offsets
      tofx: true,
      tofy: true,
      tofz: true,
      tofa: true,
      tofb: true,
      tofc: true,
    };

    timer = {
      query: null,
      energizeMotors: null
    };

    energizeMotorsTimer = null;

    blocked = false;

    senderStatus = SENDER_STATUS_NONE;

    actionTime = {
      energizeMotors: 0,
      senderFinishTime: 0
    };

    // The tool the program selected last (its last T word sent), or null. The prompt of the
    // tool-change sequence names it.
    programTool = null;

    // The same as isToolChangeResponse, for a line of a probe sequence
    isProbeSequenceResponse = false;

    // True from a response to a line of the tool-change sequence until its footer: the footer's
    // status decides whether the sequence goes on
    isToolChangeResponse = false;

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

    // When the user stopped the probe sequence, as a timestamp in ms
    probeStopTime = 0;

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

    // Manual writes: lines written outside the program stream, until TinyG answers them.
    // - What counts: CR or LF ends a line. TinyG answers every line with a response ({"r":...}),
    //   but not an empty line or a single-character command (TINYG_SINGLE_CHARACTER_COMMANDS).
    //   g2core reads `%` as a command only during a feed hold or right after `!`; anywhere else it
    //   is a G-code comment line and gets a response. The controller writes `%` only after `!`.
    //   Source (synthetos/g2 edge): LineRXBuffer::_scanBuffer() in xio.cpp skips empty lines and
    //   the line ending after a single-character command; _dispatch_kernel() in controller.cpp
    //   handles those commands without a response.
    // - Whose reply: a response that the Sender does not take (job running, or paused with program
    //   lines unanswered) and that is not an unsolicited report. Queue and status reports
    //   ({"qr":...}, {"sr":...}) are not responses.
    // - Cleared: on the reset command and when the connection closes.
    manualWrites = new ManualWriteTracker({
      lineTerminator: /\r|\n/,
      producesReply: (line) => {
        const text = line.trim();
        return (text.length > 0) && !TINYG_SINGLE_CHARACTER_COMMANDS.includes(text);
      },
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
        // https://github.com/synthetos/g2/wiki/JSON-Active-Comments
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
      this.sender = new Sender(SP_TYPE_SEND_RESPONSE, {
        // https://github.com/synthetos/g2/wiki/JSON-Active-Comments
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

        // Remove blanks to reduce the amount of bandwidth
        line = String(line).replace(/\s+/g, '');
        if (line.length === 0) {
          log.warn(`Expected non-empty line: N=${this.sender.state.sent}`);
          return;
        }

        // Replace line numbers with the number of lines sent
        const n = this.sender.state.sent;
        line = ('' + line).replace(/^N[0-9]*/, '');
        line = ('N' + n + line);

        this.connection.write(line + '\n');
        log.silly(`data: n=${n}, line="${line}"`);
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
        this.blocked = false;
        this.senderStatus = SENDER_STATUS_NONE;
        this.sender.rewind();
      });
      this.workflow.on('stop', (...args) => {
        this.emit('workflow:state', this.workflow.state);
        this.blocked = false;
        this.senderStatus = SENDER_STATUS_NONE;
        this.sender.rewind();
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

      // TinyG
      this.runner = new TinyGRunner();

      this.runner.on('raw', (res) => {
        if (this.workflow.state === WORKFLOW_STATE_IDLE) {
          this.emit('serialport:read', res.raw);
        }
      });

      // https://github.com/synthetos/g2/wiki/g2core-Communications
      this.runner.on('r', (r) => {
        //
        // Ignore unrecognized commands
        //
        if (r && r.spe === null) {
          this.sr.spe = false; // No spindle enable
        }
        if (r && r.spd === null) {
          this.sr.spd = false; // No spindle direction
        }
        if (r && r.spc === null) {
          this.sr.spc = false; // No spindle control
        }
        if (r && r.sps === null) {
          this.sr.sps = false; // No spindle speed
        }
        if (r && r.com === null) {
          this.sr.com = false; // No mist coolant
        }
        if (r && r.cof === null) {
          this.sr.cof = false; // No flood coolant
        }

        // Handle probe response (prb)
        // TinyG returns probe results in the JSON response as {"r":{"prb":{"e":1,"x":0,"y":0,"z":-1.5}}}
        const prb = _.get(r, 'r.prb') || _.get(r, 'prb');
        if (prb && prb.e !== 1) {
          this.probedPosition = null;
          this.failProbeSequence('the probe did not touch.');
        }
        if (prb && prb.e === 1) {
          log.debug('[autolevel] TinyG probe response received:', prb);

          // Machine position (always mm in TinyG/g2core)
          const {
            x: mposx,
            y: mposy,
            z: mposz,
            a: mposa,
            b: mposb,
            c: mposc,
          } = this.runner.getMachinePosition();

          // Work position (follows G20/G21 in TinyG/g2core)
          const {
            x: posx,
            y: posy,
            z: posz,
            a: posa,
            b: posb,
            c: posc,
          } = this.runner.getWorkPosition();

          // TinyG/g2core: prb and mpos are always in mm, wpos follows G20/G21.
          // Convert wpos to mm so WCO is computed entirely in mm.
          const modal = this.runner.getModalGroup();
          const isImperial = modal.units === 'G20';

          const wco = {
            x: (Number(mposx) - (isImperial ? in2mm(posx) : Number(posx))).toFixed(3),
            y: (Number(mposy) - (isImperial ? in2mm(posy) : Number(posy))).toFixed(3),
            z: (Number(mposz) - (isImperial ? in2mm(posz) : Number(posz))).toFixed(3),
            a: (Number(mposa) - (isImperial ? in2mm(posa) : Number(posa))).toFixed(3),
            b: (Number(mposb) - (isImperial ? in2mm(posb) : Number(posb))).toFixed(3),
            c: (Number(mposc) - (isImperial ? in2mm(posc) : Number(posc))).toFixed(3),
          };

          // Probe data is always stored in mm for consistent compensation math
          // prb(mm) - wco(mm) = work coordinates in mm
          const probedPos = {
            x: ensureFiniteNumber(prb.x) - Number(wco.x),
            y: ensureFiniteNumber(prb.y) - Number(wco.y),
            z: ensureFiniteNumber(prb.z) - Number(wco.z),
          };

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
            // Example: probe a grid point at X0.25 Y0.25 inches.
            //
            // g2core                              CNCjs
            // ------                              -----
            // G20 (inches)  ---- G20 status ----> modal.units = G20
            //                                     autolevel:start saves gridUnits = G20
            //               <--- G0 X0.25 Y0.25 - Move to the intended grid point
            //               <--- G38.2 ---------- Start probing Z
            // Probe in mm   ---- G21 status ----> modal.units = G21
            // Restore G20
            // Queue G20 status
            //               ---- bare prb ------> Convert grid X/Y using saved gridUnits.
            //                                     The last status CNCjs received still says G21.
            //               ---- G20 status ----> modal.units = G20
            //
            // X/Y come from the intended grid point: 0.25 in * 25.4 = 6.35 mm.
            // Motor-step quantization can make the reported Y look like a separate row:
            //
            //   Y6.349 (reported, after offset)  |--- 0.001 mm ---|  Y6.350 (grid)
            //
            // Z comes from the probe reading minus the work coordinate offset:
            //   2.40 mm - 2.50 mm = -0.10 mm
            // Store the point in work coordinates: (6.35, 6.35, -0.10) mm.
            const gridNode = this.probeState.probePoints[this.probeState.probedPositions.length];
            const gridUnits = this.probeState.gridUnits || modal.units;
            const isImperialGrid = gridUnits === 'G20';
            probedPos.x = isImperialGrid ? in2mm(gridNode.x) : gridNode.x;
            probedPos.y = isImperialGrid ? in2mm(gridNode.y) : gridNode.y;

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

        // An unsolicited probe report is not the reply to a line: do not ack the sender or advance the feeder.
        if (r && r.unsolicited) {
          return;
        }

        const { hold, sent, received } = this.sender.state;

        // A response that carries a queue or status report the runner did not emit as such (e.g. a
        // queue report of 0) answers the controller's own query line, not a program line
        const isJobStreaming = (this.workflow.state === WORKFLOW_STATE_RUNNING) ||
          ((this.workflow.state === WORKFLOW_STATE_PAUSED) && (received < sent));
        if (isJobStreaming && (_.has(r, 'qr') || _.has(r, 'sr'))) {
          this.manualWrites.noteReply();
          return;
        }

        if (this.workflow.state === WORKFLOW_STATE_RUNNING) {
          const n = _.get(r, 'r.n') || _.get(r, 'n');
          if (n !== sent) {
            log.warn(`Expression: n (${n}) === sent (${sent})`);
          }
          log.silly(`ack: n=${n}, blocked=${this.blocked}, hold=${hold}, sent=${sent}, received=${received}`);
          this.senderStatus = SENDER_STATUS_ACK;
          if (!this.blocked) {
            this.sender.ack();
            this.sender.next();
            this.senderStatus = SENDER_STATUS_NEXT;
          }
          return;
        }

        // The execution can be manually paused or issue a M0 command to pause
        // * M0, M1 Program Pause
        // * M2, M30 Program End
        // * M6 Tool Change
        if ((this.workflow.state === WORKFLOW_STATE_PAUSED) && (received < sent)) {
          if (!hold) {
            log.error('The sender does not hold off during the paused state');
          }
          if (received + 1 >= sent) {
            log.debug(`Stop sending G-code: hold=${hold}, sent=${sent}, received=${received + 1}`);
          }
          const n = _.get(r, 'r.n') || _.get(r, 'n');
          if (n !== sent) {
            log.warn(`Expression: n (${n}) === sent (${sent})`);
          }
          log.silly(`ack: n=${n}, blocked=${this.blocked}, hold=${hold}, sent=${sent}, received=${received}`);
          this.senderStatus = SENDER_STATUS_ACK;
          this.sender.ack();
          this.sender.next();
          this.senderStatus = SENDER_STATUS_NEXT;

          // The last program response before the M6: ask for a queue report
          this.advanceToolChangeHandoff();
          return;
        }

        console.assert(this.workflow.state !== WORKFLOW_STATE_RUNNING, `workflow.state !== '${WORKFLOW_STATE_RUNNING}'`);

        // A late response to a line of the stopped program: it is no manual line's response
        if (this.jobStreamReservation.noteProgramReply()) {
          log.debug('Received a response to a line of the stopped program');
          this.settleStoppedJob();
          return;
        }

        // The response to a line from a client, a macro or the feeder
        this.manualWrites.noteReply();

        // A stopped job also waits for the manual lines written around the stop (e.g. its queue report)
        this.settleStoppedJob();

        // The response to the queue report at the M6: the tool-change sequence may own the Feeder now
        if (this.advanceToolChangeHandoff()) {
          return;
        }

        // A start hook line: its footer, which follows, decides whether the hook continues
        if (this.jobStreamReservation.getPhase() === JOB_STREAM_STARTING) {
          return;
        }

        // A line of the tool-change sequence: its footer, which follows, decides whether the
        // sequence continues
        if (this.jobStreamReservation.isToolChangeSequenceRunning()) {
          this.isToolChangeResponse = true;
          return;
        }

        // The same for a line of a probe sequence
        if (this.feeder.isSequenceRunning()) {
          this.isProbeSequenceResponse = true;
          return;
        }

        // Feeder
        this.feeder.next();
      });

      this.runner.on('qr', ({ qr }) => {
        log.silly(`planner queue: qr=${qr}, lw=${TINYG_PLANNER_BUFFER_LOW_WATER_MARK}, hw=${TINYG_PLANNER_BUFFER_HIGH_WATER_MARK}`);

        this.state.qr = qr;

        this.settleStoppedJob();

        if (qr <= TINYG_PLANNER_BUFFER_LOW_WATER_MARK) {
          this.blocked = true;
          return;
        }

        if (qr >= TINYG_PLANNER_BUFFER_HIGH_WATER_MARK) {
          this.blocked = false;
        }

        if (this.workflow.state === WORKFLOW_STATE_RUNNING) {
          const { hold, sent, received } = this.sender.state;
          log.silly(`sender: status=${this.senderStatus}, hold=${hold}, sent=${sent}, received=${received}`);
          if (this.senderStatus === SENDER_STATUS_NEXT) {
            if (hold && (received >= sent) && (qr >= this.runner.plannerBufferPoolSize)) {
              log.debug(`Continue sending G-code: hold=${hold}, sent=${sent}, received=${received}, qr=${qr}`);
              this.sender.unhold();
              this.sender.next();
              this.senderStatus = SENDER_STATUS_NEXT;
            }
          } else if (this.senderStatus === SENDER_STATUS_ACK) {
            this.sender.ack();
            this.sender.next();
            this.senderStatus = SENDER_STATUS_NEXT;
          }
          return;
        }

        // The execution is manually paused
        if ((this.workflow.state === WORKFLOW_STATE_PAUSED) && (this.senderStatus === SENDER_STATUS_ACK)) {
          const { hold, sent, received } = this.sender.state;
          log.silly(`sender: status=${this.senderStatus}, hold=${hold}, sent=${sent}, received=${received}`);
          if (received >= sent) {
            log.error(`Expression: received (${received}) < sent (${sent})`);
          }
          if (!hold) {
            log.error('The sender does not hold off during the paused state');
          }
          if (received + 1 >= sent) {
            log.debug(`Stop sending G-code: hold=${hold}, sent=${sent}, received=${received + 1}`);
          }
          this.sender.ack();
          this.sender.next();
          this.senderStatus = SENDER_STATUS_NEXT;

          // The last program response before the M6: ask for a queue report
          this.advanceToolChangeHandoff();
          return;
        }

        console.assert(this.workflow.state !== WORKFLOW_STATE_RUNNING, `workflow.state !== '${WORKFLOW_STATE_RUNNING}'`);

        // A queue report at the M6: the planner may have run empty
        if (this.advanceToolChangeHandoff()) {
          return;
        }

        // Feeder
        if (this.feeder.state.hold) {
          const { data } = { ...this.feeder.state.holdReason };
          if ((data === BUILTIN_COMMAND_WAIT) && (qr >= this.runner.plannerBufferPoolSize)) {
            this.feeder.unhold();
          }
        }

        // The tool-change sequence goes on with each line's response (see the 'f' handler), not
        // with queue reports, so that the line after a failing one is never sent
        if (this.jobStreamReservation.isToolChangeSequenceRunning() || this.feeder.isSequenceRunning()) {
          return;
        }

        this.feeder.next();
      });

      this.runner.on('sr', (sr) => {
        this.settleStoppedJob();

        // A status report at the M6: the machine may have stopped
        this.advanceToolChangeHandoff();

        this.continueProbeStop();
        this.restoreModalAfterProbing();
      });

      this.runner.on('fb', (fb) => {
      });

      this.runner.on('hp', (hp) => {
      });

      this.runner.on('f', (f, { isReceiveReport = true } = {}) => {
        // The footer of a response to a line of the tool-change sequence
        const isToolChangeResponse = this.isToolChangeResponse;
        this.isToolChangeResponse = false;
        const isProbeSequenceResponse = this.isProbeSequenceResponse;
        this.isProbeSequenceResponse = false;

        // A response that the runner emitted as a queue, status or settings report ('qr', 'sr', 'sys')
        // answers a JSON query line, e.g. {"qr":""} after a hold or cycle start, {"sr":null} or a
        // setting written at connect. Such a line is never a program line, so its response is a
        // manual line's reply. Responses emitted as 'r' are counted in the 'r' handler.
        if (!isReceiveReport) {
          this.manualWrites.noteReply();
          this.settleStoppedJob();

          // The response to the queue report at the M6
          this.advanceToolChangeHandoff();
        }

        // https://github.com/synthetos/g2/wiki/Status-Codes
        const statusCode = f[1] || 0;

        if (statusCode !== 0) {
          const code = Number(statusCode);
          const error = _.find(TINYG_STATUS_CODES, { code: code }) || {};

          if (this.workflow.state === WORKFLOW_STATE_RUNNING) {
            const ignoreErrors = config.get('state.controller.exception.ignoreErrors');
            const pauseError = !ignoreErrors;
            const { lines, received } = this.sender.state;
            const line = ensureString(lines[received - 1]).trim();
            const ln = received + 1;

            this.emit('serialport:read', `> ${line} (ln=${ln})`);
            this.emit('serialport:read', `error:${code} (${error.msg})`);

            if (pauseError) {
              this.workflow.pause({
                err: true,
                msg: error.msg,
              });
            }

            return;
          }

          this.emit('serialport:read', `error:${code} (${error.msg})`);

          // A failed start hook line cancels the Start before the Feeder sends the hook's next line
          if (this.cancelJobStart('Cancelled the program start: a line of the start hook failed.')) {
            return;
          }

          // A failed line of a probe sequence: do not set an offset
          if (isProbeSequenceResponse && this.failProbeSequence(`a line failed with error:${code} (${error.msg}).`)) {
            return;
          }

          // A failed line of the tool-change sequence ends it before the Feeder sends its next line
          if (isToolChangeResponse && this.abortToolChangeSequence(`a line failed with error:${code} (${error.msg}).`)) {
            return;
          }
        }

        // A probe sequence goes on only with the responses to its own lines
        if (this.feeder.isSequenceRunning()) {
          if (isProbeSequenceResponse) {
            this.feeder.next();
          }
          return;
        }

        if (this.workflow.state === WORKFLOW_STATE_IDLE) {
          this.feeder.next();

          // The response may have answered the start hook's last line
          this.continueJobStart();
          return;
        }

        // The response to a line of the tool-change sequence succeeded: send its next line
        if (isToolChangeResponse && this.jobStreamReservation.isToolChangeSequenceRunning()) {
          this.feeder.next();
        }
      });

      // Query Timer
      this.timer.query = setInterval(() => {
        if (this.isClose()) {
          // Serial port is closed
          return;
        }

        // TinyG sends no status report while nothing changes
        this.continueProbeStop();
        this.restoreModalAfterProbing();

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

        // TinyG settings
        if (this.settings !== this.runner.settings) {
          this.settings = this.runner.settings;
          this.emit('controller:settings', TINYG, this.settings);
          this.emit('TinyG:settings', this.settings); // Backward compatibility
        }

        // TinyG state
        if (this.state !== this.runner.state) {
          this.state = this.runner.state;
          this.emit('controller:state', TINYG, this.state);
          this.emit('TinyG:state', this.state); // Backward compatibility
        }

        // Check the ready flag
        if (!(this.ready)) {
          return;
        }

        // Check if the machine has stopped movement after completion
        if (this.actionTime.senderFinishTime > 0) {
          const machineIdle = zeroOffset && this.runner.isIdle();
          const now = new Date().getTime();
          const timespan = Math.abs(now - this.actionTime.senderFinishTime);
          const toleranceTime = 500; // in milliseconds

          if (!machineIdle) {
            // Extend the sender finish time if the controller state is not idle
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

    // https://github.com/synthetos/TinyG/wiki/TinyG-Configuration-for-Firmware-Version-0.97
    async initController() {
      const send = (cmd = '') => {
        if (this.isClose()) {
          // Serial port is closed
          return;
        }

        cmd = String(cmd);

        if (cmd.length >= TINYG_SERIAL_BUFFER_LIMIT) {
          log.error(`Exceeded serial buffer limit (${TINYG_SERIAL_BUFFER_LIMIT}): cmd=${cmd}`);
          return;
        }

        log.silly(`init: ${cmd} ${cmd.length}`);
        this.command('gcode', cmd);
      };
      const relaxedJSON = (json) => {
        if (typeof json === 'object') {
          json = JSON.stringify(json);
        }
        return json.replace(/"/g, '').replace(/true/g, 't');
      };

      // Enable JSON mode
      // 0=text mode, 1=JSON mode
      send('{ej:1}');

      // JSON verbosity
      // 0=silent, 1=footer, 2=messages, 3=configs, 4=linenum, 5=verbose
      send('{jv:4}');

      // Queue report verbosity
      // 0=off, 1=filtered, 2=verbose
      send('{qv:1}');

      // Status report verbosity
      // 0=off, 1=filtered, 2=verbose
      send('{sv:1}');

      // Status report interval
      // Set the status interval to 200ms
      send('{si:200}');

      // Check whether the spindle and coolant commands are supported
      await delay(100);
      send('{spe:n}');
      await delay(100);
      send('{spd:n}');
      await delay(100);
      send('{spc:n}');
      await delay(100);
      send('{sps:n}');
      await delay(100);
      send('{com:n}');
      await delay(100);
      send('{cof:n}');

      // Wait for a certain amount of time before setting status report fields
      await delay(200);

      // Settings Status Report Fields
      // https://github.com/synthetos/TinyG/wiki/TinyG-Status-Reports#setting-status-report-fields
      // Note: The JSON string is minified to make sure the length won't exceed the serial buffer limit
      send(relaxedJSON({
        // Returns an object composed of the picked properties
        sr: _.pickBy(this.sr, (value, key) => {
          return !!value;
        })
      }));

      // Request system settings
      send('{sys:n}');

      // Request motor timeout
      send('{mt:n}');

      // Request motor states
      send('{pwr:n}');

      // Request queue report
      send('{qr:n}');

      // Request status report
      send('{sr:n}');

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
          path: modal.path,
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
      this.actionTime.energizeMotors = 0;
      this.actionTime.senderFinishTime = 0;
    }

    destroy() {
      if (this.timer.query) {
        clearInterval(this.timer.query);
        this.timer.query = null;
      }

      if (this.timer.energizeMotors) {
        clearInterval(this.timer.energizeMotors);
        this.timer.energizeMotors = null;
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
          state: this.state,
          footer: this.runner.footer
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
        socket.emit('controller:settings', TINYG, this.settings);
        socket.emit('TinyG:settings', this.settings); // Backward compatibility
      }
      if (!_.isEmpty(this.state)) {
        // controller state
        socket.emit('controller:state', TINYG, this.state);
        socket.emit('TinyG:state', this.state); // Backward compatibility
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

    // https://github.com/synthetos/g2/wiki/Job-Exception-Handling
    // Character    Operation       Description
    // !            Feedhold        Start a feedhold. Ignored if already in a feedhold
    // ~            End Feedhold    Resume from feedhold. Ignored if not in feedhold
    // %            Queue Flush     Flush remaining moves during feedhold. Ignored if not in feedhold
    // ^d           Kill Job        Trigger ALARM to kill current job. Send {clear:n}, M2 or M30 to end ALARM state
    // ^x           Reset Board     Perform hardware reset to restart the board
    /**
     * @brief Moves a stopped job's reservation on from the reports. Hold keeps the job's moves in the
     *   planner until a queue flush or a reset discards them. The job has settled when the machine
     *   state is Ready, Stop or End and the queue report shows an empty planner, with every program
     *   line and manual line (e.g. of a cancelled start hook) answered (after a flush or a reset, the
     *   discarded lines get no response).
     */
    settleStoppedJob() {
      const phase = this.jobStreamReservation.getPhase();

      if ((phase !== JOB_STREAM_SETTLING) && (phase !== JOB_STREAM_AWAITING_DISCARD)) {
        return;
      }

      const machineState = _.get(this.runner.state, 'sr.machineState');
      if ((phase === JOB_STREAM_SETTLING) && (machineState === TINYG_MACHINE_STATE_HOLD)) {
        this.jobStreamReservation.stop({ held: true });
        return;
      }

      const plannerBufferPoolSize = this.runner.plannerBufferPoolSize;
      const isPlannerEmpty = (plannerBufferPoolSize > 0) && (_.get(this.runner.state, 'qr') >= plannerBufferPoolSize);
      if (!isPlannerEmpty || !this.runner.isIdle()) {
        return;
      }

      const isEveryLineAnswered = !this.jobStreamReservation.hasUnansweredProgramLines() &&
        (this.manualWrites.getUnansweredLineCount() === 0);
      if ((phase === JOB_STREAM_SETTLING) && !isEveryLineAnswered) {
        return;
      }

      this.releaseJobStream();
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
     * @param reason - why the stop hook does not run, for the Console (e.g. 'TinyG was reset')
     */
    dropJobStream(reason) {
      const stopHookCommands = this.jobStreamReservation.release();
      if (stopHookCommands.length > 0) {
        this.emit('serialport:read', `Did not run the stop hook: ${reason}.`);
      }
    }

    /**
     * @brief Tells whether TinyG has reached the point where the job paused (M0, M1 or M6): every
     *   program line written is answered, the planner is empty, and the machine is stopped or in Hold.
     * @return true if the machine has stopped at the pause point
     */
    hasReachedPausePoint() {
      // At an M6: the M6 handoff has settled (see advanceToolChangeHandoff())
      if (this.jobStreamReservation.getHandoffPhase() !== null) {
        return this.jobStreamReservation.getHandoffPhase() === M6_HANDOFF_SETTLED;
      }

      const { sent, received } = this.sender.state;
      const plannerBufferPoolSize = this.runner.plannerBufferPoolSize;
      const isPlannerEmpty = (plannerBufferPoolSize > 0) && (_.get(this.runner.state, 'qr') >= plannerBufferPoolSize);
      const isHeld = (_.get(this.runner.state, 'sr.machineState') === TINYG_MACHINE_STATE_HOLD);

      return (received >= sent) && isPlannerEmpty && (this.runner.isIdle() || isHeld);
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
        // The server's own queue report at the M6 is no operator's line
        unansweredManualLines: this.manualWrites.getUnansweredLineCount() - (this.isHandoffQueryUnanswered() ? 1 : 0),
        hasPartialManualLine: this.manualWrites.hasPartialLine(),
        isFeederHeld: this.feeder.state.hold,
        isProbeSequenceRunning: this.probeRunner.isBusy(),
        pauseReason: _.get(this.sender.state, 'holdReason.data') || null,
        hasReachedPausePoint: this.hasReachedPausePoint(),
        isFeedHeldBeforePausePoint: this.isFeedHeldBeforePausePoint(),
        manualIntervention: this.jobStreamReservation.getManualIntervention(),
        isJogging: false, // jog lines queue in TinyG like any other line
        isToolChangeRunning: this.jobStreamReservation.isToolChangeSequenceRunning(),
        toolChangeAbortReason: this.jobStreamReservation.getToolChangeAbortReason(),
        feederPromptId: this.feeder.state.hold ? _.get(this.feeder.state, 'holdReason.promptId', null) : null,
      };
    }

    /**
     * @brief Tells whether the operator held TinyG (feed hold) on its way to the M6 the job paused
     *   at. The tool change waits for the machine to stop, so cycle start must release this hold
     *   without resuming the program.
     * @return true if TinyG is in Hold and the M6 handoff has not settled
     */
    isFeedHeldBeforePausePoint() {
      const phase = this.jobStreamReservation.getHandoffPhase();
      const machineState = _.get(this.runner.state, 'sr.machineState');

      return (phase !== null) && (phase !== M6_HANDOFF_SETTLED) && (machineState === TINYG_MACHINE_STATE_HOLD);
    }

    /**
     * @brief Tells whether the queue report written for the M6 handoff is still unanswered. It is
     *   written after every program line is answered, while client lines are refused, so it is the
     *   newest line in flight: TinyG answers in order, so it is unanswered as long as any line is.
     * @return true if the handoff's queue report waits for its response
     */
    isHandoffQueryUnanswered() {
      if (this.jobStreamReservation.getHandoffPhase() !== M6_HANDOFF_CONFIRMING) {
        return false;
      }

      return this.manualWrites.getUnansweredLineCount() > 0;
    }

    /**
     * @brief Moves the M6 handoff on: once every program line written before the M6 is answered,
     *   asks for a queue report ({"qr":""}); once that is answered too, settles the handoff when the
     *   planner queue is empty and the machine has stopped. TinyG pushes queue and status reports as
     *   its planner drains and its machine state changes, so a report after the queue report's
     *   response describes the machine after the last program line. The built-in tool-change
     *   sequence, if any, starts now.
     * @return true if the handoff moved on: the queue report was written or the handoff settled
     */
    advanceToolChangeHandoff() {
      const phase = this.jobStreamReservation.getHandoffPhase();
      if ((phase === null) || (phase === M6_HANDOFF_SETTLED)) {
        return false;
      }

      const { sent, received } = this.sender.state;
      if (received < sent) {
        return false;
      }

      if (phase === M6_HANDOFF_PENDING) {
        this.jobStreamReservation.confirmHandoff();
        this.writeln('{"qr":""}'); // queue report
        return true;
      }

      // The queue report, or a line written around it, is not answered yet
      if (this.manualWrites.hasOutstandingWrites()) {
        return false;
      }

      const plannerBufferPoolSize = this.runner.plannerBufferPoolSize;
      const isPlannerEmpty = (plannerBufferPoolSize > 0) && (_.get(this.runner.state, 'qr') >= plannerBufferPoolSize);
      if (!isPlannerEmpty || !this.runner.isIdle()) {
        return false;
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

      return true;
    }

    /**
     * @brief Checks whether a client request may go to TinyG now.
     * @param request - { type: 'command', cmd, args } or { type: 'write' | 'writeln', data }
     * @return { allowed: true }, or { allowed: false, reason } with the refusal message for the requester
     */
    checkClientRequest(request) {
      return checkClientRequestDuringJob(request, {
        jobState: this.getJobState(),
        commandsDuringJob: TINYG_COMMANDS_DURING_JOB,
        realtimeCommandsDuringJob: TINYG_SINGLE_CHARACTER_COMMANDS_DURING_JOB,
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
     * @brief Stops the machine and discards its remaining moves, with the commands the firmware knows.
     */
    writeJobKill() {
      const firmwareBuild = ensureNumber(_.get(this.settings, 'fb'));

      if (firmwareBuild >= 101) {
        // https://github.com/synthetos/g2/releases/tag/101.02
        // * Added explicit Job Kill ^d - has the effect of an M30 (program end)
        this.writeln('\x04'); // kill job (^d)
      } else if (firmwareBuild >= 100) {
        this.writeln('\x04'); // kill job (^d)
        this.writeln('M30'); // end of program
      } else {
        // https://github.com/synthetos/g2/wiki/Feedhold,-Resume,-and-Other-Simple-Commands#jogging-using-feedhold-and-queue-flush
        // Send a ! to stop movement immediately.
        // Send a % to flush remaining moves from planner buffer.
        this.writeln('!'); // feedhold
        this.writeln('%'); // queue flush
        this.writeln('M30'); // end of program
      }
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
     * @brief Ends a requested Stop of the probe sequence once TinyG has stopped.
     */
    continueProbeStop() {
      const elapsedTime = Date.now() - this.probeStopTime;
      // An earlier report may still show the machine before the stop
      if (!this.probeRunner.isStopping() || elapsedTime < PROBE_STOP_MIN_TIME) {
        return;
      }

      if (this.runner.isIdle()) {
        this.probeRunner.finishStop('Check the work position before you continue.');
      } else if (elapsedTime >= PROBE_STOP_MAX_TIME) {
        this.probeRunner.finishStop('The machine did not stop in time. Press Reset to end the probe move.');
      }
    }

    /**
     * @brief Collects what a probe sequence depends on.
     * @return { controllerType, modal, isReady, isProbeActive } (see controllers/utils/probe-sequence.js)
     */
    getProbeMachineState() {
      return {
        controllerType: TINYG,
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

          // The stopped job keeps the stream until its unanswered lines are answered, the machine has
          // stopped and the planner is empty. In Hold, TinyG keeps the job's moves until a queue flush
          // or a reset discards them.
          const { sent, received } = this.sender.state;
          const isHeld = (_.get(this.runner.state, 'sr.machineState') === TINYG_MACHINE_STATE_HOLD);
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

          const [options] = args;
          const { force = false } = { ...options };
          if (force) {
            this.writeJobKill();
          }

          this.writeln('{"qr":""}'); // queue report
        },
        'pause': () => {
          log.warn(`Warning: The "${cmd}" command is deprecated and will be removed in a future release.`);
          this.command('gcode:pause');
        },
        'gcode:pause': () => {
          this.event.trigger('gcode:pause');

          this.workflow.pause();
          this.writeln('!'); // feedhold
          this.writeln('{"qr":""}'); // queue report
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

          // A feed hold on the way to the M6: release it, and keep the program paused at the M6
          if (this.isFeedHeldBeforePausePoint()) {
            this.writeCycleStart();
            this.writeln('{"qr":""}'); // queue report
            this.emit('serialport:read', 'Released the feed hold. The program stays paused until the machine has stopped at the tool change (M6).');
            return;
          }

          this.event.trigger('gcode:resume');

          this.writeCycleStart();
          this.workflow.resume();
          this.writeln('{"qr":""}'); // queue report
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
          this.writeCycleStart();
          this.writeln('{"qr":""}'); // queue report
          this.feeder.unhold();
          this.feeder.next();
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

          this.writeln('!'); // feedhold
          this.writeln('{"qr":""}'); // queue report
        },
        'cyclestart': () => {
          // At a paused job, Cycle Start is the job's Resume, with its checks
          if (this.isJobPaused()) {
            this.command('gcode:resume');
            return;
          }

          this.event.trigger('cyclestart');

          this.writeCycleStart();
          this.writeln('{"qr":""}'); // queue report
        },
        'statusreport': () => {
          this.writeln('{"sr":null}');
        },
        'homing': () => {
          this.event.trigger('homing');

          this.writeln('G28.2 X0 Y0 Z0');
        },
        'sleep': () => {
          this.event.trigger('sleep');

          // Not supported
        },
        'unlock': () => {
          this.writeln('{clear:null}'); // alarm clear
        },
        'reset': () => {
          this.cancelJobStart('Cancelled the program start: the controller is being reset.');

          // Taken before workflow.stop() rewinds the Sender: a reply written before the reset takes
          // effect still belongs to the job
          const { sent, received } = this.sender.state;
          this.workflow.stop();

          // The job keeps the stream until TinyG reports an empty planner after the reset
          this.jobStreamReservation.stop({ unansweredProgramLines: sent - received, held: true });

          this.feeder.reset();
          this.write('\x18'); // reset board (^x)

          // The reset discards the lines TinyG has not answered
          this.manualWrites.reset();
        },
        'jogCancel': () => {
          // https://github.com/synthetos/g2/wiki/Feedhold,-Resume,-and-Other-Simple-Commands#jogging-using-feedhold-and-queue-flush
          // Send a ! to stop movement immediately.
          // Send a % to flush remaining moves from planner buffer.
          this.writeln('!'); // feedhold
          this.writeln('%'); // queue flush
        },
        // Feed Overrides
        // @param {number} value A percentage value between 5 and 200. A value of zero will reset to 100%.
        'feedOverride': () => {
          const [value] = args;
          let mfo = this.runner.settings.mfo;

          if (value === 0) {
            mfo = 1;
          } else if ((mfo * 100 + value) > 200) {
            mfo = 2;
          } else if ((mfo * 100 + value) < 5) {
            mfo = 0.05;
          } else {
            mfo = (mfo * 100 + value) / 100;
          }

          this.command('gcode', `{mfo:${mfo}}`);
        },
        // Spindle Speed Overrides
        // @param {number} value A percentage value between 5 and 200. A value of zero will reset to 100%.
        'spindleOverride': () => {
          const [value] = args;
          let sso = this.runner.settings.sso;

          if (value === 0) {
            sso = 1;
          } else if ((sso * 100 + value) > 200) {
            sso = 2;
          } else if ((sso * 100 + value) < 5) {
            sso = 0.05;
          } else {
            sso = (sso * 100 + value) / 100;
          }

          this.command('gcode', `{sso:${sso}}`);
        },
        // Rapid Overrides
        'rapidOverride': () => {
          const [value] = args;

          if (value === 0 || value === 100) {
            this.command('gcode', '{mto:1}');
          } else if (value === 50) {
            this.command('gcode', '{mto:0.5}');
          } else if (value === 25) {
            this.command('gcode', '{mto:0.25}');
          }
        },
        'energizeMotors:on': () => {
          const { mt = 0 } = this.state;

          if (this.timer.energizeMotors || !mt) {
            return;
          }

          this.command('gcode', '{me:0}');
          this.command('gcode', '{pwr:n}');

          // Setup a timer to energize motors up to 30 minutes
          this.timer.energizeMotors = setInterval(() => {
            const now = new Date().getTime();
            if (this.actionTime.energizeMotors <= 0) {
              this.actionTime.energizeMotors = now;
            }

            const timespan = Math.abs(now - this.actionTime.energizeMotors);
            const toleranceTime = 30 * 60 * 1000; // 30 minutes
            if (timespan > toleranceTime) {
              this.command('energizeMotors:off');
              return;
            }

            this.command('gcode', '{me:0}');
            this.command('gcode', '{pwr:n}');
          }, mt * 1000 - 500);
        },
        'energizeMotors:off': () => {
          if (this.timer.energizeMotors) {
            clearInterval(this.timer.energizeMotors);
            this.timer.energizeMotors = null;
          }
          this.actionTime.energizeMotors = 0;

          this.command('gcode', '{md:0}');
          this.command('gcode', '{pwr:n}');
        },
        'lasertest:on': () => {
          const [power = 0, duration = 0, maxS = 1000] = args;
          const commands = [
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
            lines.push('{tofz:[posz - touch_plate_height]}');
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
              this.modalRestoreLines = createModalRestoreLines(machineState.modal, TINYG);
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

          this.probeStopTime = Date.now();
          this.writeJobKill();
          this.writeln('{"qr":""}'); // queue report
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
            gridUnits: this.runner.getModalGroup().units, // the units the probe G-code is emitted in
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

    /**
     * @brief Writes cycle start (~), as writeln('~') did, without taking it for the job's Resume.
     *   TinyG reads the line ending after a single-character command as part of it.
     */
    writeCycleStart() {
      if (this.isClose()) {
        log.error(`Serial port "${this.options.port}" is not accessible`);
        return;
      }

      const data = '~\n';
      this.emit('serialport:write', data, {
        source: WRITE_SOURCE_CLIENT
      });
      this.connection.write(data);
      log.silly(`> ${JSON.stringify(data)}`);
    }

    write(data, context) {
      // Assertion check
      if (this.isClose()) {
        log.error(`Serial port "${this.options.port}" is not accessible`);
        return;
      }

      // Cycle start at a paused job is the job's Resume, with its checks; it resumes the Workflow too
      if (isRealtimeCommand(data, ['~']) && this.isJobPaused()) {
        this.command('gcode:resume');
        return;
      }

      this.emit('serialport:write', data, {
        ...context,
        source: WRITE_SOURCE_CLIENT
      });
      // A single-character command (feedhold, cycle start, queue flush, ...) gets no response
      if (!isRealtimeCommand(data, TINYG_SINGLE_CHARACTER_COMMANDS)) {
        this.manualWrites.noteWrite(data);
      }
      this.connection.write(data);
      log.silly(`> ${data}`);
    }

    writeln(data, context) {
      this.write(data + '\n', context);
    }
}

export default TinyGController;
