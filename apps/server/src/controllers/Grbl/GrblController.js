import _ from 'lodash';
import EventTrigger from '../../lib/EventTrigger';
import MessageSlot from '../../lib/MessageSlot';
import delay from '../../lib/delay';
import logger from '../../lib/logger';
import taskRunner from '../../services/taskrunner';
import { WORKFLOW_STATE_IDLE } from '../../lib/Workflow';
import { WRITE_SOURCE_CLIENT } from '../constants';
import ClientHub from './ClientHub';
import GrblConnection from './GrblConnection';
import GrblResponseRouter from './GrblResponseRouter';
import GrblRunner from './GrblRunner';
import GrblStatusPoller from './GrblStatusPoller';
import GrblStreaming from './GrblStreaming';
import GrblWatchdog from './GrblWatchdog';
import JogSession from './JogSession';
import MachineSession from './MachineSession';
import ProbeSession from './ProbeSession';
import commandRegistry from './commands';
import { feedGcode, rejectWhileRunning } from './commands/program';
import { GRBL } from './constants';
import buildContext from './helpers/buildContext';
import { isRealtimeCommand } from './helpers/realtime';
import replayStateToSocket from './helpers/replayState';
import buildWriteEventContext from './helpers/writeContext';

const log = logger('controller:Grbl');
const noop = _.noop;

// Facade of the Grbl controller: owns the shared state (`state`, `settings`, `ready`,
// `initialized`, `runner`, `event`, `messageSlot`) and wires the collaborators that hold
// the behaviour: GrblConnection (transport), ClientHub (fan-out), GrblStatusPoller (tick),
// GrblStreaming (feeder/sender/workflow), GrblResponseRouter, ProbeSession, commands/.
// The public surface (CNCEngine, controllers/index.js, tests) is unchanged.
class GrblController {
    type = GRBL;

    engine = null; // CNCEngine

    controller = null;

    ready = false;

    initialized = false;

    // Set by destroy(); a destroyed controller is inert (no timers, no clients, no transport)
    destroyed = false;

    state = {};

    settings = {};

    messageSlot = null;

    event = null; // EventTrigger

    sharedContext = {};

    /**
     * @param {object} engine The CNCEngine (only `engine.io` is used).
     * @param {object} options `port`, `baudrate`, `rtscts`, `pin`.
     * @param {object} [deps]
     * @param {function} [deps.createConnection] `(options) => connection`, the serial transport factory (a seam for tests).
     */
    constructor(engine, options, deps = {}) {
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

      // Client fan-out
      this.hub = new ClientHub();

      // Server-side normalization: `machine:state` (PLAN 2.4)
      this.machine = new MachineSession(this.hub);

      // Connection
      this.link = new GrblConnection(this, { createConnection: deps.createConnection });

      // Message Slot
      this.messageSlot = new MessageSlot();

      // Event Trigger
      this.event = new EventTrigger((event, trigger, commands) => {
        log.debug(`EventTrigger: event="${event}", trigger="${trigger}", commands="${commands}"`);
        if (trigger === 'system') {
          taskRunner.run(commands);
        } else {
          // Internal: user-defined events (e.g. on pause/stop) must also fire while a program runs
          feedGcode(this, commands);
        }
      });

      // Feeder, Sender and Workflow
      this.streaming = new GrblStreaming(this);

      // Grbl
      this.runner = new GrblRunner();

      // Dead-man switch of continuous jogging
      this.jog = new JogSession(this);

      // Controller health: no status report / a stalled serial write -> `controller:health`
      this.watchdog = new GrblWatchdog(this);

      // Auto Level - Probe state tracking
      this.probe = new ProbeSession(this);

      this.router = new GrblResponseRouter(this, {
        streaming: this.streaming,
        probe: this.probe,
      });

      this.poller = new GrblStatusPoller(this);
      this.poller.start();
    }

    get connection() {
      return this.link.connection;
    }

    set connection(connection) {
      this.link.connection = connection;
    }

    get feeder() {
      return this.streaming.feeder;
    }

    get sender() {
      return this.streaming.sender;
    }

    get workflow() {
      return this.streaming.workflow;
    }

    get sockets() {
      return this.hub.sockets;
    }

    set sockets(sockets) {
      this.hub.sockets = sockets;
    }

    get probeState() {
      return this.probe.state;
    }

    set probeState(state) {
      this.probe.state = state;
    }

    get actionMask() {
      return this.poller.actionMask;
    }

    get actionTime() {
      return this.poller.actionTime;
    }

    get queryTimer() {
      return this.poller.timer;
    }

