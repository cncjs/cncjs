/* eslint-env jest */
import { buildProbeCommands } from '../probeCommands';

// These tests pin the generated G-code. The values are already in the units of the active parser
// mode (G21 mm / G20 inch); the generator must not convert anything.
const metric = {
  probeAxis: 'Z',
  probeCommand: 'G38.2',
  useTLO: false,
  probeDepth: 10,
  probeFeedrate: 20,
  touchPlateHeight: 19.5,
  retractionDistance: 4,
  wcs: 'G55'
};

const imperial = {
  ...metric,
  probeDepth: 0.3937,
  probeFeedrate: 0.7874,
  touchPlateHeight: 0.7677,
  retractionDistance: 0.1575
};

describe('buildProbeCommands', () => {
  test('WCS offset, metric (G21)', () => {
    expect(buildProbeCommands(metric)).toEqual([
      '; Z-Probe',
      'G91',
      'G38.2 Z-10 F20',
      'G90',
      '; Set the active WCS Z0',
      'G10 L20 P2 Z19.5',
      '; Retract from the touch plate',
      'G91',
      'G0 Z4',
      'G90'
    ]);
  });

  test('WCS offset, imperial (G20)', () => {
    expect(buildProbeCommands(imperial)).toEqual([
      '; Z-Probe',
      'G91',
      'G38.2 Z-0.3937 F0.7874',
      'G90',
      '; Set the active WCS Z0',
      'G10 L20 P2 Z0.7677',
      '; Retract from the touch plate',
      'G91',
      'G0 Z0.1575',
      'G90'
    ]);
  });

  test('tool length offset, metric (G21)', () => {
    expect(buildProbeCommands({ ...metric, useTLO: true })).toEqual([
      '; Cancel tool length offset',
      'G49',
      '; Z-Probe',
      'G91',
      'G38.2 Z-10 F20',
      'G90',
      '; A dwell time of one second',
      'G4 P1',
      '; Set tool length offset',
      'G43.1 Z[posz-19.5]',
      '; Retract from the touch plate',
      'G91',
      'G0 Z4',
      'G90'
    ]);
  });

  test('tool length offset, imperial (G20)', () => {
    expect(buildProbeCommands({ ...imperial, useTLO: true })).toEqual([
      '; Cancel tool length offset',
      'G49',
      '; Z-Probe',
      'G91',
      'G38.2 Z-0.3937 F0.7874',
      'G90',
      '; A dwell time of one second',
      'G4 P1',
      '; Set tool length offset',
      'G43.1 Z[posz-0.7677]',
      '; Retract from the touch plate',
      'G91',
      'G0 Z0.1575',
      'G90'
    ]);
  });

  test('away-from-workpiece commands keep the sign and use the + form for the tool length offset', () => {
    const lines = buildProbeCommands({ ...metric, probeAxis: 'X', probeCommand: 'G38.4', useTLO: true });
    expect(lines).toContain('G38.4 X10 F20');
    expect(lines).toContain('G43.1 X[posx+19.5]');
    expect(lines).toContain('G0 X4');
  });

  test('unknown WCS maps to P0', () => {
    expect(buildProbeCommands({ ...metric, wcs: 'G28' })).toContain('G10 L20 P0 Z19.5');
  });

  test.each([['G54', 1], ['G55', 2], ['G56', 3], ['G57', 4], ['G58', 5], ['G59', 6]])('%s maps to P%i', (wcs, p) => {
    expect(buildProbeCommands({ ...metric, wcs })).toContain(`G10 L20 P${p} Z19.5`);
  });
});
