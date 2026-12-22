/* eslint-env jest */
import {
  answerOf, axesToMask, buildSetCommand, dangerFor, describeGrblError, editBlock, editKindOf, isUnchanged, maskOf, maskToAxes,
  needsConfirm, normalizeNumberText, validateValue,
} from '../grblEdit';
import { DANGER_RULES, SETTING_DEFS, VALUE_LIMITS, findDef } from '../grblSettings';

describe('edit kinds', () => {
  it('follows the table, unknown settings are free text', () => {
    expect(editKindOf(findDef(110) || null)).toBe('number');
    expect(editKindOf(findDef(20) || null)).toBe('bool');
    expect(editKindOf(findDef(23) || null)).toBe('mask');
    expect(editKindOf(findDef(10) || null)).toBe('bits');
    expect(editKindOf(null)).toBe('text');
  });
});

describe('validateValue', () => {
  it('accepts Grbl numbers and turns a decimal comma into a dot', () => {
    expect(validateValue(110, '600')).toEqual({ ok: true, value: '600', number: 600 });
    expect(validateValue(110, ' 0,5 ')).toEqual({ ok: true, value: '0.5', number: 0.5 });
    expect(validateValue(110, '.5')).toMatchObject({ ok: true, value: '.5' });
    expect(normalizeNumberText(' 1,25 ')).toBe('1.25');
  });

  it('refuses text that is not a plain number', () => {
    ['', ' ', 'abc', '1e3', '1.2.3', '0x10', '--1', '1 000', '12345678901234'].forEach((text) => {
      expect(validateValue(110, text).ok).toBe(false);
    });
    expect(validateValue(110, '')).toMatchObject({ reason: 'empty' });
    expect(validateValue(110, 'abc')).toMatchObject({ reason: 'format' });
  });

  it('applies the limits where Grbl defines them', () => {
    expect(validateValue(0, '2')).toMatchObject({ ok: false, reason: 'min', limit: 3 });
    expect(validateValue(0, '3')).toMatchObject({ ok: true });
    expect(validateValue(0, '256')).toMatchObject({ ok: false, reason: 'max', limit: 255 });
    expect(validateValue(0, '3.5')).toMatchObject({ ok: false, reason: 'integer' });
    expect(validateValue(100, '0')).toMatchObject({ ok: false, reason: 'positive' });
    expect(validateValue(100, '-5')).toMatchObject({ ok: false, reason: 'negative' });
    expect(validateValue(10, '4')).toMatchObject({ ok: false, reason: 'max', limit: 3 });
    expect(validateValue(10, '3')).toMatchObject({ ok: true });
    expect(validateValue(2, '8')).toMatchObject({ ok: false, reason: 'max' });
  });

  it('only checks the format for unknown settings', () => {
    expect(validateValue(999, '-3')).toMatchObject({ ok: true, number: -3 });
    expect(validateValue(999, 'x').ok).toBe(false);
  });

  it('has limits only for known settings', () => {
    Object.keys(VALUE_LIMITS).forEach((id) => expect(findDef(Number(id))).toBeDefined());
    SETTING_DEFS.filter((d) => d.kind === 'bool').forEach((d) => expect(VALUE_LIMITS[d.id]).toMatchObject({ min: 0, max: 1 }));
  });
});

describe('unchanged values', () => {
  it('compares numbers, not text', () => {
    expect(isUnchanged('250.000', '250')).toBe(true);
    expect(isUnchanged('250', '250,5')).toBe(false);
    expect(isUnchanged('250', '')).toBe(false);
    expect(isUnchanged('abc', 'abc')).toBe(false);
  });
});

describe('axis masks', () => {
  it('converts between the bit mask and the axes', () => {
    expect(axesToMask({ X: false, Y: false, Z: false })).toBe(0);
    expect(axesToMask({ X: true, Y: false, Z: true })).toBe(5);
    expect(axesToMask({ X: true, Y: true, Z: true })).toBe(7);
    expect(maskToAxes(2)).toEqual({ X: false, Y: true, Z: false });
    expect(maskToAxes(6)).toEqual({ X: false, Y: true, Z: true });
    for (let mask = 0; mask < 8; mask += 1) {
      expect(axesToMask(maskToAxes(mask))).toBe(mask);
    }
  });

  it('reads a stored value, anything odd is 0', () => {
    expect(maskOf('5')).toBe(5);
    expect(maskOf('5.000')).toBe(5);
    expect(maskOf('x')).toBe(0);
    expect(maskOf('-1')).toBe(0);
    expect(maskOf('9')).toBe(1);
  });
});

