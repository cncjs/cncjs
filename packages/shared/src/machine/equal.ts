/** Structural equality for plain JSON-like values (objects, arrays, primitives). */
export const isEqual = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) {
    return false;
  }
  return ka.every((k) => (
    Object.prototype.hasOwnProperty.call(b, k) &&
    isEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
  ));
};

/** Returns `prev` when it is structurally equal to `next`, so references stay stable. */
export const reuse = <T>(prev: T, next: T): T => (isEqual(prev, next) ? prev : next);

/**
 * Returns `next` with every sub-tree that is structurally equal to the same place in `prev`
 * replaced by the `prev` reference. Keeps selectors/`connectMachine` quiet when a whole state
 * arrives from the server (`machine:state`) and only a few fields changed.
 */
export const shareStructure = <T>(prev: T, next: T): T => {
  if (Object.is(prev, next)) {
    return prev;
  }
  if (typeof prev !== 'object' || typeof next !== 'object' || prev === null || next === null) {
    return next;
  }
  if (Array.isArray(prev) !== Array.isArray(next)) {
    return next;
  }
  if (isEqual(prev, next)) {
    return prev;
  }
  if (Array.isArray(next)) {
    return (next as unknown[]).map((item, i) => shareStructure((prev as unknown[])[i], item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  Object.keys(next as Record<string, unknown>).forEach((key) => {
    out[key] = shareStructure((prev as Record<string, unknown>)[key], (next as Record<string, unknown>)[key]);
  });
  return out as T;
};
