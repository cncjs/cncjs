/**
 * Static description table of the Grbl 1.1 settings `$0` to `$132` (Settings screen: list and editor), grouped,
 * in English and German, plus the pure helpers that group, format and search them. No React here.
 * Texts follow the Grbl 1.1 configuration wiki; the table is data, so it is not run through i18n extraction.
 */

export type Lang = 'en' | 'de';

export type GroupId = 'steppers' | 'general' | 'limits' | 'homing' | 'spindle' | 'x' | 'y' | 'z' | 'other';

/** `bool`: 0/1 switch. `mask`: bit mask of the axes X (1), Y (2), Z (4). `number`: plain number with a unit. */
export type ValueKind = 'bool' | 'mask' | 'number' | 'bits';

export interface SettingDef {
  /** The number after the `$`. */
  id: number;
  group: GroupId;
  kind: ValueKind;
  unit?: string;
  name: Record<Lang, string>;
  description: Record<Lang, string>;
}

export const GROUP_ORDER: readonly GroupId[] = ['steppers', 'general', 'limits', 'homing', 'spindle', 'x', 'y', 'z', 'other'];

export const GROUP_LABELS: Record<GroupId, Record<Lang, string>> = {
  steppers: { en: 'Steppers', de: 'Schrittmotoren' },
  general: { en: 'General', de: 'Allgemein' },
  limits: { en: 'Limits', de: 'Endlagen' },
  homing: { en: 'Homing', de: 'Referenzfahrt' },
  spindle: { en: 'Spindle / laser', de: 'Spindel / Laser' },
  x: { en: 'X axis', de: 'X-Achse' },
  y: { en: 'Y axis', de: 'Y-Achse' },
  z: { en: 'Z axis', de: 'Z-Achse' },
  other: { en: 'Other', de: 'Sonstige' },
};

const def = (
  id: number, group: GroupId, kind: ValueKind, unit: string | undefined,
  nameEn: string, nameDe: string, descEn: string, descDe: string,
): SettingDef => ({
  id, group, kind, unit, name: { en: nameEn, de: nameDe }, description: { en: descEn, de: descDe },
});

const AXES = [
  { id: 'x', en: 'X', de: 'X' },
  { id: 'y', en: 'Y', de: 'Y' },
  { id: 'z', en: 'Z', de: 'Z' },
] as const;

const axisDefs = (): SettingDef[] => AXES.flatMap((axis, index) => [
  def(100 + index, axis.id, 'number', 'steps/mm', `${axis.en} steps per mm`, `${axis.de} Schritte pro mm`,
    `Motor steps needed for 1 mm of travel on ${axis.en}.`, `Motorschritte für 1 mm Verfahrweg auf ${axis.de}.`),
  def(110 + index, axis.id, 'number', 'mm/min', `${axis.en} max rate`, `${axis.de} Maximalgeschwindigkeit`,
    `Fastest speed on ${axis.en}, also the limit for rapid moves.`, `Höchste Geschwindigkeit auf ${axis.de}, begrenzt auch Eilgänge.`),
  def(120 + index, axis.id, 'number', 'mm/s²', `${axis.en} acceleration`, `${axis.de} Beschleunigung`,
    `Acceleration and braking on ${axis.en}.`, `Beschleunigen und Bremsen auf ${axis.de}.`),
  def(130 + index, axis.id, 'number', 'mm', `${axis.en} max travel`, `${axis.de} maximaler Verfahrweg`,
    `Length of the ${axis.en} axis, used by soft limits.`, `Länge der ${axis.de}-Achse, wird von den Software-Endlagen verwendet.`),
]);

