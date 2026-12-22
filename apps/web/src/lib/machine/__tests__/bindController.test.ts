import { createMachineStore, createInitialMachineState, reduceMachineEvent } from '@cncjs-next/shared/machine';
import fixtures from '@cncjs-next/shared/machine/__tests__/fixtures/grbl.json';
import { bindController, type ControllerLike } from '../bindController';
import { createMachineLink } from '../link';

const run = (fixtures as any).run;

class FakeController implements ControllerLike {
  listeners: Record<string, Array<(...a: any[]) => void>> = {};
  port = '';
  type: any = '';
  state: unknown = {};
  settings: unknown = {};
  workflow = { state: 'idle' as const };
  capabilities: string[] = [];
  machineSnapshot: any = null;
  addListener(name: string, fn: (...a: any[]) => void) {
    (this.listeners[name] = this.listeners[name] || []).push(fn);
    return true;
  }
  removeListener(name: string, fn: (...a: any[]) => void) {
    this.listeners[name] = (this.listeners[name] || []).filter((f) => f !== fn);
    return true;
  }
  emit(name: string, ...args: unknown[]) {
    (this.listeners[name] || []).forEach((fn) => fn(...args));
  }
}

describe('bindController', () => {
  it('forwards socket events into the store and unbinds', () => {
    const controller = new FakeController();
    const store = createMachineStore();
    const unbind = bindController(controller, store);
    controller.emit('serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
    controller.emit('controller:settings', 'Grbl', run.settings);
    controller.emit('controller:state', 'Grbl', run.state);
    controller.emit('sender:status', { total: 3 });
    expect(store.getState().connection.port).toBe('/dev/x');
    expect(store.getState().status?.activeState).toBe('Run');
    expect(store.getState().sender).toEqual({ total: 3 });

    unbind();
    controller.emit('serialport:close');
    expect(store.getState().connection.isOpen).toBe(true);
  });

  it('replays cached controller state when bound late', () => {
    const controller = new FakeController();
    controller.port = '/dev/x';
    controller.type = 'Grbl';
    controller.settings = run.settings;
    controller.state = run.state;
    controller.workflow = { state: 'running' } as any;
    const store = createMachineStore();
    bindController(controller, store);
    const s = store.getState();
    expect(s.connection).toMatchObject({ isOpen: true, port: '/dev/x', controllerType: 'Grbl' });
    expect(s.status?.activeState).toBe('Run');
    expect(s.settings?.maxTravel.x).toBe(200);
    expect(s.workflow.state).toBe('running');
  });

  it('does not replay anything while the port is closed', () => {
    const store = createMachineStore();
    const before = store.getState();
    bindController(new FakeController(), store);
    expect(store.getState()).toBe(before);
  });

  describe('machine:state (server source)', () => {
    const open = (c: FakeController, capabilities?: string[]) => c.emit('serialport:open', {
      port: '/dev/x', baudrate: 115200, controllerType: 'Grbl', capabilities,
    });
    const serverState = () => {
      let state = createInitialMachineState();
      state = reduceMachineEvent(state, 'serialport:open', { port: '/dev/x', baudrate: 115200, controllerType: 'Grbl' });
      state = reduceMachineEvent(state, 'controller:settings', 'Grbl', run.settings);
      return reduceMachineEvent(state, 'controller:state', 'Grbl', run.state);
    };

    it('without the capability the legacy events are reduced locally and snapshots are ignored', () => {
      const c = new FakeController();
      const store = createMachineStore();
      const link = createMachineLink();
      bindController(c, store, link);
      open(c);
      expect(link.get()).toEqual({ source: 'local', seq: -1 });
      c.emit('machine:state', { seq: 1, state: serverState() });
      expect(store.getState().status).toBeNull();
      c.emit('controller:state', 'Grbl', run.state);
      expect(store.getState().controller.raw).toBeTruthy();
    });

    it('with the capability the store takes snapshots and ignores the legacy events', () => {
      const c = new FakeController();
      const store = createMachineStore();
      const link = createMachineLink();
      bindController(c, store, link);
      open(c, ['machine:state']);
      expect(link.get().source).toBe('server');
      c.emit('workflow:state', 'running');
      expect(store.getState().workflow.state).toBe('idle');
      c.emit('machine:state', { seq: 3, state: serverState() });
      expect(store.getState().status?.activeState).toBe('Run');
      expect(link.get()).toEqual({ source: 'server', seq: 3 });
    });

    it('ignores a stale seq, accepts the same or a newer one', () => {
      const c = new FakeController();
      const store = createMachineStore();
      bindController(c, store, createMachineLink());
      open(c, ['machine:state']);
      const base = serverState();
      c.emit('machine:state', { seq: 5, state: base });
      c.emit('machine:state', { seq: 4, state: { ...base, workflow: { state: 'paused' } } });
      expect(store.getState().workflow.state).toBe('idle');
      c.emit('machine:state', { seq: 5, state: { ...base, workflow: { state: 'running' } } });
      expect(store.getState().workflow.state).toBe('running');
      c.emit('machine:state', { seq: 6, state: { ...base, workflow: { state: 'paused' } } });
      expect(store.getState().workflow.state).toBe('paused');
    });

    it('keeps references of unchanged parts and does not notify for an equal snapshot', () => {
      const c = new FakeController();
      const store = createMachineStore();
      bindController(c, store, createMachineLink());
      open(c, ['machine:state']);
      c.emit('machine:state', { seq: 1, state: JSON.parse(JSON.stringify(serverState())) });
      const first = store.getState();
      const listener = jest.fn();
      store.subscribe(listener);
      c.emit('machine:state', { seq: 2, state: JSON.parse(JSON.stringify(serverState())) });
      expect(listener).not.toHaveBeenCalled();
      expect(store.getState()).toBe(first);
      const changed = JSON.parse(JSON.stringify(serverState()));
      changed.workflow.state = 'running';
      c.emit('machine:state', { seq: 3, state: changed });
      expect(store.getState().status).toBe(first.status);
      expect(store.getState().workflow.state).toBe('running');
    });

    it('a new open or a reconnect starts a new seq series; close returns to local and clears', () => {
      const c = new FakeController();
      const store = createMachineStore();
      const link = createMachineLink();
      bindController(c, store, link);
      open(c, ['machine:state']);
      c.emit('machine:state', { seq: 50, state: serverState() });
      c.emit('connect');
      expect(link.get()).toEqual({ source: 'server', seq: -1 });
      c.emit('machine:state', { seq: 1, state: serverState() });
      expect(link.get().seq).toBe(1);
      c.emit('serialport:close', { port: '/dev/x', inuse: false });
      expect(link.get()).toEqual({ source: 'local', seq: -1 });
      expect(store.getState().connection.isOpen).toBe(false);
      c.emit('machine:state', { seq: 99, state: serverState() }); // late snapshot of the closed port
      expect(store.getState().connection.isOpen).toBe(false);
      open(c, ['machine:state']);
      c.emit('machine:state', { seq: 1, state: serverState() });
      expect(store.getState().status?.activeState).toBe('Run');
    });

    it('a late binding to a server-capable port starts from the cached snapshot', () => {
      const c = new FakeController();
      c.port = '/dev/x';
      c.type = 'Grbl';
      c.capabilities = ['machine:state'];
      c.machineSnapshot = { seq: 7, state: serverState() };
      const store = createMachineStore();
      const link = createMachineLink();
      bindController(c, store, link);
      expect(link.get()).toEqual({ source: 'server', seq: 7 });
      expect(store.getState().status?.activeState).toBe('Run');
    });
  });
});
