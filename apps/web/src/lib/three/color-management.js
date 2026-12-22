import * as THREE from 'three';

// three.js r152 turned on color management (hex colors are converted from sRGB to linear and the
// output is encoded back to sRGB). The visualizer was tuned without it, so keep the legacy
// pipeline: colors are used as written and the renderer outputs them unchanged (see the
// `outputColorSpace` and light intensity handling in Visualizer.jsx).
// Import this module before creating any THREE.Color.
THREE.ColorManagement.enabled = false;