export const SETTING_DEFS: readonly SettingDef[] = [
  def(0, 'steppers', 'number', 'µs', 'Step pulse time', 'Schrittimpulsdauer',
    'Length of the step pulse sent to the drivers. At least 3 µs for most drivers.',
    'Länge des Schrittimpulses an die Treiber. Für die meisten Treiber mindestens 3 µs.'),
  def(1, 'steppers', 'number', 'ms', 'Step idle delay', 'Haltezeit der Motoren',
    'How long the motors stay powered after a move. 255 keeps them on all the time.',
    'Wie lange die Motoren nach einer Bewegung bestromt bleiben. 255 hält sie dauerhaft an.'),
  def(2, 'steppers', 'mask', undefined, 'Step port invert', 'Schrittsignal invertieren',
    'Inverts the step signal of the selected axes.', 'Invertiert das Schrittsignal der gewählten Achsen.'),
  def(3, 'steppers', 'mask', undefined, 'Direction port invert', 'Richtungssignal invertieren',
    'Inverts the direction of the selected axes.', 'Kehrt die Bewegungsrichtung der gewählten Achsen um.'),
  def(4, 'steppers', 'bool', undefined, 'Step enable invert', 'Motorfreigabe invertieren',
    'Inverts the enable signal of the drivers.', 'Invertiert das Freigabesignal der Treiber.'),
  def(5, 'limits', 'mask', undefined, 'Limit pins invert', 'Endschalter invertieren',
    'Inverts the limit switch inputs of the selected axes (normally closed switches).',
    'Invertiert die Endschalter-Eingänge der gewählten Achsen (Öffner).'),
  def(6, 'general', 'bool', undefined, 'Probe pin invert', 'Tastereingang invertieren',
    'Inverts the probe input.', 'Invertiert den Tastereingang.'),
  def(10, 'general', 'bits', undefined, 'Status report mask', 'Inhalt der Statusmeldung',
    'Selects what the status report contains (1: machine position, 2: buffer data).',
    'Legt fest, was die Statusmeldung enthält (1: Maschinenposition, 2: Pufferdaten).'),
  def(11, 'general', 'number', 'mm', 'Junction deviation', 'Eckenabweichung',
    'How fast the machine may pass a corner. Higher values are faster and rougher.',
    'Wie schnell die Maschine durch eine Ecke fährt. Höhere Werte sind schneller und ruppiger.'),
  def(12, 'general', 'number', 'mm', 'Arc tolerance', 'Bogentoleranz',
    'Maximum error when arcs are split into short lines.', 'Maximaler Fehler, wenn Bögen in kurze Strecken zerlegt werden.'),
  def(13, 'general', 'bool', undefined, 'Report in inches', 'Ausgabe in Zoll',
    'Positions and feed rates in status reports are in inches instead of millimetres.',
    'Positionen und Vorschübe in Statusmeldungen in Zoll statt Millimetern.'),
  def(20, 'limits', 'bool', undefined, 'Soft limits', 'Software-Endlagen',
    'Refuses moves that leave the travel area. Needs homing.', 'Lehnt Fahrten außerhalb des Verfahrbereichs ab. Benötigt Referenzfahrt.'),
  def(21, 'limits', 'bool', undefined, 'Hard limits', 'Hardware-Endlagen',
    'Raises an alarm when a limit switch is hit.', 'Löst einen Alarm aus, wenn ein Endschalter anspricht.'),
  def(22, 'homing', 'bool', undefined, 'Homing cycle', 'Referenzfahrt',
    'Enables the homing cycle ($H).', 'Aktiviert die Referenzfahrt ($H).'),
  def(23, 'homing', 'mask', undefined, 'Homing direction invert', 'Referenzrichtung umkehren',
    'Homes the selected axes towards the positive direction.', 'Referenziert die gewählten Achsen in positiver Richtung.'),
  def(24, 'homing', 'number', 'mm/min', 'Homing feed', 'Referenz-Feinfahrt',
    'Slow speed of the second approach that finds the switch precisely.', 'Langsame zweite Annäherung, die den Schalter genau findet.'),
  def(25, 'homing', 'number', 'mm/min', 'Homing seek', 'Referenz-Suchfahrt',
    'Fast speed of the first approach to the switch.', 'Schnelle erste Annäherung an den Schalter.'),
  def(26, 'homing', 'number', 'ms', 'Homing debounce', 'Referenz-Entprellzeit',
    'Wait time that ignores switch bounce.', 'Wartezeit, die das Prellen des Schalters ausblendet.'),
  def(27, 'homing', 'number', 'mm', 'Homing pull-off', 'Referenz-Abstand',
    'Distance the axes back off from the switch after homing.', 'Strecke, die sich die Achsen nach der Referenzfahrt vom Schalter lösen.'),
  def(30, 'spindle', 'number', 'RPM', 'Maximum spindle speed', 'Maximale Spindeldrehzahl',
    'Speed at full PWM output. Sets the S word scale.', 'Drehzahl bei vollem PWM-Ausgang. Legt den Maßstab des S-Worts fest.'),
  def(31, 'spindle', 'number', 'RPM', 'Minimum spindle speed', 'Minimale Spindeldrehzahl',
    'Speed at the lowest PWM output.', 'Drehzahl bei kleinstem PWM-Ausgang.'),
  def(32, 'spindle', 'bool', undefined, 'Laser mode', 'Lasermodus',
    'Keeps the laser on between moves of one line and switches it off on rapid moves.',
    'Hält den Laser innerhalb einer Zeile an und schaltet ihn bei Eilgängen aus.'),
  ...axisDefs(),
];