    async initController() {
      // https://github.com/cncjs/cncjs/issues/206
      // $13=0 (report in mm)
      // $13=1 (report in inches)
      this.writeln('$$');

      await delay(50);
      this.event.trigger('controller:ready');
    }

    // Reads the settings again after Grbl restarted or the connection recovered. Not while a
    // program runs: the `ok` of `$$` would be taken for a program line.
    reinitController() {
      if (this.workflow.state !== WORKFLOW_STATE_IDLE) {
        return;
      }
      this.writeln('$$');
    }

    populateContext(context) {
      return buildContext(this.runner, this.sharedContext, context);
    }

    clearActionValues() {
      this.poller.clearActionValues();
    }

    destroy() {
      if (this.destroyed) {
        return;
      }
      this.destroyed = true;

      this.poller.stop();
      this.watchdog.stop();
      this.jog.destroy();

      if (this.runner) {
        this.runner.removeAllListeners();
        this.runner = null;
      }

      this.machine.destroy();

      this.hub.clear();

      this.link.destroy();

      if (this.messageSlot) {
        this.messageSlot = null;
      }

      if (this.event) {
        this.event = null;
      }

      this.streaming.destroy();
    }

    get status() {
      return {
        port: this.options.port,
        baudrate: this.options.baudrate,
        rtscts: this.options.rtscts,
        sockets: this.hub.ids(),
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
      this.link.open(callback);
    }

    // Closes and reopens the port (Grbl resets on DTR). The clients stay attached.
    reconnect(callback = noop) {
      this.link.reconnect(callback);
    }

    close(callback, options) {
      this.link.close(callback, options);
    }

    isOpen() {
      return this.link.isOpen();
    }

    isClose() {
      return !(this.isOpen());
    }

    addConnection(socket) {
      if (!socket) {
        log.error('The socket parameter is not specified');
        return;
      }

      this.hub.add(socket);

      replayStateToSocket(this, socket);
    }

    removeConnection(socket) {
      if (!socket) {
        log.error('The socket parameter is not specified');
        return;
      }

      this.hub.remove(socket);

      // Dead-man: a jog must not outlive the client that started it
      this.jog.onDisconnect(socket.id);
    }

    // Every controller-scoped event passes through here (-> ClientHub#broadcast).
    // `MachineSession` observes that choke point (`hub.onEmit()`) and publishes `machine:state`.
    emit(eventName, ...args) {
      this.hub.broadcast(eventName, ...args);
    }

    command(cmd, ...args) {
      this.dispatch(cmd, args);
    }

    // A command sent by a client socket: handlers that care who asked (jog sessions) get it as `origin`.
    clientCommand(socket, cmd, ...args) {
      this.dispatch(cmd, args, { socket });
    }

    dispatch(cmd, args, origin) {
      const handler = commandRegistry.get(cmd);

      if (!handler) {
        log.error(`Unknown command: ${cmd}`);
        return;
      }

      handler(this, args, cmd, origin);
    }

    write(data, context) {
      // Assertion check
      if (this.isClose()) {
        if (!this.destroyed) {
          log.error(`Serial port "${this.options.port}" is not accessible`);
        }
        return;
      }

      const isJogCancel = data === '\x85';
      if (isJogCancel) {
        this.jog.noteCancel(); // any jog cancel ends the dead-man session
      }

      const cmd = data.trim();
      if (/^\$H[XYZABC]*$/i.test(cmd)) {
        this.watchdog?.noteHoming(); // Grbl sends no status report while it homes
      }
      this.actionMask.replyStatusReport = (cmd === '?') || this.actionMask.replyStatusReport;
      this.actionMask.replyParserState = (cmd === '$G') || this.actionMask.replyParserState;

      this.emit('serialport:write', data, buildWriteEventContext(context, WRITE_SOURCE_CLIENT));
      this.link.write(data);
      log.silly(`> ${data}`);

      if (isJogCancel) {
        this.jog.cancelSent(); // `G4P0` right behind it: no new jog before its ok
      }
    }

    writeln(data, context) {
      if (isRealtimeCommand(data)) {
        this.write(data, context);
      } else {
        this.write(data + '\n', context);
      }
    }

    // Raw writes from a client (Console input, `$$`/`$#` buttons). Like MDI (B9), a line is
    // rejected while a program is streaming; realtime commands (? ! ~ ^X, overrides) still pass.
    clientWrite(data, context) {
      if (!isRealtimeCommand(data) && rejectWhileRunning(this, 'console command')) {
        return;
      }
      this.write(data, context);
    }

    clientWriteln(data, context) {
      if (!isRealtimeCommand(data) && rejectWhileRunning(this, 'console command')) {
        return;
      }
      this.writeln(data, context);
    }
}

export default GrblController;
