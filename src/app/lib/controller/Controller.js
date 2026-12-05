import { ensureArray } from 'ensure-type';

const noop = () => {};

class Controller {
    io = null;
    socket = null;

    // One startup Open per app session, not per Connection widget mount.
    startupAutoConnectEligible = true;

    // Socket that established the cached serial connection.
    _serialSocket = null;
    // Subscription to restore after transport loss; never used to open a port.
    _subscriptionToRestore = null;
    // Current port's Close until acknowledgement, matching close event, or transport teardown.
    _pendingClose = null;

    listeners = {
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
        'autolevel:complete': []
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
    get serialConnected() {
        return this.connected && this._serialSocket === this.socket;
    }
    clearMachineState() {
        this.port = '';
        this.type = '';
        this.state = {};
        this.settings = {};
        this.workflow.state = 'idle';
    }
    _notifySerialPortClose(options) {
        this.clearMachineState();
        const listeners = ensureArray(this.listeners['serialport:close']);
        listeners.forEach(listener => {
            listener(options);
        });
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
        this._serialSocket = null;
        this._subscriptionToRestore = null;
        this._pendingClose = null;
        previousSocket && previousSocket.destroy();

        const socket = this.io.connect(host, options);
        this.socket = socket;

        Object.keys(this.listeners).forEach((eventName) => {
            socket.on(eventName, (...args) => {
                if (this.socket !== socket) {
                    return;
                }
                if (eventName === 'disconnect') {
                    this.startupAutoConnectEligible = false;
                    const port = this._serialSocket === socket ? this.port : this._subscriptionToRestore?.port;
                    this._subscriptionToRestore = port && !['io client disconnect', 'io server disconnect'].includes(args[0])
                        ? { port } : null;
                    this._serialSocket = null;
                    this._pendingClose = null;
                    if (this.port && !this._subscriptionToRestore) {
                        this._notifySerialPortClose({ port: this.port });
                    }
                }
                if (eventName === 'connect' && this._subscriptionToRestore) {
                    const request = this._subscriptionToRestore;
                    socket.emit('attach', request.port, err => {
                        if (this._subscriptionToRestore === request) {
                            this._subscriptionToRestore = null;
                            if (err) {
                                this._serialSocket = null;
                                this._notifySerialPortClose({ port: request.port });
                            }
                        }
                    });
                }
                if (eventName === 'serialport:open') {
                    const { controllerType, port } = { ...args[0] };
                    if (this._pendingClose?.port !== port) {
                        this._serialSocket = socket;
                    }
                    this.port = port;
                    this.type = controllerType;
                }
                if (eventName === 'serialport:close') {
                    this._subscriptionToRestore = null;
                    if (this._pendingClose && this._pendingClose.port === args[0]?.port) {
                        this._pendingClose = null;
                    }
                    this._serialSocket = null;
                    this.clearMachineState();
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

                const listeners = ensureArray(this.listeners[eventName]);
                listeners.forEach(listener => {
                    listener(...args);
                });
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
        this._serialSocket = null;
        this._subscriptionToRestore = null;
        this._pendingClose = null;
        this.clearMachineState();
        socket && socket.destroy();
    }
    // Adds the `listener` function to the end of the listeners array for the event named `eventName`.
    // @param {string} eventName The name of the event.
    // @param {function} listener The listener function.
    addListener(eventName, listener) {
        const listeners = this.listeners[eventName];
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
        const listeners = this.listeners[eventName];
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
        if (this._subscriptionToRestore) {
            callback(new Error('Serial port subscription is being restored'));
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
        const restoring = port && port === this._subscriptionToRestore?.port;
        const currentPort = port && port === this.port;
        if (currentPort) {
            this._subscriptionToRestore = null;
            this._serialSocket = null;
        }
        if (!this.connected) {
            if (port && port === this.port) {
                this._notifySerialPortClose({ port });
            }
            callback(new Error('Server connection is unavailable'));
            return;
        }
        if (currentPort) {
            const request = { port };
            this._pendingClose = request;
            this.socket.emit('close', port, (...args) => {
                if (this._pendingClose === request) {
                    this._pendingClose = null;
                    if (restoring && args[0] && this.port === port) {
                        this._notifySerialPortClose({ port });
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
    //   controller.command('feeder:start')
    //   controller.command('feeder:stop')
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
        if (!this.connected || this._subscriptionToRestore || (port && this._serialSocket !== this.socket)) {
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
    // Writes data to the serial port.
    // @param {string} data The data to write.
    // @param {object} [context] The associated context information.
    write(data, context) {
        const { port } = this;
        if (!port || !this.connected || this._subscriptionToRestore || this._serialSocket !== this.socket) {
            return;
        }
        this.socket && this.socket.emit('write', port, data, context);
    }
    // Writes data and a newline character to the serial port.
    // @param {string} data The data to write.
    // @param {object} [context] The associated context information.
    writeln(data, context) {
        const { port } = this;
        if (!port || !this.connected || this._subscriptionToRestore || this._serialSocket !== this.socket) {
            return;
        }
        this.socket && this.socket.emit('writeln', port, data, context);
    }
}

export default Controller;