const DEFS_BY_ID = new Map<number, SettingDef>(SETTING_DEFS.map((d) => [d.id, d]));

export const findDef = (id: number): SettingDef | undefined => DEFS_BY_ID.get(id);

export interface SettingRow {
  id: number;
  /** `$100` */
  key: string;
  def: SettingDef | null;
  value: string;
  /** Short reading of the value: `On`/`Off` for switches, `X, Z` for axis masks; null when plain. */
  reading: string | null;
  group: GroupId;
}

export interface Reading {
  on: string;
  off: string;
  none: string;
}

/** The `$n` number of a raw key (`$100`, `$100=250` is not expected). NaN when it is not a setting key. */
export const parseKey = (key: string): number => (/^\$\d+$/.test(key) ? Number(key.slice(1)) : NaN);

const AXIS_BITS: ReadonlyArray<readonly [number, string]> = [[1, 'X'], [2, 'Y'], [4, 'Z']];

export const readValue = (settingDef: SettingDef | null, value: string, words: Reading): string | null => {
  if (!settingDef) {
    return null;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return null;
  }
  if (settingDef.kind === 'bool') {
    return n > 0 ? words.on : words.off;
  }
  if (settingDef.kind === 'mask') {
    const axes = AXIS_BITS.filter(([bit]) => (n & bit) !== 0).map(([, name]) => name);
    return axes.length > 0 ? axes.join(', ') : words.none;
  }
  return null;
};

/** One row per received setting, sorted by number. Settings missing from the table go to `other`. */
export const buildRows = (raw: Record<string, string> | null | undefined, words: Reading): SettingRow[] => {
  const rows: SettingRow[] = [];
  Object.keys(raw || {}).forEach((key) => {
    const id = parseKey(key);
    if (Number.isNaN(id)) {
      return;
    }
    const settingDef = findDef(id) || null;
    const value = String((raw as Record<string, string>)[key]);
    rows.push({
      id, key, def: settingDef, value, reading: readValue(settingDef, value, words), group: settingDef ? settingDef.group : 'other',
    });
  });
  return rows.sort((a, b) => a.id - b.id);
};

export interface SettingGroup {
  id: GroupId;
  rows: SettingRow[];
}

/** Rows in display order, grouped; empty groups are left out. */
export const groupRows = (rows: readonly SettingRow[]): SettingGroup[] => (
  GROUP_ORDER
    .map((id) => ({ id, rows: rows.filter((row) => row.group === id) }))
    .filter((group) => group.rows.length > 0)
);

