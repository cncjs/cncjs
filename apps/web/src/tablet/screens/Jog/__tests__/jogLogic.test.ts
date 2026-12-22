/* eslint-env jest */
import { createMemoryStorage } from '../../../lib/storage';
import {
  PREFS_KEY, STEP_PRESETS, FEED_PRESETS,
  buildContinuousStart, buildGoToZeroCommand, buildJogLine, buildStepJog, buildZeroCommand, clampDistance,
  defaultPrefs, formatWord, getAvailability, loadPrefs, remainingTravel, savePrefs, wcsPNumber,
  type TravelLimits,
} from '../jogLogic';

const noLimits: TravelLimits = { softLimits: false, maxTravel: null, machinePosition: null };
const limits = (x: number, y = 0, z = 0): TravelLimits => ({
  softLimits: true,
  maxTravel: { x: 300, y: 200, z: 80 },
  machinePosition: { x, y, z },
});

describe('formatWord', () => {
  it('prints the shortest decimal without exponent', () => {
    expect(formatWord(1)).toBe('1');
    expect(formatWord(0.01)).toBe('0.01');
    expect(formatWord(0.001)).toBe('0.001');
    expect(formatWord(1000)).toBe('1000');
    expect(formatWord(1.23456789)).toBe('1.23457');
    expect(formatWord(-0)).toBe('0');
  });
});

describe('buildJogLine', () => {
  it('builds mm jogs with G21 and a signed distance', () => {
    expect(buildJogLine({
      axis: 'x', direction: 1, distance: 1, feed: 1000, units: 'mm',
    })).toBe('$J=G91 G21 X1 F1000');
    expect(buildJogLine({
      axis: 'y', direction: -1, distance: 0.1, feed: 500, units: 'mm',
    })).toBe('$J=G91 G21 Y-0.1 F500');
  });

  it('builds inch jogs with G20 and in/min', () => {
    expect(buildJogLine({
      axis: 'z', direction: -1, distance: 0.01, feed: 50, units: 'in',
    })).toBe('$J=G91 G20 Z-0.01 F50');
  });
});

describe('presets', () => {
  it('offers the five mm and inch steps', () => {
    expect(STEP_PRESETS.mm).toEqual([0.01, 0.1, 1, 10, 100]);
    expect(STEP_PRESETS.in).toHaveLength(5);
    expect(FEED_PRESETS.mm).toHaveLength(5);
    expect(FEED_PRESETS.in).toHaveLength(5);
  });
});

describe('soft limit clamping', () => {
  it('has no limit when soft limits are off or maxTravel is unknown', () => {
    expect(remainingTravel('x', 1, noLimits)).toBe(Infinity);
    expect(remainingTravel('x', 1, { ...limits(-10), softLimits: false })).toBe(Infinity);
    expect(remainingTravel('x', 1, { ...limits(-10), maxTravel: { x: null, y: 1, z: 1 } })).toBe(Infinity);
    expect(remainingTravel('x', 1, { ...limits(-10), machinePosition: null })).toBe(Infinity);
  });

  it('measures the room in negative machine space [-maxTravel, 0] (stock Grbl)', () => {
    expect(remainingTravel('x', 1, limits(-10))).toBeCloseTo(9.9, 5); // 10 mm to 0, minus the margin
    expect(remainingTravel('x', -1, limits(-10))).toBeCloseTo(289.9, 5);
    expect(remainingTravel('x', -1, limits(-300))).toBe(0);
    expect(remainingTravel('x', 1, limits(-0.5))).toBeCloseTo(0.4, 5);
  });

  it('measures the room in positive machine space [0, maxTravel] (the machine of the B17 report)', () => {
    expect(remainingTravel('x', -1, limits(37.59))).toBeCloseTo(37.49, 5);
    expect(remainingTravel('x', 1, limits(37.59))).toBeCloseTo(300 - 37.59 - 0.1, 5);
    expect(remainingTravel('x', 1, limits(300))).toBe(0);
    expect(remainingTravel('z', -1, limits(0, 0, 2.537))).toBeCloseTo(2.437, 5);
  });

  it('uses the travel as an envelope with homing on even when soft limits are off ($20=0, $22=1)', () => {
    const user: TravelLimits = { ...limits(37.59), softLimits: false, homingEnabled: true };
    expect(remainingTravel('x', -1, user)).toBeCloseTo(37.49, 5);
    expect(remainingTravel('x', -1, { ...user, homingEnabled: false })).toBe(Infinity);
  });

  it('is short in either direction when the sign of machine space is unknown (MPos at zero)', () => {
    expect(remainingTravel('x', 1, limits(0))).toBeCloseTo(2.9, 5);
    expect(remainingTravel('x', -1, limits(0))).toBeCloseTo(2.9, 5);
  });

  it('clamps the distance and returns null at the limit', () => {
    expect(clampDistance('x', 1, 100, limits(-10))).toBeCloseTo(9.9, 5);
    expect(clampDistance('x', 1, 1, limits(-10))).toBe(1);
    expect(clampDistance('x', -1, 1, limits(-300))).toBeNull();
    expect(clampDistance('x', 1, 0, noLimits)).toBeNull();
  });
});

describe('buildStepJog', () => {
  const base = {
    axis: 'x' as const, direction: 1 as const, distance: 10, feed: 1000, units: 'mm' as const,
  };

  it('sends the step as selected', () => {
    expect(buildStepJog({ ...base, limits: noLimits })).toBe('$J=G91 G21 X10 F1000');
  });

  it('clamps to the soft limit and sends nothing at the limit', () => {
    expect(buildStepJog({ ...base, limits: limits(-5) })).toBe('$J=G91 G21 X4.9 F1000');
    expect(buildStepJog({ ...base, direction: -1, limits: limits(-300) })).toBeNull();
  });

  it('converts inch steps for the clamp and keeps G20', () => {
    const line = buildStepJog({
      ...base, distance: 1, feed: 50, units: 'in', limits: limits(-10),
    });
    expect(line).toBe('$J=G91 G20 X0.38976 F50'); // 9.9 mm
    expect(buildStepJog({
      ...base, distance: 0.1, feed: 50, units: 'in', limits: noLimits,
    })).toBe('$J=G91 G20 X0.1 F50');
  });
});

