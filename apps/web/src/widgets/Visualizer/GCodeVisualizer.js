import Toolpath from 'gcode-toolpath';
import * as THREE from 'three';
import 'app/lib/three/color-management';
import log from 'app/lib/log';
import { getScenePalette } from './scene-theme';

const initialPalette = getScenePalette();
const defaultColor = new THREE.Color(initialPalette.done);
const motionColor = {
  'G0': new THREE.Color(initialPalette.rapid),
  'G1': new THREE.Color(initialPalette.cut),
  'G2': new THREE.Color(initialPalette.arc),
  'G3': new THREE.Color(initialPalette.arc)
};

// Every vertex stores the index of its color (one byte) instead of a Color object, so the
// color buffer can be rebuilt from the palette without reloading the G-code.
const KIND_DEFAULT = 0;
const KIND_BY_MOTION = { 'G0': 1, 'G1': 2, 'G2': 3, 'G3': 4 };
const kindColor = [defaultColor, motionColor.G0, motionColor.G1, motionColor.G2, motionColor.G3];

// Writes the colors of the vertices [from, to) into `colors` (r, g, b floats per vertex).
// `doneUntil` marks the vertices before it as already run.
const fillColors = (colors, kinds, from, to, doneUntil) => {
  for (let i = from; i < to; ++i) {
    const { r, g, b } = (i < doneUntil) ? defaultColor : kindColor[kinds[i]];
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
};

// Recolor in place: the vertex colors are rebuilt from these shared Color objects
// (see GCodeVisualizer.refreshColors), so the toolpath follows the palette without reloading the G-code.
export const setToolpathColors = ({ rapid, cut, arc, done }) => {
  motionColor.G0.set(rapid);
  motionColor.G1.set(cut);
  motionColor.G2.set(arc);
  motionColor.G3.set(arc);
  defaultColor.set(done);
};

class GCodeVisualizer {
  constructor() {
    this.group = new THREE.Object3D();

    // Master data of the toolpath: xyz per vertex plus the color kind of every vertex.
    // Pre-sized typed arrays that double when full (programs can have 100k+ vertices).
    this.vertexCount = 0;
    this.positions = new Float32Array(3 * 4096);
    this.kinds = new Uint8Array(4096);

    // Example
    // [
    //   {
    //     code: 'G1 X1',
    //     vertexIndex: 2
    //   }
    // ]
    this.frames = []; // Example
    this.frameIndex = 0;
    // Vertices before this index are drawn as done. The sender progress (setFrameIndex) and the simulation
    // (setLineProgress) both move it.
    this.doneVertex = 0;

    return this;
  }

  addVertex(x, y, z, kind) {
    if (this.vertexCount === this.kinds.length) {
      const positions = new Float32Array(this.positions.length * 2);
      positions.set(this.positions);
      this.positions = positions;
      const kinds = new Uint8Array(this.kinds.length * 2);
      kinds.set(this.kinds);
      this.kinds = kinds;
    }
    const i = this.vertexCount++;
    this.positions[i * 3] = x;
    this.positions[i * 3 + 1] = y;
    this.positions[i * 3 + 2] = z;
    this.kinds[i] = kind;
  }

  render(gcode) {
    const toolpath = new Toolpath({
      // @param {object} modal The modal object.
      // @param {object} v1 A 3D vector of the start point.
      // @param {object} v2 A 3D vector of the end point.
      addLine: (modal, v1, v2) => {
        const { motion } = modal;
        this.addVertex(v2.x, v2.y, v2.z, KIND_BY_MOTION[motion] || KIND_DEFAULT);
      },
      // @param {object} modal The modal object.
      // @param {object} v1 A 3D vector of the start point.
      // @param {object} v2 A 3D vector of the end point.
      // @param {object} v0 A 3D vector of the fixed point.
      addArcCurve: (modal, v1, v2, v0) => {
        const { motion, plane } = modal;
        const isClockwise = (motion === 'G2');
        const radius = Math.sqrt(
          ((v1.x - v0.x) ** 2) + ((v1.y - v0.y) ** 2)
        );
        let startAngle = Math.atan2(v1.y - v0.y, v1.x - v0.x);
        let endAngle = Math.atan2(v2.y - v0.y, v2.x - v0.x);

        // Draw full circle if startAngle and endAngle are both zero
        if (startAngle === endAngle) {
          endAngle += (2 * Math.PI);
        }

        const arcCurve = new THREE.ArcCurve(
          v0.x, // aX
          v0.y, // aY
          radius, // aRadius
          startAngle, // aStartAngle
          endAngle, // aEndAngle
          isClockwise // isClockwise
        );
        const divisions = 30;
        const points = arcCurve.getPoints(divisions);
        const kind = KIND_BY_MOTION[motion] || KIND_DEFAULT;

        for (let i = 0; i < points.length; ++i) {
          const point = points[i];
          const z = ((v2.z - v1.z) / points.length) * i + v1.z;

          // Same as before: an unknown plane adds no vertex (the vertex and its color stay paired)
          if (plane === 'G17') { // XY-plane
            this.addVertex(point.x, point.y, z, kind);
          } else if (plane === 'G18') { // ZX-plane
            this.addVertex(point.y, z, point.x, kind);
          } else if (plane === 'G19') { // YZ-plane
            this.addVertex(z, point.x, point.y, kind);
          }
        }
      }
    });

    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
      child.geometry.dispose();
    }

    toolpath.loadFromStringSync(gcode, (line, index) => {
      this.frames.push({
        data: line,
        vertexIndex: this.vertexCount // remember current vertex index
      });
    });

    this.doneVertex = this.frames.length > 0 ? this.frames[0].vertexIndex : 0;

    const count = this.vertexCount;
    const colors = new Float32Array(count * 3);
    fillColors(colors, this.kinds, 0, count, 0);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions.slice(0, count * 3), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const workpiece = new THREE.Line(
      geometry,
      new THREE.LineBasicMaterial({
        color: defaultColor,
        linewidth: 1,
        vertexColors: true,
        opacity: 0.5,
        transparent: true
      })
    );

    this.group.add(workpiece);

    log.debug({
      workpiece: workpiece,
      frames: this.frames,
      frameIndex: this.frameIndex
    });

    return this.group;
  }

  setFrameIndex(frameIndex) {
    if (this.frames.length === 0) {
      return;
    }

    frameIndex = Math.min(frameIndex, this.frames.length - 1);
    frameIndex = Math.max(frameIndex, 0);

    this.setDoneVertex(this.frames[frameIndex].vertexIndex);
    this.frameIndex = frameIndex;
  }

  // Simulation: line `line` (0-based) is `fraction` (0..1) done, all lines before it are done.
  // Moves backwards as well, which restores the colors.
  setLineProgress(line, fraction) {
    if (this.frames.length === 0) {
      return;
    }
    const last = this.frames.length - 1;
    const index = Math.max(0, Math.min(last, Math.floor(line) || 0));
    const start = index > 0 ? this.frames[index - 1].vertexIndex : 0;
    const share = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
    this.setDoneVertex(Math.round(start + (this.frames[index].vertexIndex - start) * share));
    this.frameIndex = index;
  }

  // Back to the state right after render(): nothing is done. Used when the simulation ends, before the sender
  // progress is applied again.
  resetProgress() {
    const workpiece = this.group.children[0];
    if (!workpiece) {
      return;
    }
    const colorAttribute = workpiece.geometry.getAttribute('color');
    fillColors(colorAttribute.array, this.kinds, 0, this.vertexCount, 0);
    colorAttribute.clearUpdateRanges();
    colorAttribute.needsUpdate = true;
    this.frameIndex = 0;
    this.doneVertex = this.frames.length > 0 ? this.frames[0].vertexIndex : 0;
  }

  setDoneVertex(target) {
    const workpiece = this.group.children[0];
    if (!workpiece) {
      return;
    }
    const v1 = this.doneVertex;
    const v2 = target;
    const colorAttribute = workpiece.geometry.getAttribute('color');
    const [from, to] = (v1 < v2) ? [v1, v2] : [v2, v1];

    // Completed path is grayed out; going back restores the original colors
    if (from < to) {
      fillColors(colorAttribute.array, this.kinds, from, to, (v1 < v2) ? to : from);
      colorAttribute.clearUpdateRanges();
      colorAttribute.addUpdateRange(from * 3, (to - from) * 3); // upload only the changed slice
      colorAttribute.needsUpdate = true;
    }

    this.doneVertex = target;
  }

  refreshColors() {
    const workpiece = this.group.children[0];
    if (workpiece) {
      workpiece.material.color.copy(defaultColor); // the tint follows the palette, like a fresh load
      const colorAttribute = workpiece.geometry.getAttribute('color');
      fillColors(colorAttribute.array, this.kinds, 0, this.vertexCount, 0);
      if (this.frames.length > 0) {
        // Same range as setFrameIndex() grays out: from the first frame to the current one
        const doneUntil = this.doneVertex;
        fillColors(colorAttribute.array, this.kinds, Math.min(this.frames[0].vertexIndex, doneUntil), doneUntil, doneUntil);
      }
      colorAttribute.clearUpdateRanges();
      colorAttribute.needsUpdate = true;
    }
  }
}

export default GCodeVisualizer;