const fold = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Words of a text as ` a b 250.000 ` (letters, digits and dots only), so a query word can match a word start. */
const tokens = (text: string): string => ` ${fold(text).replace(/[^a-z0-9.]+/g, ' ').trim()} `;

/** The searchable text of a row: key, number, names and descriptions in both languages, group, unit, value. */
export const rowHaystack = (row: SettingRow): string => {
  const parts: string[] = [row.key, String(row.id), row.value];
  if (row.def) {
    parts.push(row.def.name.en, row.def.name.de, row.def.description.en, row.def.description.de, GROUP_LABELS[row.def.group].en,
      GROUP_LABELS[row.def.group].de);
    if (row.def.unit) {
      parts.push(row.def.unit);
    }
  }
  return tokens(parts.join(' '));
};

/**
 * Filters rows by a search text: every query word must start a word somewhere in the row.
 * `$100`, `100` and `x steps` all work; `$10` also finds `$100` while typing; an empty query keeps everything.
 */
export const filterRows = (rows: readonly SettingRow[], query: string): SettingRow[] => {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [...rows];
  }
  return rows.filter((row) => {
    const haystack = rowHaystack(row);
    // `$100` matches the setting number (as a prefix while typing), other words match from the start of any word.
    return words.every((word) => (word.startsWith('$')
      ? row.key.startsWith(word)
      : tokens(word).trim().split(' ').every((part) => haystack.includes(` ${part}`))));
  });
};

export const languageOf = (code: string | undefined): Lang => (String(code || '').toLowerCase().startsWith('de') ? 'de' : 'en');

/** Allowed range of a setting's value as far as Grbl 1.1 defines it. `positive` means "greater than 0" (min is then ignored). */
export interface ValueLimits {
  min?: number;
  max?: number;
  positive?: boolean;
  integer?: boolean;
}

export const VALUE_LIMITS: Readonly<Record<number, ValueLimits>> = {
  0: { min: 3, max: 255, integer: true },
  1: { min: 0, max: 255, integer: true },
  2: { min: 0, max: 7, integer: true },
  3: { min: 0, max: 7, integer: true },
  4: { min: 0, max: 1, integer: true },
  5: { min: 0, max: 7, integer: true },
  6: { min: 0, max: 1, integer: true },
  // Grbl 1.1 defines bit 0 (machine position) and bit 1 (buffer data) only.
  10: { min: 0, max: 3, integer: true },
  11: { min: 0 },
  12: { positive: true },
  13: { min: 0, max: 1, integer: true },
  20: { min: 0, max: 1, integer: true },
  21: { min: 0, max: 1, integer: true },
  22: { min: 0, max: 1, integer: true },
  23: { min: 0, max: 7, integer: true },
  24: { positive: true },
  25: { positive: true },
  26: { min: 0, max: 255, integer: true },
  27: { min: 0 },
  30: { min: 0 },
  31: { min: 0 },
  32: { min: 0, max: 1, integer: true },
  ...Object.fromEntries([100, 101, 102, 110, 111, 112, 120, 121, 122, 130, 131, 132].map((id) => [id, { positive: true }])),
};

export type DangerLevel = 'confirm' | 'hint';

/** `off`: only when the new value is 0; `on`: only when it is not 0; `any`: every change. */
export type DangerWhen = 'off' | 'on' | 'any';

export interface DangerRule {
  id: number;
  when: DangerWhen;
  /** `confirm`: Save asks once more with this text. `hint`: the text is shown in the dialog, no extra step. */
  level: DangerLevel;
  text: Record<Lang, string>;
}

const MOTION_CHECK = {
  en: 'A wrong value here changes how far or how fast the machine moves. Check it against the machine before the next move.',
  de: 'Ein falscher Wert ändert, wie weit oder wie schnell sich die Maschine bewegt. Vor der nächsten Fahrt an der Maschine prüfen.',
};