describe('command', () => {
  it('is `$N=value`', () => {
    expect(buildSetCommand(110, '600')).toBe('$110=600');
    expect(buildSetCommand(0, '10')).toBe('$0=10');
  });
});

describe('editBlock', () => {
  const ok = { isOpen: true, controllerType: 'Grbl', activeState: 'Idle', workflowState: 'idle' };

  it('allows Idle and Alarm', () => {
    expect(editBlock(ok)).toBeNull();
    expect(editBlock({ ...ok, activeState: 'Alarm' })).toBeNull();
  });

  it('refuses everything else with a reason', () => {
    expect(editBlock({ ...ok, isOpen: false })).toBe('closed');
    expect(editBlock({ ...ok, controllerType: 'Marlin' })).toBe('controller');
    expect(editBlock({ ...ok, workflowState: 'running' })).toBe('program');
    expect(editBlock({ ...ok, workflowState: 'paused' })).toBe('program');
    ['Run', 'Hold', 'Jog', 'Door', 'Home', 'Check', 'Sleep', ''].forEach((activeState) => {
      expect(editBlock({ ...ok, activeState })).toBe('state');
    });
  });
});

describe('danger rules', () => {
  it('covers the settings that can hurt the machine', () => {
    const ids = new Set(DANGER_RULES.map((rule) => rule.id));
    [10, 20, 21, 22, 32, 100, 101, 102, 110, 111, 112, 120, 121, 122, 130, 131, 132].forEach((id) => expect(ids.has(id)).toBe(true));
    DANGER_RULES.forEach((rule) => {
      expect(findDef(rule.id)).toBeDefined();
      expect(rule.text.en.length).toBeGreaterThan(20);
      expect(rule.text.de.length).toBeGreaterThan(20);
    });
  });

  it('asks to confirm when a protection is switched off, hints when it is switched on', () => {
    [20, 21, 22].forEach((id) => {
      expect(needsConfirm(dangerFor(id, 0))).toBe(true);
    });
    expect(needsConfirm(dangerFor(20, 1))).toBe(false);
    expect(dangerFor(20, 1)).toHaveLength(1);
    expect(dangerFor(22, 1)).toHaveLength(0);
  });

  it('asks to confirm every change of steps, rates, acceleration, laser mode and the status mask', () => {
    [100, 101, 102, 110, 111, 112, 120, 121, 122, 32, 10].forEach((id) => {
      expect(needsConfirm(dangerFor(id, 5))).toBe(true);
    });
  });

  it('only hints at max travel and has nothing for harmless settings', () => {
    [130, 131, 132].forEach((id) => {
      expect(dangerFor(id, 300)).toHaveLength(1);
      expect(needsConfirm(dangerFor(id, 300))).toBe(false);
    });
    expect(dangerFor(0, 10)).toEqual([]);
    expect(dangerFor(999, 1)).toEqual([]);
  });

  it('takes an invalid value as any value', () => {
    expect(needsConfirm(dangerFor(20, null))).toBe(true);
  });
});

describe('Grbl answers', () => {
  it('takes the first ok or error line and skips the rest', () => {
    expect(answerOf('ok')).toEqual({ ok: true });
    expect(answerOf('ok\r')).toEqual({ ok: true });
    expect(answerOf('error:6')).toEqual({ ok: false, line: 'error:6' });
    expect(answerOf('<Idle|MPos:0.000,0.000,0.000|FS:0,0>')).toBeNull();
    expect(answerOf('[MSG:Caution]')).toBeNull();
    expect(answerOf('$110=500')).toBeNull();
  });

  it('describes errors in both languages, unknown codes keep the code', () => {
    expect(describeGrblError('error:6', 'en')).toBe('error:6 (Value is below 3 µs)');
    expect(describeGrblError('error:6', 'de')).toBe('error:6 (Wert liegt unter 3 µs)');
    expect(describeGrblError('error:99', 'de')).toBe('error:99');
    expect(describeGrblError('ok', 'en')).toBeNull();
  });
});
