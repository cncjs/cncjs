/* eslint-env jest */
import * as THREE from 'three';
import GridLine from '../GridLine';
import CoordinateAxes from '../CoordinateAxes';

describe('GridLine', () => {
  it('builds one colored BufferGeometry line per grid line', () => {
    const group = new GridLine(-10, 10, 10, -10, 10, 10, '#ff0000', '#00ff00');
    expect(group.children).toHaveLength(6); // 3 horizontal + 3 vertical
    group.children.forEach((line) => {
      expect(line.geometry.getAttribute('position').count).toBe(2);
      expect(line.material.vertexColors).toBe(true);
    });
    const center = group.children[1].geometry.getAttribute('color'); // y = 0
    expect([center.getX(0), center.getY(0), center.getZ(0)]).toEqual([1, 0, 0]);
    const grid = group.children[0].geometry.getAttribute('color');
    expect([grid.getX(1), grid.getY(1), grid.getZ(1)]).toEqual([0, 1, 0]);
  });
});

describe('CoordinateAxes', () => {
  it('draws solid positive and dashed negative axes between the endpoints', () => {
    const group = new CoordinateAxes({ minX: -5, maxX: 10, minY: 0, maxY: 20, minZ: 0, maxZ: 0 });
    expect(group.children).toHaveLength(3);
    const [posX, negX, posY] = group.children;
    expect(Array.from(posX.geometry.getAttribute('position').array)).toEqual([0, 0, 0, 10, 0, 0]);
    expect(Array.from(negX.geometry.getAttribute('position').array)).toEqual([0, 0, 0, -5, 0, 0]);
    expect(posY.material).toBeInstanceOf(THREE.LineBasicMaterial);
    expect(negX.material).toBeInstanceOf(THREE.LineDashedMaterial);
    expect(negX.geometry.getAttribute('lineDistance').getX(1)).toBeCloseTo(5);
  });
});
