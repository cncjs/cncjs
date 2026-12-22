/* eslint-env jest */
// TextSprite draws its label on a canvas; a minimal 2D context is enough here.
global.document = global.document || {
  createElement: () => ({
    getContext: () => ({
      measureText: (text) => ({ width: String(text).length * 10 }),
      fillText: () => {},
    }),
  }),
  documentElement: { getAttribute: () => null },
};

global.window = global.window || { devicePixelRatio: 1 };

const ProbeVisualization = require('../ProbeVisualization').default;

const probeData = [
  { x: 0, y: 0, z: 0 },
  { x: 10, y: 0, z: 0.02 },
  { x: 0, y: 10, z: 0.01 },
  { x: 10, y: 10, z: 0.03 },
];
const config = { startX: 0, startY: 0, endX: 10, endY: 10, stepX: 10, stepY: 10 };

// The surface mesh, the probe point spheres and the height labels, as [{ kind, material }]
const heightmapMaterials = (viz) => {
  const found = [];
  viz.group.children.forEach((child) => {
    if (!child.userData || !child.userData.heightmap) {
      return;
    }
    let kind = 'surface';
    if (child.userData.heightmap.minFactor) {
      kind = 'label';
    } else if (child.geometry && child.geometry.type === 'SphereGeometry') {
      kind = 'point';
    }
    child.traverse((o) => {
      if (o.material) {
        found.push({ kind, material: o.material });
      }
    });
  });
  return found;
};

describe('ProbeVisualization heightmap opacity', () => {
  it('draws the heightmap as before when no opacity is given', () => {
    const viz = new ProbeVisualization(probeData, config);
    const materials = heightmapMaterials(viz);
    const of = (kind) => materials.filter(m => m.kind === kind).map(m => m.material);

    expect(of('surface')).toHaveLength(1);
    expect(of('point')).toHaveLength(4);
    expect(of('label')).toHaveLength(4);
    expect(of('surface')[0].opacity).toBeCloseTo(0.7);
    expect(of('surface')[0].depthWrite).toBe(true);
    of('point').forEach((m) => {
      expect(m.opacity).toBeCloseTo(0.9);
      expect(m.transparent).toBe(false);
    });
    of('label').forEach((m) => expect(m.opacity).toBeCloseTo(1.0));
  });

  it('makes the surface and points see-through and keeps the height labels readable', () => {
    const viz = new ProbeVisualization(probeData, config);
    viz.setHeightmapOpacity(0.2);
    heightmapMaterials(viz).forEach(({ kind, material }) => {
      const expected = { surface: 0.7 * 0.2, point: 0.9 * 0.2, label: 1.0 * 0.5 }[kind];
      expect(material.opacity).toBeCloseTo(expected);
      expect(material.transparent).toBe(true);
      expect(material.depthWrite).toBe(false); // the toolpath under the heightmap is drawn, not hidden
    });
  });

  it('keeps the opacity when the probe data is redrawn, and clamps bad values', () => {
    const viz = new ProbeVisualization(probeData, { ...config, heightmapOpacity: 0.5 });
    viz.updateProbeData(probeData);
    const surface = heightmapMaterials(viz).find(m => m.kind === 'surface').material;
    expect(surface.opacity).toBeCloseTo(0.35);

    viz.setHeightmapOpacity(3);
    expect(viz.config.heightmapOpacity).toBe(1);
    viz.setHeightmapOpacity('not a number');
    expect(viz.config.heightmapOpacity).toBe(1);
    viz.setHeightmapOpacity(-1);
    expect(viz.config.heightmapOpacity).toBe(0);

    viz.config.heightmapOpacity = undefined; // a config without the setting draws the heightmap as before
    viz.updateProbeData(probeData);
    expect(heightmapMaterials(viz).find(m => m.kind === 'surface').material.opacity).toBeCloseTo(0.7);
  });

  it('creates a surface only when the probe data contains a complete cell', () => {
    const sparse = [
      ...probeData.slice(0, 3),
      { x: 20, y: 0, z: 0.04 },
    ];
    const viz = new ProbeVisualization(sparse, config);
    expect(viz.surface).toBeNull();
    expect(heightmapMaterials(viz).filter(m => m.kind === 'point')).toHaveLength(4);

    viz.setHeightmapOpacity(0.2);
    viz.updateProbeData([...sparse, probeData[3]]);
    expect(viz.surface.material.opacity).toBeCloseTo(0.14);

    viz.updateProbeData([]);
    expect(viz.surface).toBeNull();
    expect(heightmapMaterials(viz)).toHaveLength(0);
  });
});
