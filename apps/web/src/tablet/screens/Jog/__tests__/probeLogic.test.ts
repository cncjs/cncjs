/* eslint-env jest */
import {
  buildProbeLines, canProbe, parseProbeLine, toFieldText, toProbePrefs, validateProbeInput,
  type ProbeValues,
} from '../probeLogic';

const texts = {
  depth: '10', feed: '20', plateHeight: '19.5', retraction: '4',
};

const valid = (input: typeof texts, units: 'mm' | 'in' = 'mm'): ProbeValues => {
  const result = validateProbeInput(input, units);
  if (!result.ok) {
    throw new Error('expected valid input');
  }
  return result.values;
};

describe('validateProbeInput', () => {
  it('accepts valid numbers and a decimal comma', () => {
    const values = valid({ ...texts, plateHeight: '19,5' });
    expect(values.display).toEqual({
      depth: 10, feed: 20, plateHeight: 19.5, retraction: 4,
    });
    expect(values.mm.plateHeight).toBe(19.5);
  });

  it('converts inches to mm for storing, shown values stay in inches', () => {
    const values = valid({
      depth: '0.4', feed: '1', plateHeight: '0.75', retraction: '0.16',
    }, 'in');
    expect(values.display.depth).toBe(0.4);
    expect(values.mm.depth).toBe(10.16);
    expect(values.mm.feed).toBe(25.4);
  });

  it('refuses garbage and empty fields', () => {
    const result = validateProbeInput({ ...texts, depth: '', feed: 'fast' }, 'mm');
    expect(result).toEqual({ ok: false, errors: { depth: 'number', feed: 'number' } });
  });

  it('needs a depth and a feed above 0, but lets plate and retraction be 0', () => {
    expect(validateProbeInput({ ...texts, depth: '0' }, 'mm')).toEqual({ ok: false, errors: { depth: 'positive' } });
    expect(validateProbeInput({ ...texts, feed: '0' }, 'mm')).toEqual({ ok: false, errors: { feed: 'positive' } });
    expect(validateProbeInput({ ...texts, plateHeight: '0', retraction: '0' }, 'mm').ok).toBe(true);
  });

  it('refuses negative and too large values', () => {
    expect(validateProbeInput({ ...texts, retraction: '-1' }, 'mm')).toEqual({ ok: false, errors: { retraction: 'min' } });
    expect(validateProbeInput({ ...texts, depth: '5000' }, 'mm')).toEqual({ ok: false, errors: { depth: 'max' } });
  });
});

describe('probe lines', () => {
  it('is the desktop widget output without tool length offset', () => {
    expect(buildProbeLines('G38.2', valid(texts).display, 'G55')).toEqual([
      '; Z-Probe',
      'G91',
      'G38.2 Z-10 F20',
      'G90',
      '; Set the active WCS Z0',
      'G10 L20 P2 Z19.5',
      '; Retract from the touch plate',
      'G91',
      'G0 Z4',
      'G90',
    ]);
  });

  it('probes upwards for G38.4 and G38.5', () => {
    expect(buildProbeLines('G38.5', valid(texts).display, 'G54')).toContain('G38.5 Z10 F20');
  });

  it('uses the current WCS (P0) when it is not known', () => {
    expect(buildProbeLines('G38.2', valid(texts).display, '')).toContain('G10 L20 P1 Z19.5');
  });

  it('writes inches as they are shown', () => {
    const values = valid({
      depth: '0.4', feed: '1', plateHeight: '0.75', retraction: '0.16',
    }, 'in');
    expect(buildProbeLines('G38.2', values.display, 'G54')).toEqual(expect.arrayContaining(['G38.2 Z-0.4 F1', 'G10 L20 P1 Z0.75', 'G0 Z0.16']));
  });
});

describe('prefs and display text', () => {
  it('stores the command and the values in mm', () => {
    expect(toProbePrefs('G38.3', valid(texts))).toEqual({
      command: 'G38.3', depth: 10, feed: 20, plateHeight: 19.5, retraction: 4,
    });
  });

  it('shows stored mm values in the machine units without float noise', () => {
    expect(toFieldText(10, 'in')).toBe('0.3937');
    expect(toFieldText(25.4, 'in')).toBe('1');
    expect(toFieldText(19.5, 'mm')).toBe('19.5');
  });
});

describe('canProbe', () => {
  const gate = {
    isOpen: true, controllerType: 'Grbl', activeState: 'Idle', workflowState: 'idle',
  };

  it('is allowed for an idle Grbl only', () => {
    expect(canProbe(gate)).toBe(true);
    expect(canProbe({ ...gate, activeState: 'Run' })).toBe(false);
    expect(canProbe({ ...gate, activeState: 'Alarm' })).toBe(false);
    expect(canProbe({ ...gate, workflowState: 'running' })).toBe(false);
    expect(canProbe({ ...gate, isOpen: false })).toBe(false);
    expect(canProbe({ ...gate, controllerType: 'Marlin' })).toBe(false);
  });
});

describe('parseProbeLine', () => {
  it('reads the PRB report and the alarm, ignores the rest', () => {
    expect(parseProbeLine('[PRB:0.000,0.000,-3.012:1]')).toEqual({ kind: 'result', contact: true, z: -3.012 });
    expect(parseProbeLine('[PRB:0.000,0.000,-10.000:0]\r\n')).toEqual({ kind: 'result', contact: false, z: -10 });
    expect(parseProbeLine('ALARM:5 (Probe fail)')).toEqual({ kind: 'alarm', code: 5 });
    expect(parseProbeLine('ALARM:4')).toEqual({ kind: 'alarm', code: 4 });
    expect(parseProbeLine('ok')).toBeNull();
    expect(parseProbeLine('<Idle|MPos:0,0,0>')).toBeNull();
  });
});
