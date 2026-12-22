import React from 'react';
import i18next from 'i18next';
import i18n from 'app/lib/i18n';
import log from 'app/lib/log';
import { SegmentedControl } from '../../../ui';
import type { ToolpathData } from 'app/lib/gcode-sim/toolpath';
import {
  distanceLimits, matchPreset, presetState, refit, type OrbitState, type Size, type ViewPreset
} from './camera';
import { applyGesture, gestureKind, registerTap, wheelRatio, type Gesture, type Point, type TapState } from './gestures';
import { readPalette } from './palette';
import { progressFraction } from './progress3d';
import { ToolpathScene } from './ToolpathScene';
import styles from './Toolpath3D.styl';

/** The renderer is capped here: more pixels cost fill rate on a tablet GPU without showing more. */
const MAX_PIXEL_RATIO = 2;
/** A lost context that does not come back within this time hands the card over to the 2D view. */
const CONTEXT_RESTORE_MS = 5000;

export type FailReason = 'init' | 'lost';

interface Props {
  toolpath: ToolpathData | null;
  /** Segments already run (progress coloring). */
  doneSegments: number;
  /** Work position of the tool in mm, null when unknown. */
  toolX: number | null;
  toolY: number | null;
  toolZ: number | null;
  /** The tool marker is the simulated one (other color); the position props then come from the simulation. */
  simulating?: boolean;
  /** Nothing is drawn while the screen is hidden. */
  active: boolean;
  emptyText: string;
  /** Rendered in the top left corner of the card (the 2D/3D switch). */
  corner: React.ReactNode;
  /** WebGL could not be used: the parent shows the 2D view instead. */
  onFail: (reason: FailReason) => void;
}

interface State {
  contextLost: boolean;
  /** The preset the keys highlight ('custom' after the camera was moved by hand). */
  shown: ViewPreset | 'custom';
}

type ViewKey = ViewPreset | 'fit' | 'custom';

const PRESET_OPTIONS = (): Array<{ value: ViewKey; label: string; testId: string }> => [
  { value: 'iso', label: i18n._('Iso'), testId: 'tablet-run-view-iso' },
  { value: 'top', label: i18n._('Top'), testId: 'tablet-run-view-top' },
  { value: 'front', label: i18n._('Front'), testId: 'tablet-run-view-front' },
  { value: 'right', label: i18n._('Side'), testId: 'tablet-run-view-right' },
  { value: 'fit', label: i18n._('Fit'), testId: 'tablet-run-view-fit' },
];

const round = (value: number, digits: number): string => value.toFixed(digits);

/**
 * 3D view of the loaded program (three.js, Z up). One finger orbits around the job, two fingers pan and pinch zoom,
 * a double tap fits the job; the mouse does the same (drag, right drag or Shift drag, wheel, double click).
 * It draws on demand: a frame is only rendered after the camera, the tool, the progress, the size or the colors
 * changed, never while the Run screen is hidden or the page is in the background.
 */
class Toolpath3D extends React.PureComponent<Props, State> {
  state: State = { contextLost: false, shown: 'iso' };

  private canvas = React.createRef<HTMLCanvasElement>();

  private box = React.createRef<HTMLDivElement>();

  private scene: ToolpathScene | null = null;

  private size: Size = { width: 0, height: 0 };

  private dpr = 1;

  private orbit: OrbitState = presetState('iso', null, 1);

  /** The camera still shows a preset (no user gesture since): it follows size changes by refitting. */
  private preset: ViewPreset | 'custom' = 'iso';

  private frame = 0;

  private dirty = true;

  private observer: ResizeObserver | null = null;

  private colorObserver: MutationObserver | null = null;

  private restoreTimer: ReturnType<typeof setTimeout> | undefined;

  private pointers = new Map<number, Point>();

  private gesture: Gesture | null = null;

  private pressedAt = 0;

  private travelled = 0;

  private lastTap: TapState | null = null;

