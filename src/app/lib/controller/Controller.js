import { ensureArray } from 'ensure-type';
import {
    CONNECTION_STATUS_CONNECTED,
    CONNECTION_STATUS_DISCONNECTED,
    CONNECTION_STATUS_RESTORING,
} from '../../constants';

const noop = () => {};

class Controller {
    io = null;
    socket = null;

    // One startup Open per app session, not per Connection widget mount.
    canAutoOpen = true;

    // Socket attached to the current connection.
    _attachedSocket = null;

    /**
     * Connection to attach after a recoverable transport loss.
     * Created on disconnect and cleared on attach acknowledgement or cancellation.
     * Blocks machine commands and writes while pending.
     * Object identity prevents stale acknowledgements from updating the current state.
     * @type {{port: string}|null}
     */
    _pendingAttachRequest = null;

    /**
     * Close request being tracked for the current connection.
     * Cleared on acknowledgement, a matching close event, or transport teardown.
     * Prevents a replayed Open from restoring the socket's subscription.
     * Object identity prevents stale acknowledgements from updating the current state;
     * the Close callback is still called for a stale acknowledgement.
     * @type {{port: string}|null}
     */
    _pendingCloseRequest = null;

    // Use the initial status as the baseline. Notify listeners only when it changes.
    _lastReportedConnectionStatus = CONNECTION_STATUS_DISCONNECTED;

    localListeners = {
        // Listeners read connectionStatus for the new value.
        'connection:status': [],
    };

    socketListeners = {
        // Socket.IO Events
        // Fired upon a connection including a successful reconnection.
        'connect': [],
        // Fired upon a connection error.
        'connect_error': [],
        // Fired upon a connection timeout.
        'connect_timeout': [],
        // Fired when an error occurs.
        'error': [],
        // Fired upon a disconnection.
        'disconnect': [],
        // Fired upon a successful reconnection.
        'reconnect': [],
        // Fired upon an attempt to reconnect.
        'reconnect_attempt': [],
        // Fired upon an attempt to reconnect.
        'reconnecting': [],
        // Fired upon a reconnection attempt error.
        'reconnect_error': [],
        // Fired when couldn't reconnect within reconnectionAttempts.
        'reconnect_failed': [],

        // System Events
        'startup': [],
        'config:change': [],
        'task:start': [],
        'task:finish': [],
        'task:error': [],
        'serialport:list': [],
        'serialport:change': [],
        'serialport:open': [],
        'serialport:close': [],
        'serialport:error': [],
        'serialport:read': [],
        'serialport:write': [],
        'gcode:load': [],
        'gcode:unload': [],
        'feeder:status': [],
        'sender:status': [],
        'workflow:state': [],
        'controller:settings': [],
        'controller:state': [],
        'message': [],
        'watchdir:change': [],

        /**
         * [Autolevel] Fired when the auto-leveling process starts.
         * @event autolevel:update
         * @param {number} index - The 0-based index of the current probe point
         * @param {number} total - The total number of probe points
         * @param {Array<{x: number, y: number, z: number}>} probedPositions - Probe results collected so far
         */
        'autolevel:update': [],

        /**
         * [Autolevel] Fired when the auto-leveling process is complete.
         * @event autolevel:complete
         * @param {Array<{x: number, y: number, z: number}>} probedPositions - The full array of probe results
         */
        'autolevel:complete': [],

        /**
         * [Probe] Fired when a probe sequence starts, makes progress or ends.
         * @event probe:state
         * @param {object} state - The state of the run (see getState() in the server's probe-sequence.js)
         */
        'probe:state': []
    };

    context = {
        xmin: 0,
        xmax: 0,
        ymin: 0,
        ymax: 0,
        zmin: 0,
        zmax: 0
    };

    // User-defined baud rates and ports
    baudrates = [];
    ports = [];

    loadedControllers = [];
    port = '';
    type = '';
    settings = {};
    state = {};
    workflow = {
        state: 'idle' // running|paused|idle
    };

    // @param {object} io The socket.io-client module.
    constructor(io) {
        if (!io) {
            throw new Error(`Expected the socket.io-client module, but got: ${io}`);
        }

        this.io = io;
    }
    // Whether or not the client is connected.
    // @return {boolean} Returns true if the client is connected, false otherwise.
    get connected() {
        return !!(this.socket && this.socket.connected);
    }

