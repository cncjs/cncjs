import fixtures from './fixtures/grbl.json';
import { createInitialMachineState, reduceMachineEvent } from '../reducer';
import type { MachineState } from '../types';

const fx = (name: string) => (fixtures as any)[name] as { state: any; settings: any };

const apply = (state: MachineState, ...events: Array<[any, ...any[]]>) => (
  events.reduce((s, [name, ...args]) => reduceMachineEvent(s, name, ...args), state)
);

const open = ['serialport:open', { port: '/dev/ttyUSB0', baudrate: 115200, controllerType: 'Grbl' }] as const;

describe('reduceMachineEvent', () => {
  it('open -> settings -> state -> close resets everything', () => {
    let s = apply(createInitialMachineState(), [...open]);
    expect(s.connection).toEqual({ isOpen: true, port: '/dev/ttyUSB0', baudrate: 115200, controllerType: 'Grbl' });

    s = apply(s,
      ['controller:settings', 'Grbl', fx('idle-mm').settings],
      ['controller:state', 'Grbl', fx('idle-mm').state],
      ['workflow:state', 'running'],
      ['sender:status', { total: 10, sent: 2 }],
      ['feeder:status', { queue: 0 }]);
    expect(s.controller.type).toBe('Grbl');
    expect(s.controller.raw).toBe(fx('idle-mm').state);
    expect(s.status?.machinePosition).toEqual({ x: 10, y: 20, z: -5 });
    expect(s.settings?.maxTravel.x).toBe(200);
    expect(s.workflow.state).toBe('running');
    expect(s.sender).toEqual({ total: 10, sent: 2 });

    expect(apply(s, ['serialport:close', { port: '/dev/ttyUSB0' }])).toEqual(createInitialMachineState());
  });

  it('re-normalizes the last state when $13 arrives after it', () => {
    let s = apply(createInitialMachineState(), [...open], ['controller:state', 'Grbl', fx('inches').state]);
    expect(s.status?.machinePosition.x).toBe(1);
    s = apply(s, ['controller:settings', 'Grbl', fx('inches').settings]);
    expect(s.status?.machinePosition.x).toBe(25.4);
  });

  it('returns the same reference when nothing changes', () => {
    let s = apply(createInitialMachineState(), [...open], ['controller:settings', 'Grbl', fx('run').settings], ['controller:state', 'Grbl', fx('run').state], ['workflow:state', 'idle'], ['sender:status', { total: 1 }]);
    const before = s;
    s = apply(s, ['workflow:state', 'idle'], ['sender:status', { total: 1 }], ['unknown:event']);
    expect(s).toBe(before);
    const again = apply(s, ['controller:state', 'Grbl', JSON.parse(JSON.stringify(fx('run').state))]);
    expect(again.status).toBe(before.status);
    expect(again.modal).toBe(before.modal);
  });

  it('follows a status sequence with WCO caching', () => {
    const { emissions, settings } = fixtures['wco-caching'] as any;
    let s = apply(createInitialMachineState(), [...open], ['controller:settings', 'Grbl', settings]);
    const wcos = emissions.map((e: any) => {
      s = apply(s, ['controller:state', 'Grbl', e]);
      return s.status?.workCoordinateOffset;
    });
    expect(wcos[0]).toEqual({ x: 2, y: 4, z: -1 });
    expect(wcos[3]).toBe(wcos[0]);
    expect(s.status?.activeState).toBe('Idle');
  });

  it('keeps raw payloads for non-Grbl controllers and leaves normalized fields null', () => {
    const marlin = { pos: { x: '1.000', y: '2.000', z: '3.000' }, modal: { units: 'G21' } };
    const settings = { version: '1.1' };
    let s = apply(createInitialMachineState(), ['serialport:open', { port: 'COM3', controllerType: 'Marlin' }], ['controller:settings', 'Marlin', settings], ['controller:state', 'Marlin', marlin]);
    expect(s.controller).toEqual({ type: 'Marlin', raw: marlin, settingsRaw: settings });
    expect(s.status).toBeNull();
    expect(s.modal).toBeNull();
    expect(s.settings).toBeNull();
    expect(s.connection.controllerType).toBe('Marlin');

    s = apply(s, ['serialport:close']);
    expect(s.controller.raw).toBeNull();
  });

  it('drops stale Grbl data when the controller type changes', () => {
    let s = apply(createInitialMachineState(), ['controller:state', 'Grbl', fx('run').state]);
    expect(s.status).not.toBeNull();
    s = apply(s, ['controller:state', 'Smoothie', { status: {} }]);
    expect(s.status).toBeNull();
    expect(s.controller.type).toBe('Smoothie');
  });

  it('alarm sequence', () => {
    const s = apply(createInitialMachineState(), [...open], ['controller:state', 'Grbl', fx('alarm').state]);
    expect(s.status?.activeState).toBe('Alarm');
  });
});

describe('controller health (B17.4)', () => {
  it('starts as responding, follows controller:health and is reset by serialport:close', () => {
    let state = createInitialMachineState();
    expect(state.health).toEqual({ responding: true, reason: null, since: null });
    state = reduceMachineEvent(state, 'controller:health', { responding: false, reason: 'write-stall', since: 5 });
    expect(state.health).toEqual({ responding: false, reason: 'write-stall', since: 5 });
    const same = reduceMachineEvent(state, 'controller:health', { responding: false, reason: 'write-stall', since: 5 });
    expect(same).toBe(state);
    expect(reduceMachineEvent(state, 'serialport:close').health.responding).toBe(true);
  });
});
