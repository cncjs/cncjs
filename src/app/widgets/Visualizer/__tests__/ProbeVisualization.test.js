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
const heatmapMaterials = (viz) => {
  const found = [];
  viz.group.children.forEach((child) => {
    if (!child.userData || !child.userData.heatmap) {
      return;
    }
    let kind = 'surface';
    if (child.userData.heatmap.minFactor) {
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

describe('ProbeVisualization heat map opacity', () => {
  it('draws the heat map as before when no opacity is given', () => {
    const viz = new ProbeVisualization(probeData, config);
    const materials = heatmapMaterials(viz);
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
    viz.setHeatmapOpacity(0.2);
    heatmapMaterials(viz).forEach(({ kind, material }) => {
      const expected = { surface: 0.7 * 0.2, point: 0.9 * 0.2, label: 1.0 * 0.5 }[kind];
      expect(material.opacity).toBeCloseTo(expected);
      expect(material.transparent).toBe(true);
      expect(material.depthWrite).toBe(false); // the toolpath under the heat map is drawn, not hidden
    });
  });

  it('keeps the opacity when the probe data is redrawn, and clamps bad values', () => {
    const viz = new ProbeVisualization(probeData, { ...config, heatmapOpacity: 0.5 });
    viz.updateProbeData(probeData);
    const surface = heatmapMaterials(viz).find(m => m.kind === 'surface').material;
    expect(surface.opacity).toBeCloseTo(0.35);

    viz.setHeatmapOpacity(3);
    expect(viz.config.heatmapOpacity).toBe(1);
    viz.setHeatmapOpacity('not a number');
    expect(viz.config.heatmapOpacity).toBe(1);
    viz.setHeatmapOpacity(-1);
    expect(viz.config.heatmapOpacity).toBe(0);

    viz.config.heatmapOpacity = undefined; // a config without the setting draws the heat map as before
    viz.updateProbeData(probeData);
    expect(heatmapMaterials(viz).find(m => m.kind === 'surface').material.opacity).toBeCloseTo(0.7);
  });
});
