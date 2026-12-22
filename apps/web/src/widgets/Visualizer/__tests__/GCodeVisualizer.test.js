/* eslint-env jest */
/* eslint-disable global-require */
const THREE = require('three');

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
    const colors = workpiece.geometry.getAttribute('color');
    const hexes = [];
    for (let i = 0; i < colors.count; ++i) {
      hexes.push(new THREE.Color(colors.getX(i), colors.getY(i), colors.getZ(i)).getHexString());
    }
    expect(hexes).toContain('ff0000');
    expect(hexes).not.toContain('008000'); // the previous palette is gone
    expect(colors.version).toBeGreaterThan(0); // flagged for upload
  });

  const colorHexes = (workpiece) => {
    const colors = workpiece.geometry.getAttribute('color');
    return Array.from({ length: colors.count }, (_, i) => (
      new THREE.Color(colors.getX(i), colors.getY(i), colors.getZ(i)).getHexString()
    ));
  };

  test('builds a BufferGeometry Line with a position and a color per vertex', () => {
    const visualizer = new GCodeVisualizer();
    visualizer.render('G0 X5 Y5\nG1 X10 Y0\nG1 X10 Y10');
    const workpiece = visualizer.group.children[0];
    const position = workpiece.geometry.getAttribute('position');

    expect(workpiece.isLine).toBe(true);
    expect(position.count).toBe(3);
    expect(Array.from(position.array)).toEqual([5, 5, 0, 10, 0, 0, 10, 10, 0]);
    expect(workpiece.geometry.getAttribute('color').count).toBe(3);
    expect(workpiece.material.vertexColors).toBe(true);
  });

  test('colors vertices by motion and tessellates arcs', () => {
    setToolpathColors({ rapid: '#00ff00', cut: '#ff0000', arc: '#0000ff', done: '#aaaaaa' });
    const visualizer = new GCodeVisualizer();
    visualizer.render('G0 X5 Y5\nG1 X10 Y5\nG2 X15 Y0 I0 J-5');
    const hexes = colorHexes(visualizer.group.children[0]);

    expect(hexes.slice(0, 2)).toEqual(['00ff00', 'ff0000']);
    expect(hexes.length).toBeGreaterThan(30); // the arc adds 31 points
    expect(hexes.slice(2).every(h => h === '0000ff')).toBe(true);
  });

  test('setFrameIndex grays out the completed path and restores it when going back', () => {
    setToolpathColors({ rapid: '#00ff00', cut: '#ff0000', arc: '#0000ff', done: '#aaaaaa' });
    const visualizer = new GCodeVisualizer();
    visualizer.render('G0 X5 Y5\nG1 X10 Y0\nG1 X10 Y10');
    const workpiece = visualizer.group.children[0];

    visualizer.setFrameIndex(1);
    // frames[i].vertexIndex counts the vertices up to and including line i
    expect(colorHexes(workpiece)).toEqual(['00ff00', 'aaaaaa', 'ff0000']);

    visualizer.setFrameIndex(2);
    expect(colorHexes(workpiece)).toEqual(['00ff00', 'aaaaaa', 'aaaaaa']);
    visualizer.setFrameIndex(1);
    expect(colorHexes(workpiece)).toEqual(['00ff00', 'aaaaaa', 'ff0000']);

    visualizer.setFrameIndex(0);
    expect(colorHexes(workpiece)).toEqual(['00ff00', 'ff0000', 'ff0000']);
  });

  test('refreshColors keeps the completed part gray', () => {
    setToolpathColors({ rapid: '#00ff00', cut: '#ff0000', arc: '#0000ff', done: '#aaaaaa' });
    const visualizer = new GCodeVisualizer();
    visualizer.render('G0 X5 Y5\nG1 X10 Y0\nG1 X10 Y10');
    visualizer.setFrameIndex(1);
    setToolpathColors({ rapid: '#00ff00', cut: '#ff0000', arc: '#0000ff', done: '#bbbbbb' });
    visualizer.refreshColors();

    expect(colorHexes(visualizer.group.children[0])).toEqual(['00ff00', 'bbbbbb', 'ff0000']);
  });

  test('setLineProgress colors whole lines before and part of the current line, and goes back', () => {
    setToolpathColors({ rapid: '#00ff00', cut: '#ff0000', arc: '#0000ff', done: '#aaaaaa' });
    const visualizer = new GCodeVisualizer();
    // vertices after each line: 0, 1, 2, 3
    visualizer.render('G21\nG0 X5 Y5\nG1 X10 Y0\nG1 X10 Y10');
    const workpiece = visualizer.group.children[0];

    visualizer.setLineProgress(3, 0);
    expect(colorHexes(workpiece)).toEqual(['aaaaaa', 'aaaaaa', 'ff0000']);
    visualizer.setLineProgress(3, 1);
    expect(colorHexes(workpiece)).toEqual(['aaaaaa', 'aaaaaa', 'aaaaaa']);
    visualizer.setLineProgress(2, 0.2);
    expect(colorHexes(workpiece)).toEqual(['aaaaaa', 'ff0000', 'ff0000']);
    visualizer.setLineProgress(0, 0);
    expect(colorHexes(workpiece)).toEqual(['00ff00', 'ff0000', 'ff0000']);
  });

  test('resetProgress un-colors everything, so the sender progress can be applied again', () => {
    setToolpathColors({ rapid: '#00ff00', cut: '#ff0000', arc: '#0000ff', done: '#aaaaaa' });
    const visualizer = new GCodeVisualizer();
    visualizer.render('G0 X5 Y5\nG1 X10 Y0\nG1 X10 Y10');
    const workpiece = visualizer.group.children[0];

    visualizer.setLineProgress(2, 1);
    visualizer.resetProgress();
    expect(colorHexes(workpiece)).toEqual(['00ff00', 'ff0000', 'ff0000']);
    visualizer.setFrameIndex(1);
    expect(colorHexes(workpiece)).toEqual(['00ff00', 'aaaaaa', 'ff0000']);
    visualizer.setLineProgress(0, 0);
    visualizer.resetProgress();
    visualizer.setFrameIndex(0);
    expect(colorHexes(workpiece)).toEqual(['00ff00', 'ff0000', 'ff0000']);
  });

  test('refreshColors does nothing without a toolpath', () => {
    const visualizer = new GCodeVisualizer();
    expect(() => visualizer.refreshColors()).not.toThrow();
  });
});
