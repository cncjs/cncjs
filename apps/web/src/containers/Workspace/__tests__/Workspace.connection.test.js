/* eslint-env jest */
import React from 'react';
import ReactShallowRenderer from 'react-test-renderer/shallow';
import controller from 'app/lib/controller';
import machine from 'app/lib/machine';
import Workspace from '../Workspace';
import ServerConnectionWatcher from '../ServerConnectionWatcher';
import FeederPaused from '../modals/FeederPaused';
import FeederWait from '../modals/FeederWait';
import ServerDisconnectedModal from '../modals/ServerDisconnectedModal';
import { MODAL_NONE } from '../constants';

jest.mock('app/lib/withRouter', () => ({ __esModule: true, default: (Component) => Component }));
jest.mock('app/lib/controller', () => {
  const EventEmitter = require('events');
  return Object.assign(new EventEmitter(), { connected: true, workflow: {} });
});
jest.mock('app/lib/machine', () => {
  let listeners = [];
  return {
    getState: () => ({ workflow: { state: 'idle' } }),
    select: () => ({
      subscribe: (listener) => {
        listeners.push(listener);
        return () => {
          listeners = listeners.filter(l => l !== listener);
        };
      }
    }),
    __emitFeeder: (feeder) => listeners.slice().forEach(listener => listener(feeder))
  };
});
jest.mock('app/lib/machine/connectMachine', () => () => (Component) => Component);
jest.mock('app/store', () => ({ get: jest.fn(), set: jest.fn() }));
jest.mock('app/api', () => ({}));
jest.mock('app/components/ServerFileDialogs', () => ({ saveToServer: jest.fn() }));
jest.mock('app/lib/i18n', () => ({ _: (text) => text }));
jest.mock('app/lib/log', () => ({}));
jest.mock('app/components/Buttons', () => ({ Button: 'button', ButtonGroup: 'div', ButtonToolbar: 'div' }));
jest.mock('../WidgetManager', () => ({ getInactiveWidgets: () => [] }));
jest.mock('../DefaultWidgets', () => 'default-widgets');
jest.mock('../PrimaryWidgets', () => 'primary-widgets');
jest.mock('../SecondaryWidgets', () => 'secondary-widgets');
jest.mock('../modals/FeederPaused', () => 'feeder-paused');
jest.mock('../modals/FeederWait', () => 'feeder-wait');
jest.mock('../modals/ServerDisconnectedModal', () => 'server-disconnected');
jest.mock('../index.styl', () => ({}));

const connectionChildren = (renderer) => React.Children.toArray(renderer.getRenderOutput().props.children)
  .filter((child) => [FeederPaused, FeederWait, ServerConnectionWatcher, ServerDisconnectedModal].includes(child.type))
  .map((child) => child.type);