const axisRules = (): DangerRule[] => [100, 101, 102, 110, 111, 112, 120, 121, 122].map((id) => ({
  id, when: 'any' as const, level: 'confirm' as const, text: MOTION_CHECK,
}));

/** Settings that can hurt the machine or the app when set wrong. The dialog asks for a second confirmation for `confirm` rules. */
export const DANGER_RULES: readonly DangerRule[] = [
  {
    id: 10, when: 'any', level: 'confirm',
    text: {
      en: 'This tablet reads positions and the machine state from the status report. A wrong mask can leave the position display empty or wrong. 1 (machine position) is the safe choice.',
      de: 'Dieses Tablet liest Positionen und Maschinenstatus aus der Statusmeldung. Eine falsche Maske kann die Positionsanzeige leeren oder verfälschen. 1 (Maschinenposition) ist die sichere Wahl.',
    },
  },
  {
    id: 13, when: 'any', level: 'hint',
    text: {
      en: 'Status reports change to inches. The tablet converts them, but other tools may not.',
      de: 'Statusmeldungen wechseln auf Zoll. Das Tablet rechnet um, andere Programme eventuell nicht.',
    },
  },
  {
    id: 3, when: 'any', level: 'hint',
    text: {
      en: 'Changing the direction moves an axis the other way round. Home the machine again before you use soft limits.',
      de: 'Eine geänderte Richtung lässt die Achse andersherum fahren. Vor Software-Endlagen die Maschine neu referenzieren.',
    },
  },
  {
    id: 20, when: 'off', level: 'confirm',
    text: {
      en: 'Without soft limits the machine can drive past the end of its travel and crash.',
      de: 'Ohne Software-Endlagen kann die Maschine über das Ende des Verfahrwegs hinausfahren und anschlagen.',
    },
  },
  {
    id: 20, when: 'on', level: 'hint',
    text: {
      en: 'Soft limits need a homing cycle and correct max travel ($130 to $132). Otherwise moves are refused.',
      de: 'Software-Endlagen brauchen eine Referenzfahrt und einen richtigen Verfahrweg ($130 bis $132). Sonst werden Fahrten abgelehnt.',
    },
  },
  {
    id: 21, when: 'off', level: 'confirm',
    text: {
      en: 'Without hard limits a limit switch no longer stops the machine.',
      de: 'Ohne Hardware-Endlagen stoppt ein Endschalter die Maschine nicht mehr.',
    },
  },
  {
    id: 21, when: 'on', level: 'hint',
    text: {
      en: 'Hard limits need working limit switches. A floating input raises alarms all the time.',
      de: 'Hardware-Endlagen brauchen funktionierende Endschalter. Ein offener Eingang löst dauernd Alarm aus.',
    },
  },
  {
    id: 22, when: 'off', level: 'confirm',
    text: {
      en: 'Without the homing cycle the machine position is not known after a restart. Soft limits stop working.',
      de: 'Ohne Referenzfahrt ist die Maschinenposition nach einem Neustart unbekannt. Software-Endlagen funktionieren dann nicht.',
    },
  },
  ...axisRules(),
  ...[130, 131, 132].map((id) => ({
    id,
    when: 'any' as const,
    level: 'hint' as const,
    text: {
      en: 'Soft limits use this value. A value that is too small blocks moves, one that is too big lets the machine crash.',
      de: 'Die Software-Endlagen nutzen diesen Wert. Zu klein blockiert Fahrten, zu groß lässt die Maschine anschlagen.',
    },
  })),
  {
    id: 32, when: 'any', level: 'confirm',
    text: {
      en: 'Laser mode changes how the spindle output works. A laser can switch on during moves. Remove eye protection only when it is safe.',
      de: 'Der Lasermodus ändert die Spindelausgabe. Ein Laser kann sich bei Fahrten einschalten. Auf Augenschutz und freien Arbeitsbereich achten.',
    },
  },
];