    // Machine connection status for this client.
    get connectionStatus() {
        if (this._pendingAttachRequest) {
            return CONNECTION_STATUS_RESTORING;
        }
        const confirmed = this.connected && this._attachedSocket === this.socket;
        return confirmed ? CONNECTION_STATUS_CONNECTED : CONNECTION_STATUS_DISCONNECTED;
    }
    _clearMachineState() {
        this.port = '';
        this.type = '';
        this.state = {};
        this.settings = {};
        this.workflow.state = 'idle';
    }
    _getEventListeners(eventName) {
        return this.localListeners[eventName] ?? this.socketListeners[eventName];
    }
    _callEventListeners(eventName, ...args) {
        const listeners = ensureArray(this._getEventListeners(eventName));
        listeners.forEach(listener => {
            listener(...args);
        });
    }
    _reportConnectionStatus() {
        if (this._lastReportedConnectionStatus === this.connectionStatus) {
            return;
        }
        this._lastReportedConnectionStatus = this.connectionStatus;
        this._callEventListeners('connection:status');
    }
    // Establish a connection to the server.
    // @param {string} host
    // @param {object} options
    // @param {function} next
    connect(host = '', options = {}, next = noop) {
        if (typeof next !== 'function') {
            next = noop;
        }

        const previousSocket = this.socket;
        this.socket = null;
        this._attachedSocket = null;
        this._pendingAttachRequest = null;
        this._pendingCloseRequest = null;
        previousSocket && previousSocket.destroy();

        const socket = this.io.connect(host, options);
        this.socket = socket;
        this._reportConnectionStatus();

        Object.keys(this.socketListeners).forEach((eventName) => {
            socket.on(eventName, (...args) => {
                if (this.socket !== socket) {
                    return;
                }
                if (eventName === 'disconnect') {
                    this.canAutoOpen = false;
                    const port = this._attachedSocket === socket ? this.port : this._pendingAttachRequest?.port;
                    // Explicit client or server disconnects do not automatically reconnect.
                    // Only restore the attachment after a recoverable transport loss.
                    // Each request needs its own identity to reject stale acknowledgements.
                    const attachRequest = port && !['io client disconnect', 'io server disconnect'].includes(args[0])
                        ? { port } : null;
                    this._pendingAttachRequest = attachRequest;
                    this._attachedSocket = null;
                    this._pendingCloseRequest = null;
                    // Clear the cached machine only when there is no subscription to restore.
                    const shouldNotifyClose = this.port && !this._pendingAttachRequest;
                    if (shouldNotifyClose) {
                        const { port } = this;
                        this._clearMachineState();
                        this._callEventListeners('serialport:close', { port });
                    }
                    this._reportConnectionStatus();
                }
                // Reattach only after Socket.IO reconnects and a port is waiting to be restored.
                const shouldReattach = eventName === 'connect' && this._pendingAttachRequest;
                if (shouldReattach) {
                    const attachRequest = this._pendingAttachRequest;
                    socket.emit('attach', attachRequest.port, err => {
                        if (this._pendingAttachRequest !== attachRequest) {
                            return;
                        }
                        this._pendingAttachRequest = null;
                        if (err) {
                            this._attachedSocket = null;
                            this._clearMachineState();
                            this._callEventListeners('serialport:close', { port: attachRequest.port });
                        }
                        this._reportConnectionStatus();
                    });
                }
                if (eventName === 'serialport:open') {
                    const { controllerType, port } = { ...args[0] };
                    if (this._pendingCloseRequest?.port !== port) {
                        this._attachedSocket = socket;
                    }
                    this.port = port;
                    this.type = controllerType;
                    this._reportConnectionStatus();
                }
                if (eventName === 'serialport:close') {
                    this._pendingAttachRequest = null;
                    // A close event completes the pending Close only when it names the same port.
                    const matchesCloseRequest = this._pendingCloseRequest && this._pendingCloseRequest.port === args[0]?.port;
                    if (matchesCloseRequest) {
                        this._pendingCloseRequest = null;
                    }
                    this._attachedSocket = null;
                    this._clearMachineState();
                    this._reportConnectionStatus();
                }
                if (eventName === 'workflow:state') {
                    this.workflow.state = args[0];
                }
                if (eventName === 'controller:settings') {
                    this.type = args[0];
                    this.settings = { ...args[1] };
                }
                if (eventName === 'controller:state') {
                    this.type = args[0];
                    this.state = { ...args[1] };
                }

                this._callEventListeners(eventName, ...args);
            });
        });

        socket.on('startup', (data) => {
            if (this.socket !== socket) {
                return;
            }
            const { loadedControllers, baudrates, ports } = { ...data };

            this.loadedControllers = ensureArray(loadedControllers);

            // User-defined baud rates and ports
            this.baudrates = ensureArray(baudrates);
            this.ports = ensureArray(ports);

            if (next) {
                next(null);

                // The callback can only be called once
                next = null;
            }
        });
    }
    // Disconnect from the server.
    disconnect() {
        const { socket } = this;
        this.socket = null;
        this._attachedSocket = null;
        this._pendingAttachRequest = null;
        this._pendingCloseRequest = null;
        this._clearMachineState();
        socket && socket.destroy();
        this._reportConnectionStatus();
    }
    // Adds the `listener` function to the end of the listeners array for the event named `eventName`.
    // @param {string} eventName The name of the event.
    // @param {function} listener The listener function.
    addListener(eventName, listener) {
        const listeners = this._getEventListeners(eventName);
        if (!listeners || typeof listener !== 'function') {
            return false;
        }
        listeners.push(listener);
        return true;
    }
    // Removes the specified `listener` from the listener array for the event named `eventName`.
    // @param {string} eventName The name of the event.
    // @param {function} listener The listener function.
    removeListener(eventName, listener) {
        const listeners = this._getEventListeners(eventName);
        if (!listeners || typeof listener !== 'function') {
            return false;
        }
        listeners.splice(listeners.indexOf(listener), 1);
        return true;
    }
    // Opens a connection to the given serial port.
    // @param {string} port The path of the serial port you want to open. For example, `dev/tty.XXX` on Mac and Linux, or `COM1` on Windows.
    // @param {object} [options] The options object.
    // @param {string} [options.controllerType] One of: 'Grbl', 'Smoothe', 'TinyG'. Defaults to 'Grbl'.
    // @param {number} [options.baudrate] Defaults to 115200.
    // @param {function} [callback] Called after a connection is opened.
    openPort(port, options, callback) {
        if (typeof options !== 'object') {
            if (typeof options === 'function') {
                callback = options;
            }
            options = {};
        }
        if (typeof callback !== 'function') {
            callback = noop;
        }
        if (!this.connected) {
            callback(new Error('Server connection is unavailable'));
            return;
        }
        if (this._pendingAttachRequest) {
            callback(new Error('Connection reattach is in progress'));
            return;
        }
        this.socket.emit('open', port, options, callback);
    }
    // Closes an open connection.
    // @param {string} port The path of the serial port you want to close. For example, `dev/tty.XXX` on Mac and Linux, or `COM1` on Windows.
    // @param {function} [callback] Called once a connection is closed.
    closePort(port, callback) {
        if (typeof callback !== 'function') {
            callback = noop;
        }
        const restoring = port && port === this._pendingAttachRequest?.port;
        const currentPort = port && port === this.port;
        if (currentPort) {
            this._pendingAttachRequest = null;
            this._attachedSocket = null;
        }
        if (!this.connected) {
            if (currentPort) {
                this._clearMachineState();
                this._callEventListeners('serialport:close', { port });
                this._reportConnectionStatus();
            }
            callback(new Error('Server connection is unavailable'));
            return;
        }
        if (currentPort) {
            // Each request needs its own identity to reject stale acknowledgements.
            const closeRequest = { port };
            this._pendingCloseRequest = closeRequest;
            this._reportConnectionStatus();
            this.socket.emit('close', port, (...args) => {
                if (this._pendingCloseRequest === closeRequest) {
                    this._pendingCloseRequest = null;
                    // If Close failed during reattach, clear the still-cached port locally.
                    const shouldNotifyClose = restoring && args[0] && this.port === port;
                    if (shouldNotifyClose) {
                        this._clearMachineState();
                        this._callEventListeners('serialport:close', { port });
                    }
                }
                callback(...args);
            });
            return;
        }
        this.socket.emit('close', port, callback);
    }
    // Retrieves a list of available serial ports with metadata.
    // @param {function} [callback] Called once completed.
    listPorts(callback) {
        this.socket && this.socket.emit('list', callback);
    }
    // Executes a command on the server.
    // @param {string} cmd The command string
    // @example Example Usage
    // - Load G-code
    //   controller.command('gcode:load', name, gcode, context /* optional */, callback)
    // - Unload G-code
    //   controller.command('gcode:unload')
    // - Start sending G-code
    //   controller.command('gcode:start')
    // - Stop sending G-code
    //   controller.command('gcode:stop', { force: true })
    // - Pause
    //   controller.command('gcode:pause')
    // - Resume
    //   controller.command('gcode:resume')
    // - Feeder
    //   controller.command('feeder:feed')
    //   controller.command('feeder:start', { promptId /* optional */ })
    //   controller.command('feeder:stop', { promptId /* optional */ })
    //   controller.command('feeder:clear')
    // - Feed Hold
    //   controller.command('feedhold')
    // - Cycle Start
    //   controller.command('cyclestart')
    // - Status Report
    //   controller.command('statusreport')
    // - Homing
    //   controller.command('homing')
    // - Sleep
    //   controller.command('sleep')
    // - Unlock
    //   controller.command('unlock')
    // - Reset
    //   controller.command('reset')
    // - Feed Override
    //   controller.command('feedOverride')
    // - Spindle Override
    //   controller.command('spindleOverride')
    // - Rapid Override
    //   controller.command('rapidOverride')
    // - Energize Motors
    //   controller.command('energizeMotors:on')
    //   controller.command('energizeMotors:off')
    // - G-code
    //   controller.command('gcode', 'G0X0Y0', context /* optional */)
    // - Load a macro
    //   controller.command('macro:load', '<macro-id>', context /* optional */, callback)
    // - Run a macro
    //   controller.command('macro:run', '<macro-id>', context /* optional */, callback)
    // - Load file from a watch directory
    //   controller.command('watchdir:load', '/path/to/file', callback)
    // - Autolevel
    //   controller.command('autolevel:start', { mode: 'full', startX, endX, stepX, startY, endY, stepY, clearanceZ, startZ, endZ, feedrate })
    //   controller.command('autolevel:start', { mode: 'test', clearanceZ, startZ, endZ, feedrate })
    //   controller.command('autolevel:stop')
    //   controller.command('autolevel:getProbeState', null, callback)
    //   controller.command('autolevel:applyProbeCompensation', { gcode, probeData }, callback)
    //   controller.command('autolevel:loadFromFile', filepath, callback)
    //   controller.command('autolevel:saveToFile', filepath, callback)
    command(cmd, ...args) {
        const { port } = this;
        // Condition                       | Why the command is unavailable
        // ------------------------------- | ---------------------------------------------
        // !this.connected                 | Socket.IO is disconnected.
        // this._pendingAttachRequest      | Reconnect or attach acknowledgement is pending.
        // port && socket mismatch         | The current socket has not attached to this port.
        // An online client without a port remains a no-op rather than reporting an error.
        const unavailable = !this.connected || this._pendingAttachRequest || (port && this._attachedSocket !== this.socket);
        if (unavailable) {
            const callback = args[args.length - 1];
            if (typeof callback === 'function') {
                callback(new Error('Server connection is unavailable'));
            }
            return;
        }
        if (!port) {
            return;
        }
        this.socket && this.socket.emit.apply(this.socket, ['command', port, cmd].concat(args));
    }
    _canEmitWriteEvent() {
        const { port } = this;
        if (!port) {
            // There is no port to write to.
            return false;
        }

        if (!this.connected) {
            // Do not buffer writes while Socket.IO is disconnected.
            return false;
        }
        if (this._pendingAttachRequest) {
            // Do not send writes while reattach is pending.
            return false;
        }
        if (this._attachedSocket !== this.socket) {
            // The current socket has not attached to this port.
            return false;
        }
        return true;
    }
    // Writes data.
    // @param {string} data The data to write.
    // @param {object} [context] The associated context information.
    write(data, context) {
        if (!this._canEmitWriteEvent()) {
            return;
        }
        this.socket.emit('write', this.port, data, context);
    }
    // Writes data followed by a newline.
    // @param {string} data The data to write.
    // @param {object} [context] The associated context information.
    writeln(data, context) {
        if (!this._canEmitWriteEvent()) {
            return;
        }
        this.socket.emit('writeln', this.port, data, context);
    }
}

export default Controller;