describe('continuous jog start', () => {
  const base = {
    axis: 'y' as const, direction: 1 as const, feed: 1200, units: 'mm' as const, limits: noLimits,
  };

  it('asks the server for a dead-man jog: direction, feed and units, no distance', () => {
    expect(buildContinuousStart(base)).toEqual({ axes: { y: 1 }, feedrate: 1200, units: 'mm' });
    expect(buildContinuousStart({ ...base, axis: 'x', direction: -1, feed: 50, units: 'in' }))
      .toEqual({ axes: { x: -1 }, feedrate: 50, units: 'in' });
  });

  it('sends nothing at a soft limit, but still moves away from it', () => {
    expect(buildContinuousStart({ ...base, direction: -1, limits: limits(0, -200) })).toBeNull();
    expect(buildContinuousStart({ ...base, limits: limits(0, -200) })).not.toBeNull();
    expect(buildContinuousStart({ ...base, direction: -1, limits: limits(0, -30) })).not.toBeNull();
    expect(buildContinuousStart({ ...base, limits: limits(0, 200) })).toBeNull();
  });
});

describe('getAvailability', () => {
  const gate = (activeState: string, extra = {}) => ({
    isOpen: true, controllerType: 'Grbl', activeState, workflowState: 'idle', ...extra,
  });

  it('allows everything when Idle', () => {
    expect(getAvailability(gate('Idle'))).toEqual({ canJog: true, canAct: true, reason: null });
  });

  it('allows jogging but not zero/go-to-zero/home while Jog', () => {
    expect(getAvailability(gate('Jog'))).toEqual({ canJog: true, canAct: false, reason: null });
  });

  it.each([
    ['Alarm', 'alarm'], ['Run', 'running'], ['Hold', 'state'], ['Door', 'state'], ['Home', 'state'],
    ['Check', 'state'], ['Sleep', 'state'], ['', 'unknown'], ['Teapot', 'state'],
  ])('disables %s with reason %s', (state, reason) => {
    expect(getAvailability(gate(state))).toEqual({ canJog: false, canAct: false, reason });
  });

  it('is off when not connected, for other controllers and while a program runs', () => {
    expect(getAvailability(gate('Idle', { isOpen: false })).reason).toBe('offline');
    expect(getAvailability(gate('Idle', { controllerType: 'Marlin' })).reason).toBe('unsupported');
    expect(getAvailability(gate('Idle', { workflowState: 'running' }))).toEqual({ canJog: false, canAct: false, reason: 'running' });
    expect(getAvailability(gate('Idle', { workflowState: 'paused' })).canJog).toBe(false);
  });
});

describe('zero commands', () => {
  it('maps the active WCS to the P number', () => {
    expect(wcsPNumber('G54')).toBe(1);
    expect(wcsPNumber('G59')).toBe(6);
    expect(wcsPNumber('')).toBe(0);
  });

  it('builds the same G10 L20 the desktop sends', () => {
    expect(buildZeroCommand('G54', ['x'])).toBe('G10 L20 P1 X0');
    expect(buildZeroCommand('G56', ['x', 'y', 'z'])).toBe('G10 L20 P3 X0 Y0 Z0');
    expect(buildZeroCommand('', ['z'])).toBe('G10 L20 P0 Z0');
  });

  it('builds go to zero and asserts G90 only after a stray G91', () => {
    expect(buildGoToZeroCommand('x', 'G90')).toBe('G0 X0');
    expect(buildGoToZeroCommand('z', 'G91')).toBe('G90 G0 Z0');
  });
});

describe('preferences', () => {
  it('defaults and roundtrips', () => {
    const storage = createMemoryStorage();
    expect(loadPrefs(storage)).toEqual(defaultPrefs());
    const prefs = defaultPrefs();
    prefs.mode = 'continuous';
    prefs.primary = 'machine';
    prefs.step.mm = 10;
    prefs.feed.in = 100;
    savePrefs(storage, prefs);
    expect(loadPrefs(storage)).toEqual(prefs);
  });

  it('ignores corrupt data and unknown preset values', () => {
    expect(loadPrefs(createMemoryStorage({ [PREFS_KEY]: '{nope' }))).toEqual(defaultPrefs());
    const odd = createMemoryStorage({
      [PREFS_KEY]: JSON.stringify({
        mode: 'turbo', primary: 'x', step: { mm: 7 }, feed: { mm: 'fast' },
      }),
    });
    expect(loadPrefs(odd)).toEqual(defaultPrefs());
  });

  it('survives missing storage', () => {
    expect(loadPrefs(null)).toEqual(defaultPrefs());
    expect(() => savePrefs(null, defaultPrefs())).not.toThrow();
  });
});

describe('selectedPreset (edited preset lists)', () => {
  // eslint-disable-next-line global-require
  const { selectedPreset } = require('../jogLogic');

  it('keeps the stored selection while it is in the list', () => {
    expect(selectedPreset([0.5, 1, 2, 5, 10], 5, 1)).toBe(5);
  });

  it('falls back to the default selection, then to the first preset', () => {
    expect(selectedPreset([0.5, 1, 2, 5, 10], 100, 2)).toBe(2);
    expect(selectedPreset([0.5, 1, 2, 5, 10], 100, 7)).toBe(0.5);
  });
});
