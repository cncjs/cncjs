import { ensureArray } from 'ensure-type';

/**
 * Seconds to wait after the spindle is turned back on (or its speed or direction changed) before
 * a paused program resumes, unless `.cncrc` sets `state.controller.spindleSpinUpDelay`.
 */
export const DEFAULT_SPINDLE_SPIN_UP_DELAY = 5;

const SPINDLE_MODES = ['M3', 'M4', 'M5'];
const COOLANT_MODES = ['M7', 'M8'];

/**
 * @brief Reads the spindle spin-up delay from a configuration value.
 * @param value - the configured delay in seconds (number or numeric string), or undefined when not configured
 * @return the delay in seconds, or DEFAULT_SPINDLE_SPIN_UP_DELAY when the value is missing, negative or not a number
 */
export const getSpindleSpinUpDelay = (value) => {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return DEFAULT_SPINDLE_SPIN_UP_DELAY;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return DEFAULT_SPINDLE_SPIN_UP_DELAY;
  }
  const delay = Number(value);
  return (Number.isFinite(delay) && delay >= 0) ? delay : DEFAULT_SPINDLE_SPIN_UP_DELAY;
};

/**
 * @brief Extracts the spindle and coolant state from a controller's parser state.
 * @param parserstate - the parser state, e.g. { modal: { spindle: 'M3', coolant: ['M7', 'M8'] }, spindle: '12000.' }
 * @return { spindle, speed, coolant } with spindle 'M3', 'M4' or 'M5', speed a number or null when unknown, and coolant a sorted list of the active coolant modes ('M7', 'M8'); null when the parser state has no spindle mode
 */
export const toSpindleState = (parserstate) => {
  const modal = parserstate && parserstate.modal;
  if (!modal || !SPINDLE_MODES.includes(modal.spindle)) {
    return null;
  }
  const rawSpeed = parserstate.spindle;
  const speed = (rawSpeed === undefined || rawSpeed === null || String(rawSpeed).trim() === '')
    ? null
    : Number(rawSpeed);
  return {
    spindle: modal.spindle,
    speed: Number.isFinite(speed) ? speed : null,
    coolant: ensureArray(modal.coolant).filter(mode => COOLANT_MODES.includes(mode)).sort(),
  };
};

/**
 * @brief Checks whether a spindle state has the spindle turned on.
 * @param state - a spindle state from toSpindleState
 * @return true when the spindle mode is M3 or M4
 */
export const isSpindleOn = (state) => Boolean(state) && (state.spindle === 'M3' || state.spindle === 'M4');

/**
 * @brief Builds the G-code that brings the spindle and coolant back to the state a paused program left them in.
 * @param snapshot - the program's spindle state at the pause, from toSpindleState
 * @param current - the controller's spindle state now, from toSpindleState, or null when unknown (then the whole snapshot is restored)
 * @param spinUpDelay - seconds to dwell after the spindle is turned on or its speed or direction changed
 * @return the lines to send before resuming, in order; empty when nothing needs to be restored
 */
export const getSpindleRestoreCommands = (snapshot, current, spinUpDelay = DEFAULT_SPINDLE_SPIN_UP_DELAY) => {
  if (!snapshot) {
    return [];
  }

  const lines = [];

  // Spindle: the program's direction and speed win over anything set during the pause
  const speedChanged = (snapshot.speed !== null) && (!current || current.speed !== snapshot.speed);
  const spindleChanged = !current || (current.spindle !== snapshot.spindle) || speedChanged;
  if (spindleChanged) {
    lines.push((snapshot.speed !== null) ? `${snapshot.spindle} S${snapshot.speed}` : snapshot.spindle);
  }

  // Coolant: M9 turns both off, so it is needed whenever a coolant that is on must go off
  const coolant = snapshot.coolant;
  const currentCoolant = current ? current.coolant : null;
  const coolantChanged = !currentCoolant || (coolant.join() !== currentCoolant.join());
  if (coolantChanged) {
    const mustTurnOff = !currentCoolant || currentCoolant.some(mode => !coolant.includes(mode));
    if (mustTurnOff) {
      lines.push('M9');
    }
    coolant
      .filter(mode => mustTurnOff || !currentCoolant.includes(mode))
      .forEach(mode => lines.push(mode));
  }

  // Let the spindle reach its speed before the program cuts again
  if (spindleChanged && isSpindleOn(snapshot) && spinUpDelay > 0) {
    lines.push(`G4 P${spinUpDelay}`);
  }

  return lines;
};

/**
 * @brief Checks whether G-code contains a spindle command (M3, M4 or M5), ignoring comments.
 * @param data - one or more G-code lines
 * @return true when a line has an M3, M4 or M5 word
 */
export const hasSpindleCommand = (data) => {
  if (typeof data !== 'string') {
    return false;
  }
  return data.split(/\r?\n/).some(text => {
    const line = text
      .replace(/\([^)]*\)/g, '') // ( comment )
      .replace(/;.*$/, '') // ; comment
      .toUpperCase()
      .replace(/\s+/g, '');
    return /(?:^|[^A-Z])M0*[345](?![0-9.])/.test(line);
  });
};
