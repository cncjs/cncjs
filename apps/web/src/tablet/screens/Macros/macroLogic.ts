/** Pure logic of the Macros screen (unit tested): motion detection, hints, grid columns, run availability. */

export interface MacroRecord {
  id: string;
  name: string;
  content: string;
}

/** Drops G-code comments: `(...)` blocks and `;` to end of line. */
const stripComments = (line: string): string => line.replace(/\([^)]*\)/g, ' ').replace(/;.*$/, '');

// G0, G1, G2, G3, G28(.x), G30(.x), G38.x with optional leading zeros ("G01"); never G10, G17, G30x like G300.
const MOTION_G = /(?<![A-Za-z0-9.])G\s*0*(0|1|2|3|28|30|38)(?:\.\d+)?(?!\d)/i;
// Grbl `$H` homing and `$J=` jog lines
const MOTION_DOLLAR = /^\s*\$(?:H|J=)/i;

/**
 * True when the macro moves the machine: G0/G1/G2/G3/G28/G30/G38, `$H`, `$J=`. Comments and
 * `%` assignment lines are ignored. Conservative on purpose: it only decides whether to ask first.
 */
export const hasMotionWords = (content: string): boolean => (
  String(content || '').split(/\r?\n/).some((raw) => {
    const line = raw.trim();
    if (line === '' || line.charAt(0) === '%') {
      return false;
    }
    const code = stripComments(line);
    return MOTION_DOLLAR.test(code) || MOTION_G.test(code);
  })
);

/** First non-empty, non-comment-only line, used as the tile hint. */
export const firstLine = (content: string): string => {
  const lines = String(content || '').split(/\r?\n/).map((l) => l.trim());
  const code = lines.find((l) => l !== '' && stripComments(l).trim() !== '');
  return code !== undefined ? code : (lines.find((l) => l !== '') || '');
};

/**
 * Tile columns: portrait 2, landscape 3 (4 when the area is wide). Never more columns than fit
 * with a 200 px minimum tile width, but always at least one.
 */
export const gridColumns = (orientation: 'portrait' | 'landscape', width: number): number => {
  let wanted = 2;
  if (orientation === 'landscape') {
    wanted = width >= 1000 ? 4 : 3;
  }
  if (!(width > 0)) {
    return wanted;
  }
  return Math.max(1, Math.min(wanted, Math.floor(width / 200)));
};

export type RunBlockReason = 'not-connected' | 'job-running' | 'not-ready';

export interface RunAvailabilityInput {
  isOpen: boolean;
  workflowState: string;
  /** Result of the desktop selector `canClickMacro(machine)`. */
  canClick: boolean;
}

/** Same rules as the desktop widget: `canClick` is its selector; the reason only explains a `false`. */
export const runAvailability = (input: RunAvailabilityInput): { allowed: boolean; reason: RunBlockReason | null } => {
  if (!input.isOpen) {
    return { allowed: false, reason: 'not-connected' };
  }
  if (input.workflowState === 'running') {
    return { allowed: false, reason: 'job-running' };
  }
  if (!input.canClick) {
    return { allowed: false, reason: 'not-ready' };
  }
  return { allowed: true, reason: null };
};

/** Message of a server callback error (`{ code, message }`), or a fallback. */
export const ackErrorMessage = (err: unknown, fallback: string): string => {
  if (typeof err === 'string' && err) {
    return err;
  }
  if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return fallback;
};

export type MacroAxis = 'x' | 'y' | 'z' | 'a';

export interface MacroTraits {
  /** Same decision as `hasMotionWords`: the macro moves the machine. */
  motion: boolean;
  /** Axes that motion lines name, in X Y Z A order. Empty without motion. */
  axes: MacroAxis[];
  /** The macro uses M3, M4 or M5. */
  spindle: boolean;
  /** Number of lines (for the sheet). */
  lines: number;
}