  componentDidMount() {
    const canvas = this.canvas.current;
    const box = this.box.current;
    if (!canvas || !box) {
      return;
    }
    try {
      this.scene = new ToolpathScene(canvas, readPalette(box, this.colorMode()), {
        onContextLost: this.handleContextLost,
        onContextRestored: this.handleContextRestored,
      });
    } catch (err) {
      log.warn('The 3D toolpath view could not start:', err);
      this.scene = null;
      this.props.onFail('init');
      return;
    }
    this.scene.setLocale(i18next.language || 'en');
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.measure());
      this.observer.observe(box);
    } else {
      window.addEventListener('resize', this.measure);
    }
    this.colorObserver = new MutationObserver(this.handleColorMode);
    this.colorObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-mode'] });
    document.addEventListener('visibilitychange', this.handleVisibility);
    // React attaches wheel as a passive listener: the page would scroll while zooming
    box.addEventListener('wheel', this.handleWheel, { passive: false });
    box.addEventListener('contextmenu', this.preventDefault);
    // Debug and measurement hook (see docs/tablet-ui.md): frame time of full redraws
    (canvas as unknown as { __run3d?: object }).__run3d = {
      benchmark: (frames: number) => (this.scene ? this.scene.benchmark(frames, this.orbit) : -1),
      loseContext: () => {
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        const ext = gl && gl.getExtension('WEBGL_lose_context');
        if (ext) {
          ext.loseContext();
          setTimeout(() => ext.restoreContext(), 200);
        }
      },
    };

    this.measure();
    this.loadScene();
    this.syncDebug();
  }

  componentDidUpdate(prev: Props) {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const { toolpath, doneSegments, toolX, toolY, toolZ, active, simulating } = this.props;
    if (!!prev.simulating !== !!simulating) {
      scene.setSimulated(!!simulating);
    }
    if (prev.toolpath !== toolpath) {
      this.loadScene();
    } else if (prev.doneSegments !== doneSegments) {
      scene.setProgress(doneSegments);
    }
    if (prev.toolX !== toolX || prev.toolY !== toolY || prev.toolZ !== toolZ || prev.toolpath !== toolpath) {
      scene.setTool(toolX, toolY, toolZ);
    }
    if (active && !prev.active) {
      this.measure(); // sizes read 0 while the screen was hidden
      this.updatePalette();
    }
    this.syncDebug();
    this.invalidate();
  }

  componentWillUnmount() {
    clearTimeout(this.restoreTimer);
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.observer) {
      this.observer.disconnect();
    }
    if (this.colorObserver) {
      this.colorObserver.disconnect();
    }
    window.removeEventListener('resize', this.measure);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    const box = this.box.current;
    if (box) {
      box.removeEventListener('wheel', this.handleWheel);
      box.removeEventListener('contextmenu', this.preventDefault);
    }
    if (this.scene) {
      this.scene.dispose();
      this.scene = null;
    }
  }

  private colorMode(): 'dark' | 'light' {
    return document.documentElement.getAttribute('data-color-mode') === 'dark' ? 'dark' : 'light';
  }

  private preventDefault = (event: Event) => event.preventDefault();

  private aspect(): number {
    return this.size.height > 0 ? this.size.width / this.size.height : 1;
  }

  private bbox() {
    return this.props.toolpath ? this.props.toolpath.bbox : null;
  }

  /** A new program: fresh buffers, the camera shows the current preset (iso when the camera was moved by hand). */
  private loadScene() {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const { toolpath, doneSegments, toolX, toolY, toolZ, simulating } = this.props;
    scene.setSimulated(!!simulating);
    scene.setToolpath(toolpath);
    scene.setProgress(doneSegments);
    scene.setTool(toolX, toolY, toolZ);
    this.setPreset(this.preset === 'custom' ? 'iso' : this.preset);
  }

  private measure = () => {
    const box = this.box.current;
    if (!box || !this.scene) {
      return;
    }
    const width = box.clientWidth;
    const height = box.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    if (width === this.size.width && height === this.size.height && dpr === this.dpr) {
      return;
    }
    this.size = { width, height };
    this.dpr = dpr;
    if (width > 0 && height > 0) {
      this.scene.setSize(width, height, dpr);
      if (this.preset !== 'custom') {
        this.orbit = refit(this.orbit, this.bbox(), this.aspect());
      }
      this.scene.setCamera(this.orbit);
    }
    this.syncDebug();
    this.invalidate();
  };

  private handleColorMode = () => this.updatePalette();

  private updatePalette() {
    const box = this.box.current;
    if (this.scene && box) {
      this.scene.setPalette(readPalette(box, this.colorMode()));
      this.invalidate();
    }
  }

  private handleVisibility = () => {
    if (!document.hidden) {
      this.invalidate();
    }
  };

  private handleContextLost = () => {
    this.setState({ contextLost: true });
    clearTimeout(this.restoreTimer);
    this.restoreTimer = setTimeout(() => {
      if (this.state.contextLost) {
        this.props.onFail('lost');
      }
    }, CONTEXT_RESTORE_MS);
  };

  private handleContextRestored = () => {
    clearTimeout(this.restoreTimer);
    this.setState({ contextLost: false });
    this.invalidate();
  };

  private invalidate() {
    this.dirty = true;
    if (!this.frame && this.props.active && !document.hidden) {
      this.frame = requestAnimationFrame(this.paint);
    }
  }

  private paint = () => {
    this.frame = 0;
    const scene = this.scene;
    if (!scene || !this.dirty || !this.props.active || document.hidden || this.state.contextLost) {
      return;
    }
    if (this.size.width === 0 || this.size.height === 0) {
      return;
    }
    this.dirty = false;
    const box = this.box.current;
    if (box) {
      scene.setObstacles(this.obstacles(box));
    }
    scene.render();
    if (box) {
      box.setAttribute('data-frames', String(Number(box.getAttribute('data-frames') || '0') + 1));
    }
  };

  /** Key plates, the 2D/3D switch and the simulation badge, in canvas px: the scale numbers keep clear of them. */
  private obstacles(box: HTMLElement) {
    const origin = box.getBoundingClientRect();
    return Array.from(box.querySelectorAll('[data-scale-obstacle], [data-testid="tablet-run-view-keys"]')).map((el) => {
      const rect = el.getBoundingClientRect();
      return { x: rect.left - origin.left - 4, y: rect.top - origin.top - 4, w: rect.width + 8, h: rect.height + 8 };
    });
  }

  /** Camera and progress as data attributes (end-to-end tests and measurements read them). */
  private syncDebug() {
    const box = this.box.current;
    if (!box) {
      return;
    }
    const { azimuth, elevation, distance, target } = this.orbit;
    box.setAttribute('data-view', this.preset);
    box.setAttribute('data-az', round((azimuth * 180) / Math.PI, 1));
    box.setAttribute('data-el', round((elevation * 180) / Math.PI, 1));
    box.setAttribute('data-dist', round(distance, 1));
    box.setAttribute('data-target', `${round(target.x, 1)},${round(target.y, 1)},${round(target.z, 1)}`);
    const count = this.props.toolpath ? this.props.toolpath.count : 0;
    box.setAttribute('data-progress', round(progressFraction(this.props.doneSegments, count), 3));
    box.setAttribute('data-ready', this.scene ? '1' : '0');
    if (this.scene) {
      box.setAttribute('data-scale-labels', JSON.stringify(this.scene.scale()));
    }
  }

  private setOrbit(state: OrbitState) {
    this.orbit = state;
    if (this.state.shown !== this.preset) {
      this.setState({ shown: this.preset });
    }
    if (this.scene && this.size.width > 0) {
      this.scene.setCamera(state);
    }
    this.syncDebug();
    this.invalidate();
  }

  private setPreset(preset: ViewPreset) {
    this.preset = preset;
    this.setOrbit(presetState(preset, this.bbox(), this.aspect()));
  }

  private fit = () => {
    this.setOrbit(refit(this.orbit, this.bbox(), this.aspect()));
    this.preset = matchPreset(this.orbit);
    this.setState({ shown: this.preset });
    this.syncDebug();
  };

  private selectView = (value: ViewKey) => {
    if (value === 'fit') {
      this.fit();
    } else if (value !== 'custom') {
      this.setPreset(value);
    }
  };

  // ---- gestures ----

  private local(event: React.PointerEvent | PointerEvent): Point {
    const rect = (this.box.current as HTMLElement).getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private beginGesture(first?: React.PointerEvent) {
    const points = Array.from(this.pointers.values());
    if (points.length === 0) {
      this.gesture = null;
      return;
    }
    const kind = gestureKind(points.length, first ? first.pointerType : 'touch', first ? first.button : 0, first ? first.shiftKey : false);
    this.gesture = { kind, start: this.orbit, from: points.slice(0, 2) };
  }

  private handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!this.props.toolpath || !this.scene) {
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // capture is best effort (synthetic or already released pointers)
    }
    if (this.pointers.size === 0) {
      this.pressedAt = performance.now();
      this.travelled = 0;
    }
    this.pointers.set(event.pointerId, this.local(event));
    this.beginGesture(event);
  };

  private handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const previous = this.pointers.get(event.pointerId);
    if (!previous || !this.gesture) {
      return;
    }
    const point = this.local(event);
    this.pointers.set(event.pointerId, point);
    const now = Array.from(this.pointers.values());
    const state = applyGesture(this.gesture, now, this.size, distanceLimits(this.bbox()));
    this.travelled = Math.max(this.travelled, Math.hypot(point.x - previous.x, point.y - previous.y), this.gestureTravel(now));
    this.preset = 'custom';
    this.setOrbit(state);
  };

  private gestureTravel(now: Point[]): number {
    const from = this.gesture ? this.gesture.from : [];
    return from.length > 0 && now.length > 0 ? Math.hypot(now[0].x - from[0].x, now[0].y - from[0].y) : 0;
  }

  private handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    const had = this.pointers.has(event.pointerId);
    if (!had) {
      return;
    }
    const lastPoint = this.pointers.get(event.pointerId) as Point;
    const wasSingle = this.pointers.size === 1 && this.gesture !== null && this.gesture.kind !== 'pinch';
    this.pointers.delete(event.pointerId);
    this.beginGesture(); // a remaining finger continues from where the camera is now
    if (wasSingle && event.type === 'pointerup') {
      const tap = registerTap(this.lastTap, lastPoint, performance.now(), this.travelled, performance.now() - this.pressedAt);
      this.lastTap = tap.last;
      if (tap.double) {
        this.preset = 'custom';
        this.fit();
      }
    }
  };

  private handleWheel = (event: WheelEvent) => {
    event.preventDefault();
    if (!this.props.toolpath || !this.scene) {
      return;
    }
    const ratio = wheelRatio(event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY);
    const limits = distanceLimits(this.bbox());
    const distance = Math.min(limits.max, Math.max(limits.min, this.orbit.distance / ratio));
    this.preset = 'custom';
    this.setOrbit({ ...this.orbit, distance });
  };

  render() {
    const { toolpath, emptyText, corner } = this.props;
    const { contextLost, shown } = this.state;
    return (
      <div
        ref={this.box}
        className={styles.root}
        data-testid="tablet-run-preview-3d"
        data-segments={toolpath ? toolpath.count : 0}
        onPointerDown={this.handlePointerDown}
        onPointerMove={this.handlePointerMove}
        onPointerUp={this.handlePointerEnd}
        onPointerCancel={this.handlePointerEnd}
      >
        <canvas
          ref={this.canvas}
          className={styles.canvas}
          aria-label={i18n._('Toolpath preview, 3D view')}
        />
        {!toolpath && <div className={styles.empty} data-testid="tablet-run-preview-empty">{emptyText}</div>}
        {contextLost && <div className={styles.lost} data-testid="tablet-run-preview-lost">{i18n._('Restoring the 3D view...')}</div>}
        <div
          className={`${styles.corner} ${styles.top}`}
          data-scale-obstacle
          onPointerDown={(event) => event.stopPropagation()}
        >
          {corner}
        </div>
        {toolpath && (
          <div
            className={`${styles.corner} ${styles.bottom}`}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <SegmentedControl
              className={styles.keys}
              aria-label={i18n._('Camera views')}
              data-testid="tablet-run-view-keys"
              fill={false}
              value={shown}
              onChange={this.selectView}
              options={PRESET_OPTIONS().map((o) => ({ value: o.value, label: o.label, testId: o.testId }))}
            />
          </div>
        )}
      </div>
    );
  }
}

export default Toolpath3D;
