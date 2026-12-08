/* eslint-env jest */
import Controller from '../Controller';

const createSocket = () => {
  const handlers = {};
  return {
    connected: true,
    on: jest.fn((event, handler) => {
      (handlers[event] = handlers[event] || []).push(handler);
    }),
    emit: jest.fn(),
    destroy: jest.fn(),
    receive(event, ...args) {
      (handlers[event] || []).forEach(handler => handler(...args));
    }
  };
};

const runningMachine = {
  port: '/dev/test',
  type: 'Grbl',
  settings: { settings: { $13: 1 } },
  state: { status: { activeState: 'Run' } },
  workflow: 'running'
};

const emptyMachine = {
  port: '',
  type: '',
  settings: {},
  state: {},
  workflow: 'idle'
};

const machineState = controller => ({
  port: controller.port,
  type: controller.type,
  settings: controller.settings,
  state: controller.state,
  workflow: controller.workflow.state
});

const openMachine = socket => {
  socket.receive('serialport:open', { port: runningMachine.port, controllerType: runningMachine.type });
  socket.receive('controller:settings', runningMachine.type, runningMachine.settings);
  socket.receive('controller:state', runningMachine.type, runningMachine.state);
  socket.receive('workflow:state', runningMachine.workflow);
};

test('connection status subscribers are notified by local state changes, not socket messages', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  const statuses = [];
  controller.addListener('connection:status', () => {
    statuses.push(controller.connectionStatus);
  });
  controller.connect();

  socket.receive('connection:status');
  expect(statuses).toEqual([]);

  openMachine(socket);
  expect(statuses).toEqual(['connected']);
});

test('explicit disconnect clears the cached machine without closing the shared port', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  const close = jest.fn();
  controller.addListener('serialport:close', close);
  controller.connect();
  openMachine(socket);
  expect(machineState(controller)).toEqual(runningMachine);

  controller.disconnect();

  expect(machineState(controller)).toEqual(emptyMachine);
  expect(controller.connected).toBe(false);
  expect(socket.destroy).toHaveBeenCalledTimes(1);
  expect(socket.emit).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

test('events from a replaced socket cannot clear the machine on its replacement', () => {
  const first = createSocket();
  const second = createSocket();
  const connect = jest.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const controller = new Controller({ connect });
  const close = jest.fn();
  controller.addListener('serialport:close', close);
  controller.connect();
  openMachine(first);
  expect(machineState(controller)).toEqual(runningMachine);

  controller.connect();

  expect(first.destroy).toHaveBeenCalledTimes(1);
  first.receive('serialport:close', { port: runningMachine.port, inuse: false });
  expect(first.emit).not.toHaveBeenCalled();
  expect(second.emit).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(machineState(controller)).toEqual(runningMachine);

  controller.disconnect();
  expect(machineState(controller)).toEqual(emptyMachine);
});

test('a resumable transport drop preserves the machine until attach fails', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  const close = jest.fn();
  const disconnect = jest.fn();
  controller.addListener('serialport:close', close);
  controller.addListener('disconnect', disconnect);
  controller.connect();
  socket.receive('connect');
  expect(socket.emit).not.toHaveBeenCalled();
  openMachine(socket);

  socket.connected = false;
  socket.receive('disconnect', 'transport close');
  expect(disconnect).toHaveBeenCalledWith('transport close');
  expect(machineState(controller)).toEqual(runningMachine);

  socket.connected = true;
  socket.receive('connect');
  expect(socket.emit.mock.calls).toEqual([['attach', runningMachine.port, expect.any(Function)]]);
  expect(close).not.toHaveBeenCalled();
  socket.emit.mock.calls[0][2](new Error('missing port'));
  expect(machineState(controller)).toEqual(emptyMachine);
  expect(close.mock.calls).toEqual([[{ port: runningMachine.port }]]);
});

test('a stale attach acknowledgement cannot interrupt a newer attach to the same port', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  const close = jest.fn();
  controller.addListener('serialport:close', close);
  controller.connect();
  openMachine(socket);

  socket.connected = false;
  socket.receive('disconnect', 'transport close');
  socket.connected = true;
  socket.receive('connect');
  const firstAcknowledgement = socket.emit.mock.calls[0][2];

  socket.connected = false;
  socket.receive('disconnect', 'transport close');
  socket.connected = true;
  socket.receive('connect');
  const secondAcknowledgement = socket.emit.mock.calls[1][2];
  expect(socket.emit.mock.calls.map(([event, port]) => [event, port])).toEqual([
    ['attach', runningMachine.port],
    ['attach', runningMachine.port]
  ]);

  socket.receive('serialport:open', { port: runningMachine.port, controllerType: runningMachine.type });
  firstAcknowledgement(new Error('stale attach failure'));
  expect(machineState(controller)).toEqual(runningMachine);
  expect(close).not.toHaveBeenCalled();

  controller.write('?');
  expect(socket.emit).toHaveBeenCalledTimes(2);
  secondAcknowledgement(null);
  controller.write('?');
  expect(socket.emit).toHaveBeenLastCalledWith('write', runningMachine.port, '?', undefined);
});

