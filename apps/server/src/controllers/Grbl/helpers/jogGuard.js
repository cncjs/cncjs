import _ from 'lodash';
import {
  ENVELOPE_AXES, MM_PER_INCH, machinePositionMm, roomFrom, settingOf,
} from './jogEnvelope';

/** Moves shorter than this are not worth sending (mm). */
export const MIN_MOVE_MM = 0.001;

const JOG_LINE = /^\s*\$J=(.*)$/i;
const WORD = /([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g;

export const formatWord = (value) => {
  const text = Number(value.toFixed(5)).toString();
  return text === '-0' ? '0' : text;
};

const parseWords = (body) => {
  const words = [];
  const text = body.toUpperCase().replace(/\([^)]*\)/g, '').replace(/;.*$/, '');
  let match = WORD.exec(text);
  while (match) {
    words.push([match[1], Number(match[2])]);
    match = WORD.exec(text);
  }
  WORD.lastIndex = 0;
  return words;
};

const modalOf = (ctrl, key, fallback) => _.get(ctrl, ['runner', 'state', 'parserstate', 'modal', key]) || fallback;

// Work position in mm (absolute jogs without G53 are in work coordinates), or null when unknown.
const workPositionMm = (ctrl, axis) => {
  const mpos = machinePositionMm(ctrl, axis);
  const wpos = Number.parseFloat(_.get(ctrl, ['runner', 'state', 'status', 'wpos', axis]));
  const wco = Number.parseFloat(_.get(ctrl, ['runner', 'state', 'status', 'wco', axis]));
  const toMm = settingOf(ctrl, '$13') > 0 ? MM_PER_INCH : 1;
  if (Number.isFinite(wpos)) {
    return wpos * toMm;
  }
  if (mpos !== null && Number.isFinite(wco)) {
    return mpos - wco * toMm;
  }
  return null;
};

/**
 * The server-side envelope for every `$J=` line that reaches the machine, whoever built it (tablet, desktop,
 * keypad, console, macro): the move is scaled down (direction kept) so that no axis leaves its travel, or
 * the line is dropped when there is no room. Lines that already fit pass untouched.
 *
 * @returns {{line: string} | {drop: string}}
 */
export const guardJogLine = (ctrl, line) => {
  const match = JOG_LINE.exec(line);
  if (!match) {
    return { line };
  }
  const words = parseWords(match[1]);
  const codes = words.filter(([letter]) => letter === 'G').map(([, value]) => value);
  const absolute = codes.includes(90) || (!codes.includes(91) && modalOf(ctrl, 'distance', 'G90') === 'G90');
  const inches = codes.includes(20) || (!codes.includes(21) && modalOf(ctrl, 'units', 'G21') === 'G20');
  const machineCoordinates = codes.includes(53);
  const unit = inches ? MM_PER_INCH : 1;
  const feedWord = words.find(([letter]) => letter === 'F');

  const deltas = {};
  const unreadable = [];
  words.forEach(([letter, value]) => {
    const axis = letter.toLowerCase();
    if (!ENVELOPE_AXES.includes(axis)) {
      return;
    }
    if (!absolute) {
      deltas[axis] = value * unit;
      return;
    }
    const current = machineCoordinates ? machinePositionMm(ctrl, axis) : workPositionMm(ctrl, axis);
    if (current === null) {
      unreadable.push(axis);
    } else {
      deltas[axis] = value * unit - current;
    }
  });
  if (unreadable.length > 0) {
    return { drop: `position of ${unreadable.join(', ')} unknown` };
  }

  let scale = 1;
  Object.keys(deltas).forEach((axis) => {
    const delta = deltas[axis];
    if (Math.abs(delta) < MIN_MOVE_MM) {
      return;
    }
    const room = roomFrom(ctrl, axis, delta > 0 ? 1 : -1, machinePositionMm(ctrl, axis));
    scale = Math.min(scale, room / Math.abs(delta));
  });
  if (scale >= 1) {
    return { line };
  }
  const moving = Object.keys(deltas).filter((axis) => Math.abs(deltas[axis]) >= MIN_MOVE_MM);
  if (moving.every((axis) => Math.abs(deltas[axis]) * scale < MIN_MOVE_MM)) {
    return { drop: 'at the end of the travel' };
  }
  const axisWords = moving.map((axis) => `${axis.toUpperCase()}${formatWord(deltas[axis] * scale)}`);
  const feed = feedWord ? ` F${formatWord(feedWord[1] * unit)}` : '';
  return { line: `$J=G91 G21 ${axisWords.join(' ')}${feed}` };
};
