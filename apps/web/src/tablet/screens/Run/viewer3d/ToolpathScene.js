import * as THREE from 'three';
import 'app/lib/three/color-management';
import { disposeObject } from 'app/widgets/Visualizer/dispose';
import { KIND_CUT } from 'app/lib/gcode-sim/toolpath';
import { VERTICAL_FOV_DEG, boxRadius, clipPlanes, positionOf, sceneBox, screenSizeToWorld } from './camera';
import { gridSpec } from './grid';
import { decimalsFor, formatTick, gridLabelStep, pickPlacement, scaleUnit, ticksInRange } from '../lib/scaleLabels';
import { buildKindIndex, progressChange } from './progress3d';
/** On-screen sizes (CSS px) of the markers; they keep their size while zooming. */
const TOOL_PX = 30;
const ORIGIN_PX = 8;
const LABEL_PX = 16;
/** Height of the scale numbers on screen (CSS px, the font is about 70% of it). */
const SCALE_LABEL_PX = 20;
/** At most this many numbers per axis, however fine the grid is. */
const MAX_SCALE_LABELS = 10;
/** Numbers closer than this on average (px, a view along their axis) are not drawn. */
const MIN_SCALE_SPAN_PX = 22;
const SCALE_TEXTURE_HEIGHT = 42;
const SCALE_TEXTURE_FONT = 30;
const COUNT_PER_SEGMENT = 2; // vertices
const fillColor = (colors, range, color) => {
    for (let v = range.from * COUNT_PER_SEGMENT; v < range.to * COUNT_PER_SEGMENT; ++v) {
        colors[v * 3] = color.r;
        colors[v * 3 + 1] = color.g;
        colors[v * 3 + 2] = color.b;
    }
};
const colorOf = (rgb) => new THREE.Color(rgb.r, rgb.g, rgb.b);
const linePositions = (points) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
    return geometry;
};
const makeLabel = (text, color) => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        ctx.font = '800 44px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = `rgb(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)})`;
        ctx.fillText(text, 32, 34);
    }
    const texture = new THREE.CanvasTexture(canvas);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
    sprite.renderOrder = 5;
    return sprite;
};
/**
 * A scale number as a screen-facing sprite. The text gets a halo in the card color so grid lines and the toolpath
 * never cut through it. Texture and material are released with the sprite (disposeObject).
 */
const makeScaleLabel = (text, color, halo) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const css = (c) => `rgb(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)})`;
    const font = `700 ${SCALE_TEXTURE_FONT}px sans-serif`;
    let width = 64;
    if (ctx) {
        ctx.font = font;
        width = Math.ceil(ctx.measureText(text).width) + 24;
    }
    canvas.width = width;
    canvas.height = SCALE_TEXTURE_HEIGHT;
    if (ctx) {
        ctx.font = font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 6;
        ctx.strokeStyle = css(halo);
        ctx.strokeText(text, width / 2, SCALE_TEXTURE_HEIGHT / 2 + 1);
        ctx.fillStyle = css(color);
        ctx.fillText(text, width / 2, SCALE_TEXTURE_HEIGHT / 2 + 1);
    }
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(canvas), transparent: true, depthTest: false, depthWrite: false
    }));
    sprite.renderOrder = 5;
    return { sprite, aspect: width / SCALE_TEXTURE_HEIGHT };
};
const makeGlowTexture = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
        gradient.addColorStop(0, 'rgba(255,255,255,1)');
        gradient.addColorStop(0.25, 'rgba(255,255,255,.55)');
        gradient.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 64, 64);
    }
    return new THREE.CanvasTexture(canvas);
};
/**
 * The three.js scene of the Run 3D view: toolpath in two line buffers, grid, bounding box, axis triad, work origin and
 * the tool marker. It draws only when `render()` is called (the component renders on demand) and owns every GPU
 * resource it creates (`dispose()` releases them and the WebGL context).
 */