test('manual Open waits for the attach acknowledgement, not just the replayed open', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  controller.connect();
  openMachine(socket);
  socket.connected = false;
  socket.receive('disconnect', 'transport close');
  socket.connected = true;
  socket.receive('connect');
  const acknowledge = socket.emit.mock.calls[0][2];
  const rejected = jest.fn();
  controller.openPort('/dev/other', rejected);
  socket.receive('serialport:open', { port: runningMachine.port, controllerType: 'Grbl' });
  controller.openPort('/dev/other', rejected);
  expect(rejected.mock.calls).toEqual([[expect.any(Error)], [expect.any(Error)]]);
  acknowledge(null);
  expect(socket.emit.mock.calls.map(([event]) => event)).toEqual(['attach']);

  const callback = jest.fn();
  controller.openPort('/dev/other', callback);
  expect(socket.emit).toHaveBeenLastCalledWith('open', '/dev/other', {}, callback);
});

test('rejects offline command callbacks locally without sending or replaying commands', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  controller.connect();
  openMachine(socket);
  socket.connected = false;
  socket.receive('disconnect', 'transport close');
  const withoutArgs = jest.fn();
  const withArgs = jest.fn();
  const nonTrailing = jest.fn();

  controller.command('gcode:start');
  controller.command('statusreport', withoutArgs);
  controller.command('macro:run', 'macro-id', { source: 'test' }, withArgs);
  controller.command('gcode', nonTrailing, 'G0 X1');

  expect(withoutArgs).toHaveBeenCalledTimes(1);
  expect(withoutArgs.mock.calls[0]).toEqual([expect.any(Error)]);
  expect(withArgs).toHaveBeenCalledTimes(1);
  expect(withArgs.mock.calls[0]).toEqual([expect.any(Error)]);
  expect(withArgs.mock.calls[0][0].message).toMatch(/server.*connect/i);
  expect(nonTrailing).not.toHaveBeenCalled();
  expect(socket.emit).not.toHaveBeenCalled();

  socket.connected = true;
  socket.receive('connect');
  expect(socket.emit.mock.calls).toEqual([['attach', runningMachine.port, expect.any(Function)]]);
  openMachine(socket);
  socket.emit.mock.calls[0][2](null);
  socket.emit.mockClear();
  expect(withoutArgs).toHaveBeenCalledTimes(1);
  expect(withArgs).toHaveBeenCalledTimes(1);

  const onlineCallback = jest.fn();
  const context = { source: 'test' };
  controller.command('macro:run', 'macro-id', context, onlineCallback);
  expect(socket.emit).toHaveBeenCalledTimes(1);
  expect(socket.emit).toHaveBeenCalledWith('command', '/dev/test', 'macro:run', 'macro-id', context, onlineCallback);
  expect(onlineCallback).not.toHaveBeenCalled();
  socket.emit.mock.calls[0][5](null, 'done');
  expect(onlineCallback).toHaveBeenCalledWith(null, 'done');
});

test('commands without a port fail offline but remain no-ops online', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  const beforeConnect = jest.fn();
  controller.command('statusreport', beforeConnect);
  expect(beforeConnect).toHaveBeenCalledTimes(1);
  expect(beforeConnect.mock.calls[0]).toEqual([expect.any(Error)]);

  controller.connect();
  const online = jest.fn();
  controller.command('statusreport', online);
  expect(online).not.toHaveBeenCalled();
  expect(socket.emit).not.toHaveBeenCalled();

  socket.connected = false;
  const offline = jest.fn();
  controller.command('statusreport', offline);
  expect(offline).toHaveBeenCalledTimes(1);
  expect(offline.mock.calls[0]).toEqual([expect.any(Error)]);

  controller.disconnect();
  const disconnected = jest.fn();
  controller.command('statusreport', disconnected);
  expect(disconnected).toHaveBeenCalledTimes(1);
  expect(disconnected.mock.calls[0]).toEqual([expect.any(Error)]);
  expect(socket.emit).not.toHaveBeenCalled();
});

test('does not buffer machine commands while the socket is disconnected', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  controller.connect();
  openMachine(socket);
  socket.connected = false;
  socket.receive('disconnect', 'transport close');

  controller.command('gcode:start');
  controller.write('?');
  controller.writeln('G0 X1');
  expect(socket.emit).not.toHaveBeenCalled();

  socket.connected = true;
  socket.receive('connect');
  controller.command('gcode:start');
  controller.write('?');
  controller.writeln('G0 X1');
  expect(socket.emit.mock.calls).toEqual([['attach', runningMachine.port, expect.any(Function)]]);
});

