// gcode-toolpath ships no types. Only the part the preview uses is declared.
declare module 'gcode-toolpath' {
  interface Vec3 { x: number; y: number; z: number }
  interface Modal { motion: string; plane: string }
  interface ToolpathOptions {
    addLine?: (modal: Modal, v1: Vec3, v2: Vec3) => void;
    addArcCurve?: (modal: Modal, v1: Vec3, v2: Vec3, v0: Vec3) => void;
  }
  export default class Toolpath {
    constructor(options?: ToolpathOptions);

    loadFromStringSync(text: string, callback?: (line: string, index: number) => void): unknown;
  }
}
