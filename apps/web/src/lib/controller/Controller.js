import { ensureArray } from 'ensure-type';

const noop = () => {};

class Controller {
    io = null;
    socket = null;
    // Manager events registered by connect(), removed again by disconnect().
    managerListeners = [];

    listeners = {
        // Socket.IO Events
        // Fired upon a connection including a successful reconnection.
        'connect': [],
        // Fired upon a connection error.
        'connect_error': [],
        // Socket.IO 4 reports timeouts as `connect_error`; kept so existing listeners stay valid.
        'connect_timeout': [],
        // Fired when an error occurs.
        'error': [],
        // Fired upon a disconnection.
        'disconnect': [],
        // Reconnection events live on the Socket.IO 4 Manager and are forwarded from there.
        // Fired upon a successful reconnection.
        'reconnect': [],
        // Fired upon an attempt to reconnect.
        'reconnect_attempt': [],
        // Fired upon an attempt to reconnect (alias of `reconnect_attempt`).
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
        // Server-normalized machine state `{ seq, state }` (capability `machine:state`)
        'machine:state': [],
        'message': [],
        'watchdir:change': [],
        // A command, write or writeln that could not be served and carried no acknowledgement (`{ code, message }`)
        'protocol:error': [],
        // State of the wireless keypad service (`KeypadStatus`), sent on connect and on every change
        'keypad:status': [],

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
    // Server-wide extensions announced by `startup` (e.g. 'session:resume'); [] for older servers
    serverCapabilities = [];
    // `startup` arrives on every (re)connection: after the first one the server has forgotten this client
    startups = 0;
    port = '';
    type = '';
    // Capabilities the server announced on `serialport:open` ([] = legacy events only)
    capabilities = [];
    // Last `machine:state` payload received for the open port
    machineSnapshot = null;
    settings = {};
    state = {};
    workflow = {
        state: 'idle' // running|paused|idle
    };

    // @param {function} io The `io` factory exported by socket.io-client.
    constructor(io) {
        if (typeof io !== 'function') {
            throw new Error(`Expected the socket.io-client \`io\` function, but got: ${io}`);
        }

        this.io = io;
    }
    // Whether or not the client is connected.
    // @return {boolean} Returns true if the client is connected, false otherwise.
    get connected() {
        return !!(this.socket && this.socket.connected);
    }
    // Establish a connection to the server.
    // @param {string} host
    // @param {object} options Socket.IO client options, e.g. `{ auth: { token } }`.
    // @param {function} next
    connect(host = '', options = {}, next = noop) {
        if (typeof next !== 'function') {
            next = noop;
        }

        this.teardownSocket();
        // `forceNew`: never share a cached Manager with the previous (possibly other-token) socket.
        this.socket = this.io(host, { forceNew: true, ...options });

        // Reconnection events moved from the socket to its Manager in Socket.IO 3+.
        const forward = (managerEvent, eventName) => {
            const handler = (...args) => {
                ensureArray(this.listeners[eventName]).forEach(listener => listener(...args));
            };
            this.socket.io.on(managerEvent, handler);
            this.managerListeners.push([managerEvent, handler]);
        };
        forward('reconnect', 'reconnect');
        forward('reconnect_attempt', 'reconnect_attempt');
        forward('reconnect_attempt', 'reconnecting');
        forward('reconnect_error', 'reconnect_error');
        forward('reconnect_failed', 'reconnect_failed');
        forward('error', 'error');

        const managerEvents = ['reconnect', 'reconnect_attempt', 'reconnecting', 'reconnect_error', 'reconnect_failed', 'error', 'connect_timeout'];
        Object.keys(this.listeners).filter(eventName => !managerEvents.includes(eventName)).forEach((eventName) => {
            if (!this.socket) {
                return;
            }

            this.socket.on(eventName, (...args) => this.handleEvent(eventName, args));
        });

        this.startups = 0;
        this.socket.on('startup', (data) => {
            const { loadedControllers, baudrates, ports, capabilities } = { ...data };

            this.loadedControllers = ensureArray(loadedControllers);
            this.serverCapabilities = ensureArray(capabilities);

            // User-defined baud rates and ports
            this.baudrates = ensureArray(baudrates);
            this.ports = ensureArray(ports);

            if (next) {
                next(null);

                // The callback can only be called once
                next = null;
            }

            // A later `startup` means the connection was re-established: the server knows this client as a
            // new socket that is attached to no port, so ask to be attached again (F8).
            this.startups += 1;
            if (this.startups > 1) {
                this.resumeSession();
            }
        });
    }
    // Applies a server event to the cached connection state, then calls the listeners.
    handleEvent(eventName, args) {
        if (eventName === 'serialport:open') {
            const { controllerType, port, capabilities } = { ...args[0] };
            this.port = port;
            this.type = controllerType;
            this.capabilities = ensureArray(capabilities);
            this.machineSnapshot = null;
        }
        if (eventName === 'serialport:close') {
            this.port = '';
            this.type = '';
            this.capabilities = [];
            this.machineSnapshot = null;
            this.state = {};
            this.settings = {};
            this.workflow.state = 'idle';
        }
        if (eventName === 'machine:state') {
            this.machineSnapshot = args[0];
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
    }
    // After a reconnect, asks the server to attach this (new) socket to the port that was open. The server
    // answers by replaying the controller state, so the UI is live again without a page reload. When the
    // port is gone (server restart, closed by someone else) the listeners get a `serialport:close`.
    resumeSession() {
        const { port, socket } = this;
        if (!port || !socket || !this.serverCapabilities.includes('session:resume')) {
            return;
        }
        socket.emit('session:resume', { port }, (err, result) => {
            if (this.socket !== socket || this.port !== port) {
                return; // superseded meanwhile
            }
            const attached = ensureArray(result && result.attached);
            if (err || !attached.includes(port)) {
                this.handleEvent('serialport:close', [{ port, inuse: false }]);
            }
        });
    }
    // Removes all handlers and closes the current socket (Socket.IO 4 has no `socket.destroy()`).
    teardownSocket() {
        const socket = this.socket;
        this.socket = null;
        if (!socket) {
            return;
        }
        this.managerListeners.forEach(([managerEvent, handler]) => {
            socket.io.off(managerEvent, handler);
        });
        this.managerListeners = [];
        socket.removeAllListeners();
        socket.disconnect();
    }
    // Disconnect from the server.
    disconnect() {
        this.teardownSocket();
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
            options = {};
            callback = options;
        }
        if (typeof callback !== 'function') {
            callback = noop;
        }
        this.socket && this.socket.emit('open', port, options, callback);
    }
    // Closes an open connection.
    // @param {string} port The path of the serial port you want to close. For example, `dev/tty.XXX` on Mac and Linux, or `COM1` on Windows.
    // @param {function} [callback] Called once a connection is closed.
    closePort(port, callback) {
        if (typeof callback !== 'function') {
            callback = noop;
        }
        this.socket && this.socket.emit('close', port, callback);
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
    //   controller.command('autolevel:loadFromFile', filepath, callback)   // filepath: relative to the watch directory
    //   controller.command('autolevel:saveToFile', filepath, callback)     // filepath: a file name in the watch directory
    command(cmd, ...args) {
        const { port } = this;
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
        if (!port) {
            return;
        }
        this.socket && this.socket.emit('write', port, data, context);
    }
    // Writes data and a newline character to the serial port.
    // @param {string} data The data to write.
    // @param {object} [context] The associated context information.
    writeln(data, context) {
        const { port } = this;
        if (!port) {
            return;
        }
        this.socket && this.socket.emit('writeln', port, data, context);
    }
}

export default Controller;