test('initial connection and reconnect without an established serial port never attach', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  controller.connect();
  socket.receive('connect');
  expect(controller.canAutoOpen).toBe(true);
  socket.connected = false;
  socket.receive('disconnect', 'transport close');
  expect(controller.canAutoOpen).toBe(false);
  socket.connected = true;
  socket.receive('connect');
  expect(controller.canAutoOpen).toBe(false);
  expect(socket.emit).not.toHaveBeenCalled();
});

test('offline manual close clears the local connection without buffering a close or reattaching', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  const close = jest.fn();
  const callback = jest.fn();
  controller.addListener('serialport:close', close);
  controller.connect();
  openMachine(socket);
  socket.connected = false;
  socket.receive('disconnect', 'transport close');

  controller.closePort(runningMachine.port, callback);
  expect(callback).toHaveBeenCalledWith(expect.any(Error));
  expect(machineState(controller)).toEqual(emptyMachine);
  expect(close).toHaveBeenCalledWith({ port: runningMachine.port });
  expect(socket.emit).not.toHaveBeenCalled();

  socket.connected = true;
  socket.receive('connect');
  expect(socket.emit).not.toHaveBeenCalled();
});

test('a replayed open during ordinary Close keeps machine writes blocked', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  controller.connect();
  openMachine(socket);
  controller.closePort(runningMachine.port);
  socket.receive('serialport:open', { port: runningMachine.port, controllerType: 'Grbl' });

  const callback = jest.fn();
  controller.command('statusreport', callback);
  controller.write('?');
  controller.writeln('?');
  expect(callback).toHaveBeenCalledWith(expect.any(Error));
  expect(socket.emit.mock.calls.map(([event]) => event)).toEqual(['close']);
});

test('manual close prevents reattachment even if its close event is lost', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  const close = jest.fn();
  controller.addListener('serialport:close', close);
  controller.connect();
  openMachine(socket);

  controller.closePort(runningMachine.port);
  socket.receive('serialport:open', { port: runningMachine.port, controllerType: 'Grbl' });
  socket.connected = false;
  socket.receive('disconnect', 'transport close');
  expect(close).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledWith({ port: runningMachine.port });
  expect(controller.port).toBe('');

  socket.connected = true;
  socket.receive('connect');
  const callback = jest.fn();
  controller.command('statusreport', callback);

  expect(callback).not.toHaveBeenCalled(); // Online with no port: existing no-op.
  expect(socket.emit.mock.calls.map(([event]) => event)).toEqual(['close']);
  expect(close).toHaveBeenCalledTimes(1);
});

test('a delivered serial close before a transport drop is notified only once', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  const close = jest.fn();
  controller.addListener('serialport:close', close);
  controller.connect();
  openMachine(socket);

  controller.closePort(runningMachine.port);
  socket.receive('serialport:close', { port: runningMachine.port, inuse: false });
  socket.connected = false;
  socket.receive('disconnect', 'transport close');

  expect(close).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledWith({ port: runningMachine.port, inuse: false });
});

test('explicit disconnect invalidates old socket events', () => {
  const first = createSocket();
  const second = createSocket();
  const connect = jest.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
  const controller = new Controller({ connect });
  const close = jest.fn();
  controller.addListener('serialport:close', close);
  controller.connect();
  openMachine(first);

  controller.disconnect();
  controller.connect();
  first.receive('serialport:open', { port: runningMachine.port, controllerType: 'Grbl' });
  second.receive('connect');
  expect(machineState(controller)).toEqual(emptyMachine);
  expect(close).not.toHaveBeenCalled();
  expect(second.emit).not.toHaveBeenCalled();
});

test('manual open while offline fails locally instead of being buffered', () => {
  const socket = createSocket();
  const controller = new Controller({ connect: () => socket });
  const callback = jest.fn();
  controller.connect();
  socket.connected = false;
  controller.openPort('/dev/test', callback);
  const explicitCallback = jest.fn();
  controller.openPort('/dev/test', undefined, explicitCallback);
  expect(explicitCallback).toHaveBeenCalledWith(expect.any(Error));
  expect(callback).toHaveBeenCalledWith(expect.any(Error));
  expect(socket.emit).not.toHaveBeenCalled();
});

test('explicit Socket.IO disconnect reasons are not treated as transient drops', () => {
  ['io client disconnect', 'io server disconnect'].forEach(reason => {
    const socket = createSocket();
    const controller = new Controller({ connect: () => socket });
    controller.connect();
    openMachine(socket);
    socket.connected = false;
    socket.receive('disconnect', reason);
    socket.connected = true;
    socket.receive('connect');
    expect(socket.emit).not.toHaveBeenCalled();
  });
});
