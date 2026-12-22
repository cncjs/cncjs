/* eslint-env jest */
import { createMachineStore } from '@cncjs-next/shared/machine';
import { canClick, mapMachineToAxesProps, resolvePositions } from '../machineView';

const open = (store, type) => {
  store.dispatch('serialport:open', { port: '/dev/ttyUSB0', baudrate: 115200, controllerType: type });
};

describe('Axes machineView', () => {
  describe('mapMachineToAxesProps', () => {
    it('reports a closed port and no positions initially', () => {
      const props = mapMachineToAxesProps(createMachineStore().getState());
      expect(props.port).toBe('');
      expect(props.machinePosition).toBeNull();
      expect(props.wcs).toBe('G54');
      expect(props.reportedUnits).toBeNull();
    });

    it('reads Grbl from the normalized fields', () => {
      const store = createMachineStore();
      open(store, 'Grbl');
      store.dispatch('controller:state', 'Grbl', {
        status: { activeState: 'Idle', mpos: { x: '1.000', y: '2.000', z: '3.000' }, wpos: { x: '0.000', y: '0.000', z: '0.000' } },
        parserstate: { modal: { motion: 'G0', wcs: 'G55', plane: 'G17', units: 'G20', distance: 'G90', feedrate: 'G94', program: 'M0', spindle: 'M5', coolant: 'M9' }, tool: '0', feedrate: '0', spindle: '0' }
      });
      const props = mapMachineToAxesProps(store.getState());
      expect(props).toMatchObject({
        port: '/dev/ttyUSB0',
        controllerType: 'Grbl',
        activeState: 'Idle',
        wcs: 'G55',
        reportedUnits: 'in'
      });
      expect(props.workPosition).toMatchObject({ x: 0, y: 0, z: 0 });
    });

    it('reads Marlin from the raw payload', () => {
      const store = createMachineStore();
      open(store, 'Marlin');
      store.dispatch('controller:state', 'Marlin', { pos: { x: '1', y: '2', z: '3' }, modal: { units: 'G21', wcs: 'G56' } });
      const props = mapMachineToAxesProps(store.getState());
      expect(props.machinePosition).toEqual({ x: '1', y: '2', z: '3' });
      expect(props.workPosition).toBe(props.machinePosition);
      expect(props.reportedUnits).toBe('mm');
      expect(props.wcs).toBe('G56');
    });

    it('reads Smoothie and TinyG state', () => {
      const store = createMachineStore();
      open(store, 'Smoothie');
      store.dispatch('controller:state', 'Smoothie', {
        status: { activeState: 'Run', mpos: { x: '1' }, wpos: { x: '2' } },
        parserstate: { modal: { units: 'G20', wcs: 'G57' } }
      });
      expect(mapMachineToAxesProps(store.getState())).toMatchObject({
        activeState: 'Run', reportedUnits: 'in', wcs: 'G57', machinePosition: { x: '1' }, workPosition: { x: '2' }
      });

      const tinyg = createMachineStore();
      open(tinyg, 'TinyG');
      tinyg.dispatch('controller:state', 'TinyG', { sr: { machineState: 5, mpos: { x: 1 }, wpos: { x: 2 }, modal: { units: 'G21', wcs: 'G58' } } });
      expect(mapMachineToAxesProps(tinyg.getState())).toMatchObject({
        machineState: 5, reportedUnits: 'mm', wcs: 'G58', machinePosition: { x: 1 }, workPosition: { x: 2 }
      });
    });

    it('is shallow-stable across unrelated store updates', () => {
      const store = createMachineStore();
      open(store, 'Marlin');
      store.dispatch('controller:state', 'Marlin', { pos: { x: '1' } });
      const a = mapMachineToAxesProps(store.getState());
      store.dispatch('sender:status', { total: 1 });
      const b = mapMachineToAxesProps(store.getState());
      expect(b).toEqual(a);
      expect(b.machinePosition).toBe(a.machinePosition);
    });
  });

  describe('resolvePositions', () => {
    const m = { x: 1, y: 2 };
    const w = { x: 3 };

    it('leaves mm positions alone', () => {
      expect(resolvePositions('Grbl', 'in', m, w)).toEqual({ machinePosition: m, workPosition: w });
      expect(resolvePositions('Marlin', 'in', m, w)).toEqual({ machinePosition: m, workPosition: w });
      expect(resolvePositions('Smoothie', 'mm', m, w)).toEqual({ machinePosition: m, workPosition: w });
    });

    it('converts Smoothie positions from inches', () => {
      expect(resolvePositions('Smoothie', 'in', m, w)).toEqual({
        machinePosition: { x: 25.4, y: 50.8 },
        workPosition: { x: 76.19999999999999 }
      });
    });

    it('converts only the TinyG work position from inches', () => {
      const r = resolvePositions('TinyG', 'in', m, w);
      expect(r.machinePosition).toBe(m);
      expect(r.workPosition.x).toBeCloseTo(76.2);
    });

    it('passes null positions through', () => {
      expect(resolvePositions('Smoothie', 'in', null, null)).toEqual({ machinePosition: null, workPosition: null });
    });
  });

  describe('canClick', () => {
    const base = { port: '/dev/x', workflowState: 'idle', controllerType: 'Grbl', activeState: 'Idle' };

    it('requires an open port and no running job', () => {
      expect(canClick(base)).toBe(true);
      expect(canClick({ ...base, port: '' })).toBe(false);
      expect(canClick({ ...base, workflowState: 'running' })).toBe(false);
      expect(canClick({ ...base, workflowState: 'paused' })).toBe(true);
    });

    it('limits Grbl and Smoothie to Idle and Run', () => {
      ['Idle', 'Run'].forEach(activeState => {
        expect(canClick({ ...base, activeState })).toBe(true);
        expect(canClick({ ...base, controllerType: 'Smoothie', activeState })).toBe(true);
      });
      ['Hold', 'Alarm', 'Door', 'Home', 'Check', ''].forEach(activeState => {
        expect(canClick({ ...base, activeState })).toBe(false);
        expect(canClick({ ...base, controllerType: 'Smoothie', activeState })).toBe(false);
      });
    });

    it('limits TinyG by machine state and always allows Marlin', () => {
      const tinyg = { ...base, controllerType: 'TinyG' };
      [1, 3, 4, 5].forEach(machineState => expect(canClick({ ...tinyg, machineState })).toBe(true));
      [0, 2, 6, undefined].forEach(machineState => expect(canClick({ ...tinyg, machineState })).toBe(false));
      expect(canClick({ ...base, controllerType: 'Marlin', activeState: '' })).toBe(true);
    });

    it('rejects unsupported controllers', () => {
      expect(canClick({ ...base, controllerType: '' })).toBe(false);
    });
  });
});