describe('Workspace connection rendering with React 15', () => {
  let renderer;
  let workspace;

  beforeEach(() => {
    // Keep the test on connection state/rendering, without DOM resize or widget setup.
    jest.spyOn(Workspace.prototype, 'componentDidMount').mockImplementation(() => {});
    jest.spyOn(Workspace.prototype, 'componentDidUpdate').mockImplementation(() => {});
    jest.spyOn(Workspace.prototype, 'componentWillUnmount').mockImplementation(() => {});
    controller.connected = true;
    renderer = ReactShallowRenderer.createRenderer();
    renderer.render(<Workspace />);
    workspace = renderer.getMountedInstance();
    workspace.addControllerEvents();
    workspace.unsubscribeFeeder = workspace.feederSelection.subscribe(workspace.handleFeederStatus);
  });

  afterEach(() => {
    workspace.removeControllerEvents();
    workspace.unsubscribeFeeder();
    renderer.unmount();
    jest.restoreAllMocks();
  });

  const connectionEvent = (connected, event) => {
    controller.connected = connected;
    controller.emit(event);
  };

  it('hides the dialog and watcher before the first event even when the controller is disconnected', () => {
    workspace.removeControllerEvents();
    workspace.unsubscribeFeeder(); // React 16's shallow renderer throws on setState after unmount
    renderer.unmount();
    controller.connected = false;
    renderer = ReactShallowRenderer.createRenderer();
    renderer.render(<Workspace />);
    workspace = renderer.getMountedInstance();
    workspace.addControllerEvents();
    workspace.unsubscribeFeeder = workspace.feederSelection.subscribe(workspace.handleFeederStatus);

    expect(workspace.state.serverConnectionStatus).toBeNull();
    expect(connectionChildren(renderer)).toEqual([]);
  });

  it('renders watcher and dialog only after an observed disconnect or failed connect', () => {
    expect(workspace.state.serverConnectionStatus).toBeNull();
    expect(connectionChildren(renderer)).toEqual([]);
    connectionEvent(true, 'connect');
    expect(workspace.state.serverConnectionStatus).toBe('connected');
    expect(connectionChildren(renderer)).toEqual([]);
    connectionEvent(false, 'disconnect');
    expect(workspace.state.serverConnectionStatus).toBe('disconnected');
    expect(connectionChildren(renderer)).toEqual([ServerConnectionWatcher, ServerDisconnectedModal]);
    connectionEvent(true, 'connect');
    expect(workspace.state.serverConnectionStatus).toBe('connected');
    expect(connectionChildren(renderer)).toEqual([]);
    connectionEvent(false, 'connect_error');
    expect(workspace.state.serverConnectionStatus).toBe('disconnected');
    expect(connectionChildren(renderer)).toEqual([ServerConnectionWatcher, ServerDisconnectedModal]);
    connectionEvent(true, 'connect');
    expect(workspace.state.serverConnectionStatus).toBe('connected');
    expect(connectionChildren(renderer)).toEqual([]);
  });

  const emitFeeder = (feeder) => machine.__emitFeeder(feeder);

  it.each(['M0', '%wait'])('retains the %s prompt across disconnect and reconnect', (data) => {
    expect(workspace.state.serverConnectionStatus).toBeNull();
    const hold = { hold: true, holdReason: { data, msg: 'old prompt' } };
    emitFeeder(hold);
    expect(connectionChildren(renderer)).toEqual([data === '%wait' ? FeederWait : FeederPaused]);
    connectionEvent(false, 'disconnect');
    expect(workspace.state.modal.name).not.toBe(MODAL_NONE);
    expect(connectionChildren(renderer)).toEqual([ServerConnectionWatcher, ServerDisconnectedModal]);
    emitFeeder({ ...hold });
    expect(connectionChildren(renderer)).toEqual([ServerConnectionWatcher, ServerDisconnectedModal]);
    connectionEvent(true, 'connect');
    expect(workspace.state.modal.name).not.toBe(MODAL_NONE);
    expect(connectionChildren(renderer)).toEqual([data === '%wait' ? FeederWait : FeederPaused]);
    emitFeeder({ hold: true, holdReason: { data, msg: 'new prompt' } });
    expect(connectionChildren(renderer)).toEqual([data === '%wait' ? FeederWait : FeederPaused]);
    emitFeeder({ hold: false });
    expect(connectionChildren(renderer)).toEqual([]);
  });

  it('shows the error and tool change prompts from the feeder status', () => {
    emitFeeder({ hold: true, holdReason: { err: true, msg: 'offline error' } });
    expect(connectionChildren(renderer)).toEqual([FeederPaused]);
    expect(workspace.state.modal.params).toEqual({ title: 'Error', message: 'offline error' });
    emitFeeder({ hold: true, holdReason: { data: 'M6', msg: 'change tool' } });
    expect(workspace.state.modal.params).toEqual({ title: 'M6 Tool Change', message: 'change tool' });
  });

  it('keeps the feeder prompt when the server connection changes in the same batch', () => {
    // The React 16 shallow renderer has no batchedUpdates: the updates apply one after the other.
    const batch = (fn) => fn();
    batch(() => {
      emitFeeder({ hold: true, holdReason: { data: 'M0' } });
      connectionEvent(false, 'disconnect');
    });
    expect(connectionChildren(renderer)).toEqual([ServerConnectionWatcher, ServerDisconnectedModal]);
    batch(() => {
      emitFeeder({ hold: true, holdReason: { err: true, msg: 'offline error' } });
      connectionEvent(true, 'connect');
    });
    expect(connectionChildren(renderer)).toEqual([FeederPaused]);
    expect(workspace.state.modal.params.message).toBe('offline error');
  });
});
