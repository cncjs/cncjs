/* eslint-env jest */
import {
  GROUP_ORDER, SETTING_DEFS, buildRows, filterRows, findDef, groupRows, languageOf, parseKey, readValue,
} from '../grblSettings';

const words = { on: 'On', off: 'Off', none: 'None' };

const RAW: Record<string, string> = {
  $0: '10', $2: '5', $13: '0', $20: '1', $22: '1', $23: '3', $30: '1000', $32: '0', $100: '250.000', $101: '250.000', $110: '500.000',
  $130: '200.000', $132: '200.000', $999: '7', '$N0': 'G54', bogus: '1',
};

describe('Grbl settings table', () => {
  it('describes $0 to $132 in both languages with unique numbers', () => {
    const ids = SETTING_DEFS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    [0, 1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 20, 21, 22, 23, 24, 25, 26, 27, 30, 31, 32,
      100, 101, 102, 110, 111, 112, 120, 121, 122, 130, 131, 132].forEach((id) => expect(findDef(id)).toBeDefined());
    SETTING_DEFS.forEach((d) => {
      expect(d.name.en.length).toBeGreaterThan(2);
      expect(d.name.de.length).toBeGreaterThan(2);
      expect(d.description.en.length).toBeGreaterThan(10);
      expect(d.description.de.length).toBeGreaterThan(10);
      expect(GROUP_ORDER).toContain(d.group);
    });
  });

  it('puts the axis settings in their axis group', () => {
    expect([100, 110, 120, 130].every((id) => findDef(id)?.group === 'x')).toBe(true);
    expect([102, 112, 122, 132].every((id) => findDef(id)?.group === 'z')).toBe(true);
    expect(findDef(20)?.group).toBe('limits');
    expect(findDef(27)?.group).toBe('homing');
    expect(findDef(32)?.group).toBe('spindle');
  });
});

describe('rows, grouping and readings', () => {
  it('builds sorted rows, ignores non-numeric keys and sends unknown settings to Other', () => {
    const rows = buildRows(RAW, words);
    expect(rows.map((r) => r.key)).toEqual(['$0', '$2', '$13', '$20', '$22', '$23', '$30', '$32', '$100', '$101', '$110', '$130', '$132', '$999']);
    const unknown = rows.find((r) => r.id === 999);
    expect(unknown?.group).toBe('other');
    expect(unknown?.def).toBeNull();
    expect(buildRows(null, words)).toEqual([]);
  });

  it('reads switches and axis masks', () => {
    expect(readValue(findDef(20) || null, '1', words)).toBe('On');
    expect(readValue(findDef(20) || null, '0', words)).toBe('Off');
    expect(readValue(findDef(2) || null, '5', words)).toBe('X, Z');
    expect(readValue(findDef(23) || null, '0', words)).toBe('None');
    expect(readValue(findDef(100) || null, '250', words)).toBeNull();
    expect(readValue(findDef(20) || null, 'x', words)).toBeNull();
    expect(readValue(null, '1', words)).toBeNull();
  });

  it('groups in display order and skips empty groups', () => {
    const groups = groupRows(buildRows(RAW, words));
    expect(groups.map((g) => g.id)).toEqual(['steppers', 'general', 'limits', 'homing', 'spindle', 'x', 'y', 'z', 'other']);
    expect(groups.find((g) => g.id === 'x')?.rows.map((r) => r.key)).toEqual(['$100', '$110', '$130']);
    expect(groupRows(buildRows({ $100: '1' }, words)).map((g) => g.id)).toEqual(['x']);
  });
});

describe('search', () => {
  const rows = buildRows(RAW, words);
  const keys = (query: string) => filterRows(rows, query).map((r) => r.key);

  it('keeps everything for an empty query', () => {
    expect(keys('')).toHaveLength(rows.length);
    expect(keys('   ')).toHaveLength(rows.length);
  });

  it('finds by $number and by bare number', () => {
    expect(keys('$100')).toEqual(['$100']);
    expect(keys('$130')).toEqual(['$130']);
    expect(keys('132')).toEqual(['$132']);
    expect(keys('$13')).toEqual(['$13', '$130', '$132']); // a prefix while typing
  });

  it('finds by name or description in either language', () => {
    expect(keys('soft limits')).toEqual(['$20', '$130', '$132']); // $130/$132 mention them too
    expect(keys('Software-Endlagen')).toEqual(['$20', '$130', '$132']);
    expect(keys('laser')).toEqual(['$30', '$32']); // $30 sits in the Spindle / laser group
    expect(keys('referenz')).toEqual(expect.arrayContaining(['$22', '$23']));
  });

  it('needs every word, ignores case and diacritics', () => {
    expect(keys('X STEPS')).toEqual(['$100']);
    expect(keys('x steps z')).toEqual([]);
    expect(keys('Beschleunigung')).toEqual([]);
    expect(keys('SCHRITTIMPULSDAUER')).toEqual(['$0']);
    expect(keys('Schrittimpuls')).toEqual(['$0']);
    expect(keys('teps')).toEqual([]); // words are matched from their start
  });

  it('finds by group name and by value', () => {
    expect(keys('x axis')).toEqual(['$100', '$110', '$130']);
    expect(keys('250.000')).toEqual(['$100', '$101']);
  });

  it('parses keys and language codes', () => {
    expect(parseKey('$100')).toBe(100);
    expect(parseKey('$N0')).toBeNaN();
    expect(parseKey('100')).toBeNaN();
    expect(languageOf('de-AT')).toBe('de');
    expect(languageOf('en')).toBe('en');
    expect(languageOf(undefined)).toBe('en');
  });
});
