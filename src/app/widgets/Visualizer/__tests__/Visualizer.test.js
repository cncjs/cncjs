/* eslint-env jest */
// stubs for anything Visualizer.jsx touches at import time, as in GCodeVisualizer.test.js
global.document = global.document || {
    createElement: () => ({ getContext: () => ({}) }),
    documentElement: { getAttribute: () => null },
};
global.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
};

const THREE = require('three');
const Visualizer = require('../Visualizer').default;
const { loadSTL, loadTexture } = require('../helpers');

describe('Visualizer.clearScene', () => {
    it('disposes the scene without throwing', () => {
        const disposed = [];
        const mesh = {
            geometry: { dispose: () => disposed.push('geometry') },
            material: { dispose: () => disposed.push('material') },
        };
        const self = {
            scene: { children: [], remove: jest.fn() },
            group: { traverse: (fn) => fn(mesh), remove: jest.fn(), children: [] },
            updateScene: jest.fn(),
            // plus whatever else clearScene touches, e.g. renderer, controls
        };

        expect(() => Visualizer.prototype.clearScene.call(self)).not.toThrow();
        expect(disposed).toEqual(['geometry', 'material']);
        expect(self.updateScene).toHaveBeenCalled();
    });
});

jest.mock('../helpers', () => ({
    loadSTL: jest.fn(),
    loadTexture: jest.fn(),
}));
jest.mock('app/lib/pixel-ratio', () => ({ getRenderPixelRatio: () => 1 }));
jest.mock('../CuttingPointer', () => jest.fn(() => new (require('three').Object3D)()));
jest.mock('../ProbeVisualization', () => jest.fn(() => ({ group: new (require('three').Group)() })));

describe('Visualizer cutting tool', () => {
    it.each([true, false])('finishes a tool load with the scene cleared: %s', async (cleared) => {
        const geometry = new THREE.BoxGeometry(1, 1, 1);
        const texture = new THREE.Texture();
        const disposeGeometry = jest.spyOn(geometry, 'dispose');
        const disposeTexture = jest.spyOn(texture, 'dispose');
        loadSTL.mockResolvedValue(geometry);
        loadTexture.mockResolvedValue(texture);
        const renderer = jest.spyOn(THREE, 'WebGLRenderer').mockImplementation(() => ({
            shadowMap: {}, setPixelRatio() {}, setSize() {}, clear() {}, dispose() {},
        }));
        const self = {
            props: { state: { objects: { cuttingTool: { visible: true }, limits: { visible: true } } } },
            group: new THREE.Group(),
            getVisibleWidth: () => 200,
            getVisibleHeight: () => 200,
            createCombinedCamera: () => ({ toPerspective() {}, setZoom() {}, setFov() {} }),
            createLimits: () => new THREE.Group(),
            createTrackballControls: jest.fn(),
            applyCanvasColor: jest.fn(),
            setCameraMode: jest.fn(),
            rebuildCoordinateSystems: jest.fn(),
            reportHeightmapVisibility: jest.fn(),
            updateLimitsPosition: jest.fn(),
            updateCuttingToolPosition: jest.fn(),
            updateScene: jest.fn(),
        };
        try {
            Visualizer.prototype.createScene.call(self, { appendChild() {} });
            if (cleared) {
                Visualizer.prototype.clearScene.call(self);
            }
            await new Promise((resolve) => {
                setImmediate(resolve);
            });
            expect(disposeGeometry).toHaveBeenCalledTimes(cleared ? 1 : 0);
            expect(disposeTexture).toHaveBeenCalledTimes(cleared ? 1 : 0);
            expect(Boolean(self.group.getObjectByName('CuttingTool'))).toBe(!cleared);
            expect(self.updateCuttingToolPosition).toHaveBeenCalledTimes(cleared ? 0 : 1);
            expect(self.updateScene).toHaveBeenCalledTimes(1);
        } finally {
            renderer.mockRestore();
        }
    });
});
