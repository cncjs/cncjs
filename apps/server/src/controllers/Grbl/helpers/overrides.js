// Grbl v1.1 realtime override bytes.
//
// Each table maps the `value` argument of the override commands to the byte
// that is written to the port. Unknown values map to `undefined` (nothing is
// written).

// Feed override: 0 = 100%, +-10 = coarse, +-1 = fine
export const FEED_OVERRIDE_BYTES = {
  '0': '\x90',
  '10': '\x91',
  '-10': '\x92',
  '1': '\x93',
  '-1': '\x94',
};

// Spindle speed override: 0 = 100%, +-10 = coarse, +-1 = fine
export const SPINDLE_OVERRIDE_BYTES = {
  '0': '\x99',
  '10': '\x9a',
  '-10': '\x9b',
  '1': '\x9c',
  '-1': '\x9d',
};

// Rapid override: 0 and 100 = 100%, 50 = 50%, 25 = 25%
export const RAPID_OVERRIDE_BYTES = {
  '0': '\x95',
  '100': '\x95',
  '50': '\x96',
  '25': '\x97',
};

// The original handlers compared with `===` against numbers, so strings such
// as '10' must not match. Only look up real numbers.
export const lookupOverride = (table, value) => (
  typeof value === 'number' ? table[String(value)] : undefined
);
