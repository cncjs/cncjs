import {
  DEFAULT_KEYPAD_CONFIG,
  DEFAULT_KEYPAD_MAPPING,
  KEY_NAMES,
  isKeyName,
  isKeypadAction,
  keyCode,
  keyLabel,
  keyName,
  normalizeKeypadConfig,
} from '..';

describe('key names', () => {
  it.each([
    [72, 'KEY_KP8'], [80, 'KEY_KP2'], [75, 'KEY_KP4'], [77, 'KEY_KP6'], [73, 'KEY_KP9'], [81, 'KEY_KP3'],
    [96, 'KEY_KPENTER'], [78, 'KEY_KPPLUS'], [74, 'KEY_KPMINUS'], [30, 'KEY_A'], [11, 'KEY_0'],
    [59, 'KEY_F1'], [88, 'KEY_F12'], [103, 'KEY_UP'], [108, 'KEY_DOWN'], [1, 'KEY_ESC'], [28, 'KEY_ENTER'],
  ])('%i is %s both ways', (code, name) => {
    expect(keyName(code)).toBe(name);
    expect(keyCode(name)).toBe(code);
  });

  it('keeps unknown codes mappable as KEY_<code>', () => {
    expect(keyName(250)).toBe('KEY_250');
    expect(keyCode('KEY_250')).toBe(250);
    expect(keyCode('NOPE')).toBeNull();
    expect(isKeyName('KEY_KP8')).toBe(true);
    expect(isKeyName('kp8')).toBe(false);
  });

  it('has unique names and codes', () => {
    expect(new Set(KEY_NAMES).size).toBe(KEY_NAMES.length);
    expect(new Set(KEY_NAMES.map((name) => keyCode(name))).size).toBe(KEY_NAMES.length);
  });

  it('labels keys for the UI', () => {
    expect(keyLabel('KEY_KP8')).toBe('KP8');
    expect(keyLabel('KEY_KPENTER')).toBe('KP ENTER');
    expect(keyLabel('KEY_F1')).toBe('F1');
  });
});

describe('actions', () => {
  it('accepts fixed actions and macro ids only', () => {
    expect(isKeypadAction('jog:x+')).toBe(true);
    expect(isKeypadAction('macro:abc')).toBe(true);
    expect(isKeypadAction('macro:')).toBe(false);
    expect(isKeypadAction('jog:w+')).toBe(false);
    expect(isKeypadAction('rm -rf')).toBe(false);
  });

  it('only maps real keys to real actions by default', () => {
    Object.entries(DEFAULT_KEYPAD_MAPPING).forEach(([key, action]) => {
      expect(isKeyName(key)).toBe(true);
      expect(isKeypadAction(action)).toBe(true);
    });
  });
});

describe('normalizeKeypadConfig', () => {
  it('fills in the defaults, disabled', () => {
    expect(normalizeKeypadConfig(undefined)).toEqual(DEFAULT_KEYPAD_CONFIG);
    expect(normalizeKeypadConfig('junk')).toEqual(DEFAULT_KEYPAD_CONFIG);
    expect(DEFAULT_KEYPAD_CONFIG.enabled).toBe(false);
  });

  it('does not share the default mapping or step list', () => {
    const config = normalizeKeypadConfig({});
    config.mapping.KEY_A = 'reset';
    config.steps.push(99);
    expect(DEFAULT_KEYPAD_CONFIG.mapping.KEY_A).toBeUndefined();
    expect(DEFAULT_KEYPAD_CONFIG.steps).not.toContain(99);
  });

  it('keeps valid values', () => {
    const config = normalizeKeypadConfig({
      enabled: true, device: ' /dev/input/event2 ', port: '/dev/ttyUSB0', mode: 'continuous', steps: [0.5, 5, 5], feedrate: 400,
      mapping: { KEY_A: 'step:next', KEY_B: 'macro:42' },
    });
    expect(config).toEqual({
      enabled: true, device: '/dev/input/event2', port: '/dev/ttyUSB0', mode: 'continuous', steps: [0.5, 5], feedrate: 400,
      mapping: { KEY_A: 'step:next', KEY_B: 'macro:42' },
    });
  });

  it('drops bad entries instead of throwing', () => {
    const config = normalizeKeypadConfig({
      enabled: 'yes', mode: 'fast', steps: [-1, 0, 'x', 5000, null], feedrate: -5,
      mapping: { nope: 'jog:x+', KEY_A: 'format-disk', KEY_B: 7, KEY_C: 'jog:z-' },
    });
    expect(config).toMatchObject({ enabled: false, mode: 'step', steps: DEFAULT_KEYPAD_CONFIG.steps, feedrate: 1000, mapping: { KEY_C: 'jog:z-' } });
    expect(Object.keys(config.mapping)).toEqual(['KEY_C']);
  });

  it('treats an empty mapping as "nothing mapped" and a missing one as the default', () => {
    expect(normalizeKeypadConfig({ mapping: {} }).mapping).toEqual({});
    expect(normalizeKeypadConfig({}).mapping).toEqual(DEFAULT_KEYPAD_MAPPING);
  });
});
