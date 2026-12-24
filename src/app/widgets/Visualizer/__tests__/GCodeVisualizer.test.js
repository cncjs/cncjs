/* eslint-env jest */
/* eslint-disable global-require */
describe('GCodeVisualizer theme refresh', () => {
  let GCodeVisualizer;
  let setToolpathColors;

  beforeAll(() => {
    global.document = { documentElement: { getAttribute: () => null } };
    ({ default: GCodeVisualizer, setToolpathColors } = require('../GCodeVisualizer'));
  });

  afterAll(() => {
    delete global.document;
  });

  test('refreshColors updates the material tint along with the vertex colors', () => {
    const visualizer = new GCodeVisualizer();
    visualizer.render('G0 X5 Y5\nG1 X10 Y0\nG1 X10 Y10');
    const workpiece = visualizer.group.children[0];

    setToolpathColors({ rapid: '#00ff00', cut: '#ff0000', arc: '#0000ff', done: '#aaaaaa' });
    visualizer.refreshColors();

    expect(workpiece.material.color.getHexString()).toBe('aaaaaa');
    expect(workpiece.geometry.colors.some(c => c.getHexString() === 'ff0000')).toBe(true);
    expect(workpiece.geometry.colorsNeedUpdate).toBe(true);
  });

  test.each([
    ['G17 G2 X10 Y0 Z3 I5 J0', 'z', 3],
    ['G18 G3 X10 Y-3 Z0 I5 K0', 'y', -3],
    ['G19 G2 X3 Y10 Z0 J5 K0', 'x', 3]
  ])('interpolates the helical axis through the endpoint of %s', (code, axis, target) => {
    const visualizer = new GCodeVisualizer();
    const { vertices } = visualizer.render(code).children[0].geometry;

    expect(vertices[0][axis]).toBeCloseTo(0);
    expect(vertices[(vertices.length - 1) / 2][axis]).toBeCloseTo(target / 2);
    expect(vertices[vertices.length - 1][axis]).toBeCloseTo(target);
  });

  test('refreshColors does nothing without a toolpath', () => {
    const visualizer = new GCodeVisualizer();
    expect(() => visualizer.refreshColors()).not.toThrow();
  });
});
