/**
 * Jog envelope (B17.1): how far an axis may still move in one direction.
 *
 * Grbl does not fix the sign of machine space. Stock Grbl homes towards the positive end and keeps
 * machine space NEGATIVE ([-travel, 0]); other firmware (a $23 homing-direction mask, ports to STM32
 * boards) keeps it POSITIVE ([0, travel]). The sign is read from the reported machine position: after
 * homing the position sits at least the pull-off ($27) away from zero on the inside of the envelope.
 *
 * - position beyond +/- JOG_SIGN_TOLERANCE_MM: the sign of the position is the sign of the space
 * - position inside the tolerance (at the home switch, never homed): the sign is unknown, the room is a
 *   short, conservative JOG_UNKNOWN_ROOM_MM in both directions
 * - no envelope at all (neither homing `$22` nor soft limits `$20`, or no `$13x`): Infinity, the caller
 *   applies its own cap
 */
export type AxisSpace = 'negative' | 'positive' | 'unknown';

/** |MPos| up to this is too close to zero to tell the sign of machine space (mm). */
export const JOG_SIGN_TOLERANCE_MM = 0.3;
/** Room granted in either direction when the sign is unknown (mm). */
export const JOG_UNKNOWN_ROOM_MM = 3;
/** Kept away from the end of the travel so rounding never trips Grbl's soft limit (mm). */
export const JOG_LIMIT_MARGIN_MM = 0.1;

export interface AxisEnvelopeInput {
  /** Machine position in mm; null when unknown. */
  positionMm: number | null;
  /** `$130..$133` in mm; null/0 when unknown. */
  travelMm: number | null;
  /** True when Grbl has a defined envelope: homing (`$22`) or soft limits (`$20`) are on. */
  envelopeDefined: boolean;
}

export const axisSpace = (positionMm: number): AxisSpace => {
  if (positionMm > JOG_SIGN_TOLERANCE_MM) {
    return 'positive';
  }
  if (positionMm < -JOG_SIGN_TOLERANCE_MM) {
    return 'negative';
  }
  return 'unknown';
};

/**
 * Room left in `direction` (mm, never negative), including the safety margin.
 * Infinity when the machine has no usable envelope.
 */
export const jogRoom = (input: AxisEnvelopeInput, direction: 1 | -1): number => {
  const { positionMm, travelMm, envelopeDefined } = input;
  if (!envelopeDefined || travelMm === null || !(travelMm > 0)) {
    return Infinity;
  }
  if (positionMm === null || !Number.isFinite(positionMm)) {
    return Math.max(0, JOG_UNKNOWN_ROOM_MM - JOG_LIMIT_MARGIN_MM);
  }
  let room: number;
  switch (axisSpace(positionMm)) {
  case 'positive':
    room = direction > 0 ? travelMm - positionMm : positionMm;
    break;
  case 'negative':
    room = direction > 0 ? 0 - positionMm : positionMm + travelMm;
    break;
  default:
    room = direction > 0 ? JOG_UNKNOWN_ROOM_MM - positionMm : positionMm + JOG_UNKNOWN_ROOM_MM;
  }
  return Math.max(0, room - JOG_LIMIT_MARGIN_MM);
};
