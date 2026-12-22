import { KIND_RAPID, type ToolpathData } from './toolpath';

/**
 * Time model of the G-code simulation (pure, typed arrays, no DOM).
 *
 * Every segment of the toolpath gets a move duration from its length and the feed in force on its source line.
 * Rapids use the Grbl rapid rates ($110..$112, mm/min per axis) when known, otherwise a default. Dwells (G4) add
 * time after the last move. Acceleration is ignored on purpose, so the total is a lower bound of the real time.
 */

/** Rapid rate used when the controller did not report $110..$112. */
export const DEFAULT_RAPID_RATE = 3000;
/** Cut feed used for a move before any F word (Grbl would raise an error; the simulation just keeps going). */
export const DEFAULT_FEED = 1000;

const MM_PER_INCH = 25.4;

/** Max rate per axis in mm/min (Grbl $110, $111, $112); a null axis falls back to the default rate. */
export interface RapidRates {
  x: number | null;
  y: number | null;
  z: number | null;
}

/** Reads $110..$112 from the raw Grbl settings; null when none of them is usable. */
export const rapidRatesFromSettings = (raw: Record<string, string> | null | undefined): RapidRates | null => {
  if (!raw) {
    return null;
  }
  const rate = (key: string): number | null => {
    const value = Number.parseFloat(raw[key]);
    return Number.isFinite(value) && value > 0 ? value : null;
  };
  const rates = { x: rate('$110'), y: rate('$111'), z: rate('$112') };
  return rates.x === null && rates.y === null && rates.z === null ? null : rates;
};

export interface TimeModel {
  /** Number of segments (same as the toolpath). */
  count: number;
  /** Seconds until each segment (and a dwell that follows it) is finished; ascending. */
  end: Float64Array;
  /** Seconds the move of each segment takes (without the dwell). */
  dur: Float64Array;
  /** Dwell before the first move, seconds. */
  lead: number;
  /** Seconds until each source line is finished (non-decreasing, one entry per line). */
  lineEnd: Float64Array;
  /** Mirrors `ToolpathData.frameEnds`. */
  frameEnds: Uint32Array;
  /** Total seconds. */
  total: number;
  /** The rapid rate is the default, not from the controller settings. */
  rapidAssumed: boolean;
  /** The program uses G93 (inverse time feed) somewhere. */
  inverseTime: boolean;
  /** The program uses G95 (feed per revolution), which is treated as units per minute. */
  perRevolution: boolean;
}

const COMMENT = /\([^)]*\)|;.*$/g;
const WORD = /([A-Za-z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g;

interface LineWords {
  /** G words of the line (numeric, e.g. 21, 93, 4). */
  g: number[];
  f: number | null;
  p: number | null;
}

const parseWords = (line: string): LineWords => {
  const words: LineWords = { g: [], f: null, p: null };
  const text = line.replace(COMMENT, ' ');
  WORD.lastIndex = 0;
  let match = WORD.exec(text);
  while (match) {
    const letter = match[1].toUpperCase();
    const value = Number.parseFloat(match[2]);
    if (letter === 'G') {
      words.g.push(value);
    } else if (letter === 'F') {
      words.f = value;
    } else if (letter === 'P') {
      words.p = value;
    }
    match = WORD.exec(text);
  }
  return words;
};

const axisMinutes = (delta: number, rate: number | null, fallback: number): number => (
  Math.abs(delta) / (rate && rate > 0 ? rate : fallback)
);

/**
 * Builds the cumulative time of a program. `lines` are the source lines the toolpath was built from
 * (`toolpath.frameEnds` maps them to segments).
 */
export const buildTimeModel = (toolpath: ToolpathData, lines: readonly string[], rapid: RapidRates | null): TimeModel => {
  const { count, segments, zs, kinds, frameEnds } = toolpath;
  const lineCount = frameEnds.length;
  const end = new Float64Array(count);
  const dur = new Float64Array(count);
  const lineEnd = new Float64Array(lineCount);
  const assumed = !rapid;

  // A rapid moves every axis at most at its own rate, so the slowest axis decides.
  const rapidSeconds = (dx: number, dy: number, dz: number): number => {
    if (!rapid) {
      return (Math.hypot(dx, dy, dz) / DEFAULT_RAPID_RATE) * 60;
    }
    return Math.max(
      axisMinutes(dx, rapid.x, DEFAULT_RAPID_RATE),
      axisMinutes(dy, rapid.y, DEFAULT_RAPID_RATE),
      axisMinutes(dz, rapid.z, DEFAULT_RAPID_RATE)
    ) * 60;
  };

  let inches = false;
  let inverse = false;
  let feed = 0; // as written in the program, in the current length unit
  let inverseTime = false;
  let perRevolution = false;
  let clock = 0;
  let lead = 0;
  let seg = 0;

  for (let line = 0; line < lineCount; ++line) {
    const words = parseWords(lines[line] || '');
    let dwell = 0;
    for (const g of words.g) {
      if (g === 20) {
        inches = true;
      } else if (g === 21) {
        inches = false;
      } else if (g === 93) {
        inverse = true;
        inverseTime = true;
      } else if (g === 94) {
        inverse = false;
      } else if (g === 95) {
        inverse = false;
        perRevolution = true;
      } else if (g === 4 && words.p !== null && words.p > 0) {
        dwell = words.p; // Grbl: seconds
      }
    }
    if (words.f !== null && words.f > 0) {
      feed = words.f;
    }
    const to = frameEnds[line];
    if (to > seg) {
      const mmPerMin = (feed > 0 ? feed : DEFAULT_FEED) * (inches ? MM_PER_INCH : 1);
      // G93: the F word is "moves per minute", so the whole block takes 60 / F seconds, shared by its cut pieces.
      let blockSeconds = 0;
      let cutLength = 0;
      if (inverse && feed > 0) {
        blockSeconds = 60 / feed;
        for (let i = seg; i < to; ++i) {
          if (kinds[i] !== KIND_RAPID) {
            cutLength += Math.hypot(segments[i * 4 + 2] - segments[i * 4], segments[i * 4 + 3] - segments[i * 4 + 1], zs[i * 2 + 1] - zs[i * 2]);
          }
        }
      }
      for (let i = seg; i < to; ++i) {
        const dx = segments[i * 4 + 2] - segments[i * 4];
        const dy = segments[i * 4 + 3] - segments[i * 4 + 1];
        const dz = zs[i * 2 + 1] - zs[i * 2];
        let seconds: number;
        if (kinds[i] === KIND_RAPID) {
          seconds = rapidSeconds(dx, dy, dz);
        } else if (inverse && feed > 0) {
          seconds = cutLength > 0 ? (blockSeconds * Math.hypot(dx, dy, dz)) / cutLength : 0;
        } else {
          seconds = (Math.hypot(dx, dy, dz) / mmPerMin) * 60;
        }
        dur[i] = seconds;
        clock += seconds;
        end[i] = clock;
      }
      seg = to;
    }
    if (dwell > 0) {
      clock += dwell;
      if (seg > 0) {
        end[seg - 1] = clock;
      } else {
        lead += dwell;
      }
    }
    lineEnd[line] = clock;
  }

  return {
    count, end, dur, lead, lineEnd, frameEnds, total: clock,
    rapidAssumed: assumed, inverseTime, perRevolution
  };
};

/** Index of the first element of `values[0..n)` that is greater than `t` (n when none): binary search. */
export const upperBound = (values: ArrayLike<number>, n: number, t: number): number => {
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid] > t) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return lo;
};

