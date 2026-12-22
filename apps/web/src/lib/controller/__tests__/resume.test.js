import http from 'http';
import { Server } from 'socket.io';
import { io } from 'socket.io-client';
import Controller from '../Controller';

// A stand-in for the server side of `session:resume`: the open port and what it answers.
const startServer = async ({ capabilities = ['session:resume'], resume } = {}) => {
  const httpServer = http.createServer();
  const server = new Server(httpServer);
  const resumes = [];
  server.on('connection', (socket) => {
    socket.emit('startup', { capabilities, loadedControllers: ['Grbl'], baudrates: [], ports: [] });
    socket.on('session:resume', (request, ack) => {
      resumes.push({ id: socket.id, request });
      resume(socket, request, ack);
    });
  });
  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  return { server, httpServer, resumes, url: `http://127.0.0.1:${httpServer.address().port}` };
};

const stopServer = ({ server, httpServer }) => new Promise(resolve => {
  server.close(() => resolve());
  httpServer.closeAllConnections && httpServer.closeAllConnections();
});

const connectController = (backend) => {
  const controller = new Controller(io);
  return new Promise(resolve => controller.connect(backend.url, { reconnectionDelay: 10, reconnectionDelayMax: 30 }, () => resolve(controller)));
};

// Drops the transport under the client; the Manager then reconnects by itself.
const dropConnection = (controller) => new Promise(resolve => {
  controller.socket.io.once('reconnect', resolve);
  controller.socket.io.engine.close();
});

const once = (controller, eventName) => new Promise(resolve => {
  const listener = (...args) => {
    controller.removeListener(eventName, listener);
    resolve(args);
  };
  controller.addListener(eventName, listener);
});

describe('Controller session resume after a reconnect', () => {
  let backend;
  let controller;

  afterEach(async () => {
    controller && controller.disconnect();
    backend && await stopServer(backend).catch(() => {});
    backend = null;
    controller = null;
  });

  test('re-attaches to the open port and applies the replayed state', async () => {
    backend = await startServer({
      resume: (socket, request, ack) => {
        ack(null, { ports: [{ port: request.port, inuse: true }], attached: [request.port] });
        socket.emit('serialport:open', { port: request.port, baudrate: 115200, controllerType: 'Grbl', inuse: true, capabilities: ['machine:state'] });
        socket.emit('workflow:state', 'running');
      }
    });
    controller = await connectController(backend);
    controller.handleEvent('serialport:open', [{ port: '/dev/a', controllerType: 'Grbl', capabilities: [] }]);
    expect(backend.resumes).toEqual([]); // the first connection does not resume

    const replay = once(controller, 'workflow:state');
    await dropConnection(controller);
    await replay;

    expect(backend.resumes).toHaveLength(1);
    expect(backend.resumes[0].request).toEqual({ port: '/dev/a' });
    expect(controller.port).toBe('/dev/a');
    expect(controller.capabilities).toEqual(['machine:state']);
    expect(controller.workflow.state).toBe('running');
  });

  test('keeps resuming on every reconnect', async () => {
    backend = await startServer({
      resume: (socket, request, ack) => ack(null, { ports: [], attached: [request.port] })
    });
    controller = await connectController(backend);
    controller.handleEvent('serialport:open', [{ port: '/dev/a', controllerType: 'Grbl' }]);

    await dropConnection(controller);
    await new Promise(resolve => setTimeout(resolve, 30));
    await dropConnection(controller);
    await new Promise(resolve => setTimeout(resolve, 30));

    expect(backend.resumes).toHaveLength(2);
    expect(new Set(backend.resumes.map(entry => entry.id)).size).toBe(2); // a new socket each time
  });

  test('tells the listeners the port closed when the server no longer has it open', async () => {
    backend = await startServer({
      resume: (socket, request, ack) => ack(null, { ports: [], attached: [] })
    });
    controller = await connectController(backend);
    controller.handleEvent('serialport:open', [{ port: '/dev/a', controllerType: 'Grbl' }]);
    controller.handleEvent('workflow:state', ['running']);

    const closed = once(controller, 'serialport:close');
    await dropConnection(controller);

    expect((await closed)[0]).toEqual({ port: '/dev/a', inuse: false });
    expect(controller.port).toBe('');
    expect(controller.workflow.state).toBe('idle');
  });

  test('an error answer is treated like a closed port', async () => {
    backend = await startServer({
      resume: (socket, request, ack) => ack({ code: 'EINVAL', message: 'nope' })
    });
    controller = await connectController(backend);
    controller.handleEvent('serialport:open', [{ port: '/dev/a', controllerType: 'Marlin' }]);

    const closed = once(controller, 'serialport:close');
    await dropConnection(controller);
    await closed;
    expect(controller.port).toBe('');
  });

  test('does nothing without an open port or against a server without the capability', async () => {
    backend = await startServer({ resume: (socket, request, ack) => ack(null, { ports: [], attached: [] }) });
    controller = await connectController(backend);
    await dropConnection(controller);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(backend.resumes).toEqual([]);
    controller.disconnect();
    await stopServer(backend);

    backend = await startServer({ capabilities: [], resume: (socket, request, ack) => ack(null, { ports: [], attached: [] }) });
    controller = await connectController(backend);
    controller.handleEvent('serialport:open', [{ port: '/dev/a', controllerType: 'Grbl' }]);
    await dropConnection(controller);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(backend.resumes).toEqual([]);
    expect(controller.port).toBe('/dev/a');
  });

  test('an answer that arrives after the port was closed by the user is ignored', async () => {
    let release;
    backend = await startServer({
      resume: (socket, request, ack) => {
        release = () => ack(null, { ports: [], attached: [] });
      }
    });
    controller = await connectController(backend);
    controller.handleEvent('serialport:open', [{ port: '/dev/a', controllerType: 'Grbl' }]);
    await dropConnection(controller);
    await new Promise(resolve => setTimeout(resolve, 30));
    const listener = jest.fn();
    controller.handleEvent('serialport:close', [{ port: '/dev/a' }]);
    controller.addListener('serialport:close', listener);

    release();
    await new Promise(resolve => setTimeout(resolve, 30));

    expect(listener).not.toHaveBeenCalled();
  });
});
