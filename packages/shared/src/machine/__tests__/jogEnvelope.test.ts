import {
  axisSpace, jogRoom, JOG_LIMIT_MARGIN_MM, JOG_UNKNOWN_ROOM_MM,
} from '../jogEnvelope';

const input = (positionMm: number | null, travelMm: number | null = 1500, envelopeDefined = true) => ({
  positionMm, travelMm, envelopeDefined,
});

describe('axisSpace', () => {
  it('reads the sign of machine space from the position', () => {
    expect(axisSpace(37.59)).toBe('positive');
    expect(axisSpace(-37.59)).toBe('negative');
    expect(axisSpace(0)).toBe('unknown');
    expect(axisSpace(0.3)).toBe('unknown');
    expect(axisSpace(-0.3)).toBe('unknown');
  });
});

describe('jogRoom', () => {
  it('positive space (the reported machine: MPos Y 37.59, $131=1500)', () => {
    expect(jogRoom(input(37.59), -1)).toBeCloseTo(37.59 - JOG_LIMIT_MARGIN_MM, 6);
    expect(jogRoom(input(37.59), 1)).toBeCloseTo(1500 - 37.59 - JOG_LIMIT_MARGIN_MM, 6);
  });

  it('positive space, Z at 2.537 with $132=300', () => {
    expect(jogRoom(input(2.537, 300), -1)).toBeCloseTo(2.437, 6);
    expect(jogRoom(input(2.537, 300), 1)).toBeCloseTo(297.363, 6);
  });

  it('negative space (stock Grbl)', () => {
    expect(jogRoom(input(-50, 200), 1)).toBeCloseTo(49.9, 6);
    expect(jogRoom(input(-50, 200), -1)).toBeCloseTo(149.9, 6);
  });

  it('unknown sign: a short distance in either direction', () => {
    expect(jogRoom(input(0), 1)).toBeCloseTo(JOG_UNKNOWN_ROOM_MM - JOG_LIMIT_MARGIN_MM, 6);
    expect(jogRoom(input(0), -1)).toBeCloseTo(JOG_UNKNOWN_ROOM_MM - JOG_LIMIT_MARGIN_MM, 6);
    expect(jogRoom(input(null), 1)).toBeCloseTo(JOG_UNKNOWN_ROOM_MM - JOG_LIMIT_MARGIN_MM, 6);
  });

  it('never negative, also outside the travel', () => {
    expect(jogRoom(input(1600), 1)).toBe(0);
    expect(jogRoom(input(-1600), -1)).toBe(0);
    expect(jogRoom(input(0.05, 1500), -1)).toBeGreaterThanOrEqual(0);
  });

  it('no envelope (no homing, no soft limits, or no travel): Infinity', () => {
    expect(jogRoom(input(37.59, 1500, false), -1)).toBe(Infinity);
    expect(jogRoom(input(37.59, null), -1)).toBe(Infinity);
    expect(jogRoom(input(37.59, 0), -1)).toBe(Infinity);
  });
});
