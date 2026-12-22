import {
  WCS_NAMES, buildWcsCommand, canSwitchWcs, formatOffset, isWcsName, parseOffsetLine,
} from '../wcs';

const gate = (overrides = {}) => ({
  isOpen: true, controllerType: 'Grbl', activeState: 'Idle', workflowState: 'idle', ...overrides,
});

describe('parseOffsetLine', () => {
  it('reads the offsets of a G54..G59 line', () => {
    expect(parseOffsetLine('[G54:0.000,0.000,0.000]')).toEqual({ wcs: 'G54', offset: { x: 0, y: 0, z: 0 } });
    expect(parseOffsetLine('[G59:-10.5,20,-5.250]\r')).toEqual({ wcs: 'G59', offset: { x: -10.5, y: 20, z: -5.25 } });
  });

  it('ignores other parameter lines and garbage', () => {
    ['[G28:0.000,0.000,0.000]', '[G92:0.000,0.000,0.000]', '[TLO:0.000]', '[PRB:0,0,0:1]', 'ok', '', '[G60:1,2,3]',
      '[G54:1,2]', '[G54:a,b,c]'].forEach((line) => {
      expect(parseOffsetLine(line)).toBeNull();
    });
  });
});

describe('canSwitchWcs', () => {
  it('allows Idle with no program only', () => {
    expect(canSwitchWcs(gate())).toBe(true);
    expect(canSwitchWcs(gate({ activeState: 'Run' }))).toBe(false);
    expect(canSwitchWcs(gate({ activeState: 'Hold:0' }))).toBe(false);
    expect(canSwitchWcs(gate({ activeState: 'Alarm' }))).toBe(false);
    expect(canSwitchWcs(gate({ activeState: 'Jog' }))).toBe(false);
    expect(canSwitchWcs(gate({ workflowState: 'running' }))).toBe(false);
    expect(canSwitchWcs(gate({ workflowState: 'paused' }))).toBe(false);
    expect(canSwitchWcs(gate({ isOpen: false }))).toBe(false);
    expect(canSwitchWcs(gate({ controllerType: 'Marlin' }))).toBe(false);
  });
});

describe('buildWcsCommand', () => {
  it('only builds the six systems', () => {
    expect(WCS_NAMES.map(buildWcsCommand)).toEqual(['G54', 'G55', 'G56', 'G57', 'G58', 'G59']);
    expect(buildWcsCommand('G53')).toBeNull();
    expect(buildWcsCommand('G54 G0 X1')).toBeNull();
    expect(isWcsName('')).toBe(false);
  });
});

describe('formatOffset', () => {
  it('uses three decimals and no negative zero', () => {
    expect(formatOffset(0)).toBe('0.000');
    expect(formatOffset(-0.0001)).toBe('0.000');
    expect(formatOffset(-12.3456)).toBe('-12.346');
  });
});
