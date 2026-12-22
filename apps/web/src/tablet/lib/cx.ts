type ClassValue = string | false | null | undefined | Record<string, boolean | undefined>;

/** Minimal class-name joiner (strings and `{ name: condition }` maps), so no typings package is needed. */
const cx = (...values: ClassValue[]): string => {
  const out: string[] = [];
  values.forEach((value) => {
    if (!value) {
      return;
    }
    if (typeof value === 'string') {
      out.push(value);
      return;
    }
    Object.keys(value).forEach((name) => {
      if (value[name]) {
        out.push(name);
      }
    });
  });
  return out.join(' ');
};

export default cx;