const AXIS_WORD = /(?<![A-Za-z])([XYZA])\s*(?=[-+.\d#[])/gi;
// G0-G3 stay modal: a following `X10 Y5` line moves too. G4, G10 and G92 never move, whatever axis words they carry.
const MODAL_MOTION = /(?<![A-Za-z0-9.])G\s*0*[0-3](?!\d|\.)/i;
const MODAL_CANCEL = /(?<![A-Za-z0-9.])G\s*0*80(?!\d)/i;
const NON_MOTION_G = /(?<![A-Za-z0-9.])G\s*0*(?:4|10|92)(?:\.\d+)?(?!\d)/i;
const SPINDLE_M = /(?<![A-Za-z0-9.])M\s*0*[345](?!\d|\.)/i;
const AXIS_ORDER: MacroAxis[] = ['x', 'y', 'z', 'a'];

/**
 * Facts derived from the macro text for the tile badges: motion, moved axes, spindle. Pure; comments and
 * `%` lines are ignored like in `hasMotionWords`. Axes come only from lines that move the machine
 * (a G0-G3 line, or a line after one that has axis words), never from G10/G92/G4 lines.
 */
export const macroTraits = (content: string): MacroTraits => {
  const text = String(content || '');
  const rawLines = text.replace(/\s+$/, '').split(/\r?\n/);
  const axes = new Set<MacroAxis>();
  let spindle = false;
  let modal = false;
  rawLines.forEach((raw) => {
    const line = raw.trim();
    if (line === '' || line.charAt(0) === '%') {
      return;
    }
    const code = stripComments(line);
    if (SPINDLE_M.test(code)) {
      spindle = true;
    }
    const explicit = hasMotionWords(code);
    if (MODAL_MOTION.test(code)) {
      modal = true;
    } else if (MODAL_CANCEL.test(code)) {
      modal = false;
    }
    if (!explicit && (!modal || NON_MOTION_G.test(code))) {
      return;
    }
    if (NON_MOTION_G.test(code) && !explicit) {
      return;
    }
    for (const m of code.matchAll(AXIS_WORD)) {
      axes.add(m[1].toLowerCase() as MacroAxis);
    }
  });
  const motion = hasMotionWords(text);
  return {
    motion,
    axes: motion ? AXIS_ORDER.filter((a) => axes.has(a)) : [],
    spindle,
    lines: text.trim() === '' ? 0 : rawLines.length,
  };
};

export type MacroInvalid = 'name' | 'content';

/** Same rules as the server (`name` and `content` not empty) and the desktop form (`required`); blanks count as empty. */
export const validateMacro = (
  name: string,
  content: string,
): { ok: true; name: string; content: string } | { ok: false; field: MacroInvalid } => {
  const trimmed = String(name || '').trim();
  if (trimmed === '') {
    return { ok: false, field: 'name' };
  }
  if (String(content || '').trim() === '') {
    return { ok: false, field: 'content' };
  }
  return { ok: true, name: trimmed, content: String(content) };
};

/** Replaces the selection `[start, end)` with `snippet` and returns the new text and the caret behind the snippet. Out-of-range or swapped positions are clamped. */
export const insertAtCaret = (value: string, start: number, end: number, snippet: string): { text: string; caret: number } => {
  const length = value.length;
  const from = Math.max(0, Math.min(start, end, length));
  const to = Math.min(length, Math.max(start, end, 0));
  return { text: value.slice(0, from) + snippet + value.slice(to), caret: from + snippet.length };
};

/** `feeder:status` as far as the check needs it (the shared store may not have received one yet). */
export interface FeederLike {
  queue: number;
  pending: boolean;
}

/** Macros run through the feeder: a non-empty queue or a line waiting for its `ok` means one is still running. */
export const isMacroRunning = (feeder: FeederLike | null | undefined): boolean => (
  !!feeder && (feeder.queue > 0 || feeder.pending)
);
