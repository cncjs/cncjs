import fixtures from './fixtures/grbl.json';
import { normalizeGrblSettings, normalizeGrblState } from '../grbl';

type Fixture = { state: any; settings: any };
const fx = (name: string) => (fixtures as unknown as Record<string, Fixture>)[name];

const normalize = (name: string, prev?: any) => {
  const settings = normalizeGrblSettings(fx(name).settings);
  return { settings, ...normalizeGrblState(fx(name).state, settings, prev) };
};

describe('normalizeGrblSettings', () => {
  it('derives typed flags and max travel from $n values', () => {
    const settings = normalizeGrblSettings(fx('idle-mm').settings);
    expect(settings).toMatchObject({
      reportInches: false,
      homingEnabled: true,
      softLimits: false,
      laserMode: false,
      maxTravel: { x: 200, y: 200, z: 200 },
    });
    expect(settings.raw.$110).toBe('500.000');
  });

  it('detects $13=1', () => {
    expect(normalizeGrblSettings(fx('inches').settings).reportInches).toBe(true);
  });

  it('copes with missing settings', () => {
    expect(normalizeGrblSettings(undefined)).toMatchObject({
      reportInches: false,
      maxTravel: { x: null, y: null, z: null },
      raw: {},
    });
  });
});

describe('normalizeGrblState', () => {
  it('idle: mm positions as numbers, WCO from the report', () => {
    const { status, modal } = normalize('idle-mm');
    expect(status).toMatchObject({
      activeState: 'Idle',
      subState: 0,
      machinePosition: { x: 10, y: 20, z: -5 },
      workPosition: { x: 8, y: 16, z: -4 },
      workCoordinateOffset: { x: 2, y: 4, z: -1 },
      overrides: null,
      buffer: null,
      pins: [],
      accessories: [],
    });
    expect(modal).toEqual({
      motion: 'G0',
wcs: 'G54',
plane: 'G17',
units: 'mm',
distance: 'G90',
      feedrateMode: 'G94',
spindle: 'M5',
coolant: [],
program: 'M0',
tool: 0,
    });
  });

  it('WPos reporting mode: derives mpos/wco', () => {
    const { status } = normalize('idle-wpos-mode');
    expect(status.workPosition).toEqual({ x: 1, y: 2, z: 3 });
    expect(status.machinePosition).toEqual({ x: 1, y: 2, z: 3 });
    expect(status.workCoordinateOffset).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('run: buffer, feed/spindle, overrides, pins, accessories, modal words', () => {
    const { status, modal } = normalize('run');
    expect(status).toMatchObject({
      activeState: 'Run',
      feedrate: 800,
      spindleSpeed: 12000,
      overrides: { feed: 120, rapid: 50, spindle: 110 },
      buffer: { planner: 12, rx: 120 },
      pins: ['X', 'P'],
      accessories: ['S', 'F', 'M'],
      line: 42,
    });
    expect(modal).toMatchObject({
      motion: 'G1', wcs: 'G55', plane: 'G18', distance: 'G91', spindle: 'M3', coolant: ['M8'], tool: 2,
    });
  });

  it.each([
    ['hold', 'Hold', 0],
    ['door', 'Door', 1],
    ['jog', 'Jog', 0],
    ['alarm', 'Alarm', 0],
  ])('%s state', (name, activeState, subState) => {
    const { status } = normalize(name);
    expect(status.activeState).toBe(activeState);
    expect(status.subState).toBe(subState);
  });

  it('$13=1: converts positions and feed to mm, parser units become "in"', () => {
    const { status, modal, settings } = normalize('inches');
    expect(settings.reportInches).toBe(true);
    expect(status.machinePosition).toEqual({ x: 25.4, y: 50.8, z: -12.7 });
    expect(status.workCoordinateOffset).toEqual({ x: 12.7, y: 0, z: 0 });
    expect(status.workPosition).toEqual({ x: 12.7, y: 50.8, z: -12.7 });
    expect(modal.units).toBe('in');
  });

  it('does not convert when settings are unknown', () => {
    const { status } = normalizeGrblState(fx('inches').state, null);
    expect(status.machinePosition.x).toBe(1);
  });

  it('keeps extra axes only when reported', () => {
    expect(normalize('six-axis').status.machinePosition).toEqual({ x: 1, y: 2, z: 3, a: 4, b: 5, c: 6 });
    expect(normalize('idle-mm').status.machinePosition).not.toHaveProperty('a');
  });

  it('caches WCO from the previous result when the report omits it', () => {
    const settings = normalizeGrblSettings(fx('wco-caching').settings);
    const [first, second] = (fx('wco-caching') as any).emissions as any[];
    const a = normalizeGrblState(first, settings);
    // Strip what the server cached to prove the normalizer's own cache works.
    const raw = JSON.parse(JSON.stringify(second));
    delete raw.status.wco;
    delete raw.status.wpos;
    const b = normalizeGrblState(raw, settings, a);
    expect(b.status.workCoordinateOffset).toEqual({ x: 2, y: 4, z: -1 });
    expect(b.status.workPosition).toEqual({ x: 9, y: 17, z: -4 });
  });

  it('keeps references of unchanged sub-objects between reports', () => {
    const settings = normalizeGrblSettings(fx('wco-caching').settings);
    const emissions = (fx('wco-caching') as any).emissions as any[];
    const a = normalizeGrblState(emissions[1], settings);
    const b = normalizeGrblState(emissions[2], settings, a);
    expect(b.modal).toBe(a.modal);
    expect(b.status.workCoordinateOffset).toBe(a.status.workCoordinateOffset);
    expect(b.status.pins).toEqual(['Z']);
    expect(b.status.machinePosition).not.toBe(a.status.machinePosition);
  });

  it('returns the identical status object for an identical report', () => {
    const a = normalize('run');
    const b = normalizeGrblState(fx('run').state, a.settings, a);
    expect(b.status).toBe(a.status);
    expect(b.modal).toBe(a.modal);
  });

  it('tolerates an empty payload', () => {
    const { status, modal } = normalizeGrblState({}, null);
    expect(status.machinePosition).toEqual({ x: 0, y: 0, z: 0 });
    expect(status.activeState).toBe('');
    expect(modal.tool).toBe(0);
  });
});
