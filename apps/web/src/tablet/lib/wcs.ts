/**
 * Pure rules of the work coordinate system (WCS) switch: the six systems, the `$#` offset lines and when
 * switching is allowed. No React and no socket here, so all of it is unit tested.
 */
import { getAvailability, type MachineGate } from '../screens/Jog/jogLogic';

export const WCS_NAMES = ['G54', 'G55', 'G56', 'G57', 'G58', 'G59'] as const;
export type WcsName = typeof WCS_NAMES[number];

export interface WcsOffset {
  x: number;
  y: number;
  z: number;
}

export type WcsOffsets = Partial<Record<WcsName, WcsOffset>>;

const OFFSET_LINE = /^\[(G5[4-9]):([^\]]*)\]$/;

/** `[G55:10.000,20.000,-5.000]` from `$#`; null for every other line (G28, G92, TLO, PRB, ok, ...). */
export const parseOffsetLine = (line: string): { wcs: WcsName; offset: WcsOffset } | null => {
  const match = OFFSET_LINE.exec(String(line).trim());
  if (!match) {
    return null;
  }
  const [x, y, z] = match[2].split(',').map((part) => Number(part));
  if (![x, y, z].every(Number.isFinite)) {
    return null;
  }
  return { wcs: match[1] as WcsName, offset: { x, y, z } };
};

export const isWcsName = (value: string): value is WcsName => (WCS_NAMES as readonly string[]).includes(value);

/** Switching changes the parser state only: Idle, no program running or paused, Grbl. Same gate as zeroing. */
export const canSwitchWcs = (gate: MachineGate): boolean => getAvailability(gate).canAct;

/** The G-code word that selects a system; null for anything else so nothing odd can reach the controller. */
export const buildWcsCommand = (wcs: string): string | null => (isWcsName(wcs) ? wcs : null);

/** Fixed three decimals as Grbl reports them (`-0.000` shows as `0.000`). */
export const formatOffset = (value: number): string => {
  const text = value.toFixed(3);
  return text === '-0.000' ? '0.000' : text;
};
