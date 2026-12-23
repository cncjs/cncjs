/* eslint-env jest */
import { buildProbeCommands, isPositiveProbeMove } from '../probeCommands';

const SETTINGS = {
  controllerType: 'Grbl',
  wcs: 'G55',
  probeAxis: 'Z',
  probeCommand: 'G38.2',
  isDirectionReversed: false,
  useTLO: false,
  probeDepth: 10,
  probeFeedrate: 20,
  touchPlateHeight: 12.5,
  retractionDistance: 4
};

const build = (changes) => buildProbeCommands({ ...SETTINGS, ...changes });

// The G-code of the widget before the direction switch was added
describe('without the direction switch the G-code is unchanged', () => {
  test('work coordinate system', () => {
    expect(build()).toEqual([
      '; Z-Probe',
      'G91',
      'G38.2 Z-10 F20',
      'G90',
      '; Set the active WCS Z0',
      'G10 L20 P2 Z12.5',
      '; Retract from the touch plate',
      'G91',
      'G0 Z4',
      'G90'
    ]);
  });

  test('tool length offset', () => {
    expect(build({ useTLO: true })).toEqual([
      '; Cancel tool length offset',
      'G49',
      '; Z-Probe',
      'G91',
      'G38.2 Z-10 F20',
      'G90',
      '; A dwell time of one second',
      'G4 P1',
      '; Set tool length offset',
      'G43.1 Z[posz-12.5]',
      '; Retract from the touch plate',
      'G91',
      'G0 Z4',
      'G90'
    ]);
  });

  test('probing away from the workpiece', () => {
    expect(build({ probeCommand: 'G38.4', probeAxis: 'X' })).toContain('G38.4 X10 F20');
    expect(build({ probeCommand: 'G38.5', useTLO: true })).toContain('G43.1 Z[posz+12.5]');
  });

  test('values as typed, including negative ones', () => {
    const lines = build({ probeAxis: 'X', probeDepth: '-10', touchPlateHeight: '-8.50', retractionDistance: '-4' });

    expect(lines).toContain('G38.2 X10 F20');
    expect(lines).toContain('G10 L20 P2 X-8.50');
    expect(lines).toContain('G0 X-4');
  });
});

describe('direction switch', () => {
  test('gives the same G-code as negative values', () => {
    const negative = { probeDepth: -10, touchPlateHeight: -12.5, retractionDistance: -4 };

    ['X', 'Y', 'Z'].forEach(probeAxis => {
      ['G38.2', 'G38.3', 'G38.4', 'G38.5'].forEach(probeCommand => {
        expect(build({ probeAxis, probeCommand, isDirectionReversed: true }))
          .toEqual(build({ probeAxis, probeCommand, ...negative }));
      });
    });
  });

  test('keeps the tool length offset expression valid', () => {
    expect(build({ useTLO: true, isDirectionReversed: true })).toContain('G43.1 Z[posz-(-12.5)]');
  });

  test.each([
    ['G38.2', false, false],
    ['G38.2', true, true],
    ['G38.4', false, true],
    ['G38.4', true, false]
  ])('%s with reversed=%s moves in the positive direction: %s', (probeCommand, isReversed, expected) => {
    expect(isPositiveProbeMove(probeCommand, isReversed)).toBe(expected);
  });
});

test('Marlin sets the work position with G92', () => {
  const lines = build({ controllerType: 'Marlin' });

  expect(lines).toContain('G92 Z12.5');
  expect(lines.join('\n')).not.toContain('G10');
});