export class ToolpathScene {
    canvas;
    callbacks;
    // renderer
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(VERTICAL_FOV_DEG, 1, 1, 1000);
    /** Objects rebuilt together when the program changes. */
    job = new THREE.Group();
    /** Objects rebuilt when only the colors change are recolored in place; these are the ones that are not. */
    decor = new THREE.Group();
    cuts = null;
    rapids = null;
    index = null;
    bbox = null;
    // palette
    doneSegments = 0;
    radius = 50;
    height = 1;
    distance = 100;
    tool = new THREE.Group();
    simulated = false;
    toolMaterial = new THREE.MeshBasicMaterial();
    // glowMaterial
    // plumb
    origin = new THREE.Group();
    labels = [];
    labelPositions = [];
    /** Numbers of the XY grid: { sprite, aspect, position, anchor, text, axis } in priority order. */
    scaleLabels = [];
    scaleInfo = { unit: 'cm', step: 1, x: [], y: [] };
    /** Screen rectangles (CSS px) of the on-screen keys and badges that numbers must not run under. */
    obstacles = [];
    inch = false;
    locale = 'en';
    width = 1;
    disposed = false;
    onLost = (event) => {
        event.preventDefault();
        this.callbacks.onContextLost();
    };
    onRestored = () => {
        this.callbacks.onContextRestored();
    };
    constructor(canvas, palette, callbacks) {
        this.canvas = canvas;
        this.callbacks = callbacks;
        this.palette = palette;
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'default' });
        // Legacy output like the desktop visualizer: colors are used as written (see lib/three/color-management)
        this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
        this.renderer.setClearColor(0x000000, 0);
        this.camera.up.set(0, 0, 1);
        canvas.addEventListener('webglcontextlost', this.onLost);
        canvas.addEventListener('webglcontextrestored', this.onRestored);
        this.glowMaterial = new THREE.SpriteMaterial({
            map: makeGlowTexture(), transparent: true, depthTest: false, depthWrite: false
        });
        const cone = new THREE.ConeGeometry(0.34, 1, 20, 1);
        cone.rotateX(-Math.PI / 2); // apex down
        cone.translate(0, 0, 0.5); // apex at the local origin
        const mesh = new THREE.Mesh(cone, this.toolMaterial);
        const glow = new THREE.Sprite(this.glowMaterial);
        glow.scale.setScalar(2.6);
        glow.renderOrder = 6;
        this.tool.add(mesh, glow);
        this.tool.visible = false;
        this.tool.renderOrder = 4;
        this.plumb = new THREE.Line(linePositions([[0, 0, 0], [0, 0, 1]]), new THREE.LineDashedMaterial({
            dashSize: 1, gapSize: 1, transparent: true, opacity: 0.8
        }));
        this.plumb.visible = false;
        this.plumb.computeLineDistances();
        this.scene.add(this.decor, this.job, this.origin, this.plumb, this.tool);
        this.buildOrigin();
        this.applyPalette(palette);
        this.rebuildDecor();
    }
    // ---- public API ----
    setSize(width, height, pixelRatio) {
        this.height = Math.max(height, 1);
        this.width = Math.max(width, 1);
        this.renderer.setPixelRatio(pixelRatio);
        this.renderer.setSize(Math.max(width, 1), this.height, false);
        this.camera.aspect = Math.max(width, 1) / this.height;
        this.camera.updateProjectionMatrix();
    }
    setCamera(state) {
        const position = positionOf(state);
        this.camera.position.set(position.x, position.y, position.z);
        this.camera.lookAt(state.target.x, state.target.y, state.target.z);
        const { near, far } = clipPlanes(state, this.radius);
        this.camera.near = near;
        this.camera.far = far;
        this.camera.updateProjectionMatrix();
        this.distance = state.distance;
    }
    /** Replaces the program (null clears it). Old buffers are released first. */
    setToolpath(data) {
        this.clearJob();
        this.bbox = data ? data.bbox : null;
        this.inch = !!(data && data.inch);
        this.radius = boxRadius(sceneBox(this.bbox));
        this.doneSegments = 0;
        if (data && data.count > 0) {
            this.buildJob(data);
        }
        this.rebuildDecor();
    }
    setProgress(done) {
        if (!this.index) {
            return;
        }
        const target = Math.max(0, Math.min(Math.floor(done), this.index.count));
        const change = progressChange(this.index, this.doneSegments, target);
        this.doneSegments = target;
        if (!change) {
            return;
        }
        const color = (kindCut) => (change.forward ? this.palette.done : (kindCut ? this.palette.cut : this.palette.rapid));
        this.paint(this.cuts, change.cut, color(true));
        this.paint(this.rapids, change.rapid, color(false));
    }
    /** Language of the UI: decides the decimal separator of the scale numbers. */
    setLocale(locale) {
        if (this.locale !== locale) {
            this.locale = locale;
            this.rebuildDecor();
        }
    }
    /** Rectangles in canvas CSS px (key plates, badges): scale numbers under them are hidden. */
    setObstacles(rects) {
        this.obstacles = rects;
    }
    /** The numbers that exist for the current program ({ unit, step, x, y }), whether or not they fit on screen right now. */
    scale() {
        return this.scaleInfo;
    }
    /** Work position in mm; null hides the marker. */
    setTool(x, y, z) {
        const known = [x, y, z].every((v) => v !== null && Number.isFinite(v));
        this.tool.visible = known && this.bbox !== null;
        if (!this.tool.visible) {
            this.plumb.visible = false;
            return;
        }
        this.tool.position.set(x, y, z);
        this.plumb.position.set(x, y, 0);
        this.plumb.scale.z = z;
        this.plumb.visible = Math.abs(z) > 1e-6;
        this.updatePlumb();
    }
    /** The marker shows the simulated tool (its own color) instead of the machine position. */
    setSimulated(on) {
        if (this.simulated === on) {
            return;
        }
        this.simulated = on;
        this.applyPalette(this.palette);
    }
    setPalette(palette) {
        this.palette = palette;
        this.applyPalette(palette);
        this.rebuildDecor();
        this.recolorJob();
    }
    render() {
        if (this.disposed) {
            return;
        }
        this.syncScreenScale();
        this.placeScaleLabels();
        this.renderer.render(this.scene, this.camera);
    }
    /** Renders `frames` frames with a moving camera and waits for the GPU each time; returns the mean frame time in ms. */
    benchmark(frames, state) {
        const gl = this.renderer.getContext();
    const sync = new Uint8Array(4);
        const start = performance.now();
        for (let i = 0; i < frames; ++i) {
            this.setCamera({ ...state, azimuth: state.azimuth + i * 0.05 });
            this.render();
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, sync); // reading back waits for the GPU
        }
        const elapsed = (performance.now() - start) / Math.max(frames, 1);
        this.setCamera(state);
        return elapsed;
    }
    stats() {
        return {
            cutSegments: this.cuts ? this.cuts.geometry.getAttribute('position').count / 2 : 0,
            rapidSegments: this.rapids ? this.rapids.geometry.getAttribute('position').count / 2 : 0,
            done: this.doneSegments,
        };
    }
    isContextLost() {
        return this.renderer.getContext().isContextLost();
    }
    dispose() {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.canvas.removeEventListener('webglcontextlost', this.onLost);
        this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
        this.clearJob();
        this.clearGroup(this.decor);
        disposeObject(this.origin);
        disposeObject(this.tool);
        disposeObject(this.plumb);
        this.glowMaterial.map?.dispose();
        this.toolMaterial.dispose();
        this.renderer.dispose();
        this.renderer.forceContextLoss();
    }
    // ---- internals ----
    clearGroup(group) {
        while (group.children.length > 0) {
            const child = group.children[0];
            group.remove(child);
            disposeObject(child);
        }
    }
    clearJob() {
        this.clearGroup(this.job);
        this.cuts = null;
        this.rapids = null;
        this.index = null;
    }
    paint(lines, range, color) {
        if (!lines || range.from >= range.to) {
            return;
        }
        const attribute = lines.geometry.getAttribute('color');
        fillColor(attribute.array, range, color);
        attribute.clearUpdateRanges();
        // Only the changed slice goes to the GPU (a 200k line program updates a few hundred vertices per step).
        attribute.addUpdateRange(range.from * COUNT_PER_SEGMENT * 3, (range.to - range.from) * COUNT_PER_SEGMENT * 3);
        attribute.needsUpdate = true;
    }
    buildJob(data) {
        const index = buildKindIndex(data.kinds, data.count);
        this.index = index;
        const cutCount = index.cutBefore[data.count];
        const rapidCount = data.count - cutCount;
        const cutPos = new Float32Array(cutCount * 6);
        const rapidPos = new Float32Array(rapidCount * 6);
        let c = 0;
        let r = 0;
        for (let i = 0; i < data.count; ++i) {
            const isCut = data.kinds[i] === KIND_CUT;
            const out = isCut ? cutPos : rapidPos;
            const o = (isCut ? c++ : r++) * 6;
            out[o] = data.segments[i * 4];
            out[o + 1] = data.segments[i * 4 + 1];
            out[o + 2] = data.zs[i * 2];
            out[o + 3] = data.segments[i * 4 + 2];
            out[o + 4] = data.segments[i * 4 + 3];
            out[o + 5] = data.zs[i * 2 + 1];
        }
        const make = (positions, material) => {
            if (positions.length === 0) {
                return null;
            }
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
            const colors = new THREE.BufferAttribute(new Float32Array(positions.length), 3);
            colors.setUsage(THREE.DynamicDrawUsage);
            geometry.setAttribute('color', colors);
            const lines = new THREE.LineSegments(geometry, material);
            lines.frustumCulled = false;
            return lines;
        };
        const dash = Math.max(this.radius * 0.014, 0.05);
        this.rapids = make(rapidPos, new THREE.LineDashedMaterial({
            vertexColors: true, dashSize: dash, gapSize: dash * 0.9, transparent: true, opacity: 0.7
        }));
        this.cuts = make(cutPos, new THREE.LineBasicMaterial({ vertexColors: true }));
        if (this.rapids) {
            this.rapids.computeLineDistances();
            this.rapids.renderOrder = 1;
            this.job.add(this.rapids);
        }
        if (this.cuts) {
            this.cuts.renderOrder = 2;
            this.job.add(this.cuts);
        }
        this.recolorJob();
    }
    /** Writes the palette into the vertex colors; the finished part stays "done". */
    recolorJob() {
        if (!this.index) {
            return;
        }
        const fill = (lines, total, doneCount, normal) => {
            if (!lines) {
                return;
            }
            const attribute = lines.geometry.getAttribute('color');
            const array = attribute.array;
            fillColor(array, { from: 0, to: total }, normal);
            fillColor(array, { from: 0, to: doneCount }, this.palette.done);
            attribute.clearUpdateRanges();
            attribute.needsUpdate = true;
        };
        const { cutBefore, count } = this.index;
        const cutTotal = cutBefore[count];
        fill(this.cuts, cutTotal, cutBefore[this.doneSegments], this.palette.cut);
        fill(this.rapids, count - cutTotal, this.doneSegments - cutBefore[this.doneSegments], this.palette.rapid);
    }
    applyPalette(palette) {
        const toolColor = colorOf(this.simulated ? palette.sim : palette.tool);
        this.toolMaterial.color = toolColor;
        this.toolMaterial.transparent = true;
        this.toolMaterial.opacity = 0.96;
        this.glowMaterial.color = toolColor;
        this.glowMaterial.opacity = palette.mode === 'dark' ? 0.85 : 0.6;
        this.glowMaterial.blending = palette.mode === 'dark' ? THREE.AdditiveBlending : THREE.NormalBlending;
        this.glowMaterial.needsUpdate = true;
        const plumbMaterial = this.plumb.material;
        plumbMaterial.color = toolColor;
        this.updatePlumb();
        this.origin.children.forEach((child) => {
            const material = child.material;
            material.color = colorOf(palette.text);
        });
    }
    updatePlumb() {
        const material = this.plumb.material;
        const z = Math.max(Math.abs(this.plumb.scale.z), 1e-6);
        // dash lengths are in unscaled geometry units; the line is scaled by |z|
        material.dashSize = (this.radius * 0.02) / z;
        material.gapSize = (this.radius * 0.02) / z;
    }
    /** Grid, bounding box and axis triad: they follow the size of the program and the palette. */
    rebuildDecor() {
        this.clearGroup(this.decor);
        this.labels = [];
        this.labelPositions = [];
        this.scaleLabels = [];
        const { palette } = this;
        const spec = gridSpec(this.bbox);
        const minor = [];
        const major = [];
        const addLine = (target, x1, y1, x2, y2) => {
            target.push(x1, y1, 0, x2, y2, 0);
        };
        const cells = Math.round((spec.maxX - spec.minX) / spec.step);
        for (let i = 0; i <= cells; ++i) {
            const x = spec.minX + i * spec.step;
            addLine(Math.abs(x / (spec.step * 5) - Math.round(x / (spec.step * 5))) < 1e-6 ? major : minor, x, spec.minY, x, spec.maxY);
        }
        const rows = Math.round((spec.maxY - spec.minY) / spec.step);
        for (let i = 0; i <= rows; ++i) {
            const y = spec.minY + i * spec.step;
            addLine(Math.abs(y / (spec.step * 5) - Math.round(y / (spec.step * 5))) < 1e-6 ? major : minor, spec.minX, y, spec.maxX, y);
        }
        const lineSet = (values, color, opacity, order) => {
            const geometry = new THREE.BufferGeometry();
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(values, 3));
            const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
                color: colorOf(color), transparent: opacity < 1, opacity
            }));
            lines.renderOrder = order;
            lines.frustumCulled = false;
            return lines;
        };
        this.decor.add(lineSet(minor, palette.grid, 1, 0), lineSet(major, palette.gridMajor, 1, 0));
        if (this.bbox) {
            const { min, max } = this.bbox;
            const p = (x, y, z) => [x, y, z];
            const a = p(min.x, min.y, min.z);
            const b = p(max.x, min.y, min.z);
            const c = p(max.x, max.y, min.z);
            const d = p(min.x, max.y, min.z);
            const e = p(min.x, min.y, max.z);
            const f = p(max.x, min.y, max.z);
            const g = p(max.x, max.y, max.z);
            const h = p(min.x, max.y, max.z);
            const edges = [a, b, b, c, c, d, d, a, e, f, f, g, g, h, h, e, a, e, b, f, c, g, d, h].flat();
            this.decor.add(lineSet(edges, palette.bbox, 1, 1));
        }
        this.buildScale(spec);
        // Axis triad at the work origin
        const length = Math.max(this.radius * 0.22, 2);
        const axes = [
            ['X', palette.axisX, [length, 0, 0]],
            ['Y', palette.axisY, [0, length, 0]],
            ['Z', palette.axisZ, [0, 0, length]],
        ];
        axes.forEach(([label, color, tip]) => {
            this.decor.add(lineSet([0, 0, 0, tip[0], tip[1], tip[2]], color, 1, 3));
            const head = new THREE.Mesh(new THREE.ConeGeometry(length * 0.045, length * 0.14, 12), new THREE.MeshBasicMaterial({ color: colorOf(color) }));
            head.position.set(tip[0], tip[1], tip[2]);
            // cone apex points along +Y by default
            if (label === 'X') {
                head.rotation.z = -Math.PI / 2;
            } else if (label === 'Z') {
                head.rotation.x = Math.PI / 2;
            }
            this.decor.add(head);
            const sprite = makeLabel(label, color);
            this.decor.add(sprite);
            this.labels.push(sprite);
            this.labelPositions.push(new THREE.Vector3(tip[0] + (label === 'X' ? length * 0.16 : 0), tip[1] + (label === 'Y' ? length * 0.16 : 0), tip[2] + (label === 'Z' ? length * 0.16 : 0)));
        });
        this.labels.forEach((sprite, i) => sprite.position.copy(this.labelPositions[i]));
    }
    /** Numbers along the front (X) and left (Y) edge of the grid at the grid lines, with the unit once per axis. */
    buildScale(spec) {
        const unit = scaleUnit(this.inch);
        const step = gridLabelStep(spec.step, [[spec.minX, spec.maxX], [spec.minY, spec.maxY]], unit, MAX_SCALE_LABELS);
        const decimals = decimalsFor(step);
        const { palette } = this;
        // anchor: the point of the label that sits on the grid point (outside the grid edge); alt: inside it
        const add = (text, color, position, anchor, axis, caption = false) => {
            const { sprite, aspect } = makeScaleLabel(text, color, palette.background);
            sprite.center.set(anchor[0], anchor[1]);
            sprite.position.copy(position);
            this.decor.add(sprite);
            const alt = axis === 'x' ? [anchor[0], 1 - anchor[1]] : [1 - anchor[0], anchor[1]];
            this.scaleLabels.push({ sprite, aspect, position: sprite.position.clone(), anchor, alt, axis, caption });
        };
        // The numbers run along the front and left edge of the job (the grid edge without a job): close to the toolpath
        // and inside the card, even when the grid is larger than the view.
        const rowY = this.bbox ? this.bbox.min.y : spec.minY;
        const colX = this.bbox ? this.bbox.min.x : spec.minX;
        // captions first: they win when a number would collide with them
        add(`X [${unit}]`, palette.axisX, new THREE.Vector3(spec.maxX, rowY, 0), [0, 1], 'x', true);
        add(`Y [${unit}]`, palette.axisY, new THREE.Vector3(colX, spec.maxY, 0), [1, 0], 'y', true);
        const info = { unit, step, x: [], y: [] };
        ticksInRange(spec.minX, spec.maxX, step, unit).forEach((tick) => {
            const text = formatTick(tick.value, decimals, this.locale);
            info.x.push(text);
            add(text, palette.axisX, new THREE.Vector3(tick.mm, rowY, 0), [0.5, 1], 'x');
        });
        ticksInRange(spec.minY, spec.maxY, step, unit).forEach((tick) => {
            const text = formatTick(tick.value, decimals, this.locale);
            info.y.push(text);
            add(text, palette.axisY, new THREE.Vector3(colX, tick.mm, 0), [1, 0.5], 'y');
        });
        this.scaleInfo = info;
    }
    /**
     * Keeps the numbers at a constant size on screen (depth aware, like the tool marker) and hides the ones that would
     * overlap another number, run under a key or badge, or leave the canvas (a view that looks along an axis stacks them).
     */
    placeScaleLabels() {
        if (this.scaleLabels.length === 0) {
            return;
        }
        this.camera.updateMatrixWorld();
        const view = new THREE.Vector3();
        const ndc = new THREE.Vector3();
        const screen = this.scaleLabels.map((label) => {
            view.copy(label.position).applyMatrix4(this.camera.matrixWorldInverse);
            const depth = -view.z;
            if (depth <= 0) {
                return null;
            }
            const world = screenSizeToWorld(SCALE_LABEL_PX, depth, this.height);
            label.sprite.scale.set(world * label.aspect, world, 1);
            ndc.copy(label.position).project(this.camera);
            return { x: (ndc.x * 0.5 + 0.5) * this.width, y: (-ndc.y * 0.5 + 0.5) * this.height };
        });
        // An axis seen (almost) end-on (Front looks along Y) has no readable scale: hide its numbers and caption.
        const spans = { x: 0, y: 0 };
        ['x', 'y'].forEach((axis) => {
            const points = this.scaleLabels.map((label, i) => (label.axis === axis && !label.caption ? screen[i] : null)).filter(Boolean);
            if (points.length > 1) {
                const length = Math.hypot(points[0].x - points[points.length - 1].x, points[0].y - points[points.length - 1].y);
                spans[axis] = length / (points.length - 1); // mean distance of neighbours on screen
            }
        });
        const rectAt = (label, point, anchor) => {
            const w = SCALE_LABEL_PX * label.aspect;
            return { x: point.x - w * anchor[0], y: point.y - SCALE_LABEL_PX * (1 - anchor[1]), w, h: SCALE_LABEL_PX };
        };
        // outside the row, inside it, or pushed back into the card when the grid point is at or beyond its edge
        const clamp = (rect) => ({
            ...rect,
            x: Math.min(Math.max(rect.x, 2), Math.max(this.width - rect.w - 2, 2)),
            y: Math.min(Math.max(rect.y, 2), Math.max(this.height - rect.h - 2, 2))
        });
        const candidates = this.scaleLabels.map((label, i) => {
            if (!screen[i] || spans[label.axis] < MIN_SCALE_SPAN_PX) {
                return [];
            }
            const inside = rectAt(label, screen[i], label.alt);
            return [rectAt(label, screen[i], label.anchor), inside, clamp(inside)];
        });
        const chosen = pickPlacement(candidates, { x: 0, y: 0, w: this.width, h: this.height }, this.obstacles);
        this.scaleLabels.forEach((label, i) => {
            label.sprite.visible = chosen[i] >= 0;
            if (chosen[i] >= 0) {
                // the sprite anchor that puts the chosen rectangle on screen: rect.x = px - w * ax, rect.y = py - h * (1 - ay)
                const rect = candidates[i][chosen[i]];
                label.sprite.center.set((screen[i].x - rect.x) / rect.w, 1 - (screen[i].y - rect.y) / rect.h);
            }
        });
    }
    /** The work origin: a ring on the XY plane with a dot in the middle, constant on-screen size. */
    buildOrigin() {
        const ring = [];
        const steps = 40;
        for (let i = 0; i < steps; ++i) {
            const a1 = (i / steps) * Math.PI * 2;
            const a2 = ((i + 1) / steps) * Math.PI * 2;
            ring.push(Math.cos(a1), Math.sin(a1), 0, Math.cos(a2), Math.sin(a2), 0);
        }
        const material = () => new THREE.LineBasicMaterial({ transparent: true, depthTest: false });
        const ringLines = new THREE.LineSegments(new THREE.BufferGeometry(), material());
        ringLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(ring, 3));
        const cross = new THREE.LineSegments(new THREE.BufferGeometry(), material());
        cross.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1.7, 0, 0, 1.7, 0, 0, 0, -1.7, 0, 0, 1.7, 0], 3));
        this.origin.add(ringLines, cross);
        this.origin.renderOrder = 4;
    }
    syncScreenScale() {
        const toWorld = (px) => screenSizeToWorld(px, this.distance, this.height);
        this.tool.scale.setScalar(toWorld(TOOL_PX));
        this.origin.scale.setScalar(toWorld(ORIGIN_PX));
        const labelScale = toWorld(LABEL_PX);
        this.labels.forEach((sprite) => sprite.scale.setScalar(labelScale));
    }
}
