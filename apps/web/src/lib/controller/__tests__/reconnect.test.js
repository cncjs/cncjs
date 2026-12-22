/* eslint-env jest */
import http from 'http';
import { Server } from 'socket.io';
import { io } from 'socket.io-client';
import Controller from '../Controller';

const listen = (httpServer, port = 0) => new Promise(resolve => httpServer.listen(port, '127.0.0.1', resolve));

const startServer = async (port, onAuth) => {
  const httpServer = http.createServer();
  const server = new Server(httpServer);
  server.use((socket, next) => {
    onAuth && onAuth(socket.handshake.auth);
    next();
  });
  server.on('connection', (socket) => socket.emit('startup', { loadedControllers: ['Grbl'], baudrates: [], ports: [] }));
  await listen(httpServer, port);
  return { server, httpServer, port: httpServer.address().port };
};

const stopServer = ({ server, httpServer }) => new Promise(resolve => {
  server.close(() => resolve());
  httpServer.closeAllConnections && httpServer.closeAllConnections();
});

describe('Controller on Socket.IO 4', () => {
  let controller;
  let backend;

  afterEach(async () => {
    controller && controller.disconnect();
    backend && await stopServer(backend).catch(() => {});
    backend = null;
  });

  test('sends the token via auth and fires startup/connect', async () => {
    const auths = [];
    backend = await startServer(0, auth => auths.push(auth));
    controller = new Controller(io);
    const onConnect = jest.fn();
    controller.addListener('connect', onConnect);

    await new Promise(resolve => controller.connect(`http://127.0.0.1:${backend.port}`, { auth: { token: 'abc' } }, resolve));

    expect(auths).toEqual([{ token: 'abc' }]);
    expect(onConnect).toHaveBeenCalledTimes(1);
    expect(controller.connected).toBe(true);
    expect(controller.loadedControllers).toEqual(['Grbl']);
  });

  test('forwards the Manager reconnect events and reconnects after a server restart', async () => {
    backend = await startServer(0);
    const { port } = backend;
    controller = new Controller(io);
    const events = [];
    ['connect', 'disconnect', 'reconnect_attempt', 'reconnecting', 'reconnect', 'startup'].forEach((name) => {
      controller.addListener(name, () => events.push(name));
    });

    await new Promise(resolve => controller.connect(`http://127.0.0.1:${port}`, {
      auth: { token: 'abc' }, reconnectionDelay: 20, reconnectionDelayMax: 50
    }, resolve));

    await stopServer(backend);
    backend = null;
    await new Promise(resolve => controller.addListener('disconnect', resolve));
    backend = await startServer(port);

    await new Promise(resolve => controller.addListener('reconnect', resolve));
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(controller.connected).toBe(true);
    expect(events).toEqual(expect.arrayContaining(['disconnect', 'reconnect_attempt', 'reconnecting', 'reconnect']));
    expect(events.filter(name => name === 'connect')).toHaveLength(2);
    // `startup` is re-announced by the server after the reconnect
    expect(events.filter(name => name === 'startup')).toHaveLength(2);
  });

  test('disconnect() stops the socket and removes the Manager listeners', async () => {
    backend = await startServer(0);
    controller = new Controller(io);
    await new Promise(resolve => controller.connect(`http://127.0.0.1:${backend.port}`, { auth: { token: 'abc' } }, resolve));
    const { socket } = controller;

    controller.disconnect();

    expect(controller.socket).toBeNull();
    expect(controller.managerListeners).toEqual([]);
    expect(socket.connected).toBe(false);
    expect(socket.active).toBe(false);
  });

  test('a rejected handshake surfaces connect_error and does not reconnect', async () => {
    const httpServer = http.createServer();
    const server = new Server(httpServer);
    server.use((socket, next) => next(new Error('Authentication error')));
    await listen(httpServer);
    backend = { server, httpServer };
    controller = new Controller(io);
    const error = new Promise(resolve => controller.addListener('connect_error', resolve));
    controller.connect(`http://127.0.0.1:${httpServer.address().port}`, { auth: { token: 'bad' } });

    expect((await error).message).toBe('Authentication error');
    expect(controller.socket.active).toBe(false);
  });

  test('connect() twice replaces the old socket', async () => {
    backend = await startServer(0);
    controller = new Controller(io);
    const url = `http://127.0.0.1:${backend.port}`;
    await new Promise(resolve => controller.connect(url, { auth: { token: 'a' } }, resolve));
    const first = controller.socket;
    await new Promise(resolve => controller.connect(url, { auth: { token: 'b' } }, resolve));

    expect(controller.socket).not.toBe(first);
    expect(first.connected).toBe(false);
    expect(controller.connected).toBe(true);
  });

  test('requires the io factory', () => {
    expect(() => new Controller()).toThrow();
    expect(() => new Controller({})).toThrow();
  });
});