export interface SimSample {
  /** Time, clamped to 0..total. */
  time: number;
  /** Segment the tool is on (-1 when the program has no moves). */
  segment: number;
  /** 0..1 along that segment. */
  fraction: number;
  /** Segments that are completely finished (what the progress coloring shows). */
  done: number;
  x: number;
  y: number;
  z: number;
  /** 0-based source line being executed; -1 when the program has no lines. */
  line: number;
}

const EPS = 1e-9;

/** State of the simulation at `time` seconds: position (interpolated along the segment), colored share, line. */
export const sampleAt = (model: TimeModel, toolpath: ToolpathData, time: number): SimSample => {
  const t = Math.max(0, Math.min(model.total, Number.isFinite(time) ? time : 0));
  const lineCount = model.lineEnd.length;
  const lineIndex = lineCount === 0 ? -1 : Math.min(upperBound(model.lineEnd, lineCount, t), lineCount - 1);
  const { count } = model;
  if (count === 0) {
    return { time: t, segment: -1, fraction: 0, done: 0, x: 0, y: 0, z: 0, line: lineIndex };
  }
  const segment = Math.min(upperBound(model.end, count, t), count - 1);
  const start = segment === 0 ? model.lead : model.end[segment - 1];
  const fraction = model.dur[segment] > 0 ? Math.max(0, Math.min(1, (t - start) / model.dur[segment])) : 1;
  const { segments, zs } = toolpath;
  const x1 = segments[segment * 4];
  const y1 = segments[segment * 4 + 1];
  const x2 = segments[segment * 4 + 2];
  const y2 = segments[segment * 4 + 3];
  const z1 = zs[segment * 2];
  const z2 = zs[segment * 2 + 1];
  return {
    time: t,
    segment,
    fraction,
    done: segment + (fraction >= 1 && t >= start ? 1 : 0),
    x: x1 + (x2 - x1) * fraction,
    y: y1 + (y2 - y1) * fraction,
    z: z1 + (z2 - z1) * fraction,
    line: lineIndex
  };
};

/** Time at the end of the next line that takes time (a "step forward"); the total when there is none. */
export const nextLineTime = (model: TimeModel, time: number): number => {
  const n = model.lineEnd.length;
  const i = upperBound(model.lineEnd, n, time + EPS);
  return i < n ? model.lineEnd[i] : model.total;
};

/** Time at the start of the current line, or of the one before when already there (a "step back"); 0 at the start. */
export const previousLineTime = (model: TimeModel, time: number): number => {
  const n = model.lineEnd.length;
  // last line that ended before `time`
  const i = upperBound(model.lineEnd, n, time - EPS - 1e-12) - 1;
  return i >= 0 ? model.lineEnd[i] : 0;
};
