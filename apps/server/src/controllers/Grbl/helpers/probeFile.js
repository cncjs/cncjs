/**
 * Parses an autolevel probe file: one probe point per line, `x y z ...`.
 * Returns the probed positions and the Z range. Throws like the original on
 * unreadable data (never in practice: any text parses).
 */
export const parseProbeFile = (data) => {
  const lines = data.split('\n').filter(line => line.trim().length > 0);

  const probedPositions = [];
  let minZ = Infinity;
  let maxZ = -Infinity;

  lines.forEach(line => {
    const regex = /(-?\d*\.?\d+)?(\s+|$)/g;
    const matches = [...line.matchAll(regex)];
    const values = matches.map(match => (match[1] ? Number(match[1]) : undefined));
    const [x, y, z] = values;

    probedPositions.push({ x, y, z });
    minZ = Math.min(z, minZ);
    maxZ = Math.max(z, maxZ);
  });

  return { probedPositions, minZ, maxZ };
};

/**
 * Formats probed positions as probe file contents (`x y z a b c u v w`).
 */
export const formatProbeFile = (probedPositions) => {
  return probedPositions.map(({ x, y, z }) => {
    const a = 0, b = 0, c = 0;
    const u = 0, v = 0, w = 0;
    return `${x} ${y} ${z} ${a} ${b} ${c} ${u} ${v} ${w}`;
  }).join('\n');
};
