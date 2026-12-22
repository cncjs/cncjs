import React from 'react';
import i18next from 'i18next';
import i18n from 'app/lib/i18n';
import { TouchButton } from '../../ui';
import { KIND_CUT, type ToolpathData } from 'app/lib/gcode-sim/toolpath';
import {
  FIT_VIEW, distance, gestureView, midpoint, projection, type Point, type Projection, type Size, type View
} from './lib/view';
import {
  decimalsFor, formatTick, pickVisible, scaleUnit, spacingLabelStep, ticksInRange, type Rect, type ScaleUnit
} from './lib/scaleLabels';
import styles from './ToolpathPreview.styl';

/** Neighbouring scale numbers are at least this far apart (px); wide enough for "10,5 cm". */
const SCALE_GAP_PX = 64;
const SCALE_FONT_PX = 12;

interface Props {
  /** Null while nothing is loaded or the program is still being parsed. */
  toolpath: ToolpathData | null;
  /** Segments already run (progress coloring). */
  doneSegments: number;
  /** Work position of the tool in mm, null when unknown. */
  toolX: number | null;
  toolY: number | null;
  /** The marker is the simulated tool (other color). */
  simulating?: boolean;
  /** The render loop only runs while the screen is visible. */
  active: boolean;
  /** Text shown over the empty canvas. */
  emptyText: string;
  /** Rendered in the top left corner (the 2D/3D switch of the preview card). */
  corner?: React.ReactNode;
}

interface Palette {
  rapid: string;
  cut: string;
  done: string;
  tool: string;
  sim: string;
  bbox: string;
  grid: string;
  axisX: string;
  axisY: string;
  background: string;
}

const readPalette = (el: Element): Palette => {
  const css = getComputedStyle(el);
  const get = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    rapid: get('--t-text-muted', '#666'),
    cut: get('--t-info-text', '#0b4fb3'),
    done: get('--t-ok-text', '#146c34'),
    tool: get('--t-warn-text', '#ffc233'),
    sim: get('--t-axis-a', '#c4a2ff'),
    bbox: get('--t-border-strong', '#bbb'),
    grid: get('--t-border', '#ddd'),
    axisX: get('--t-axis-x', '#f66'),
    axisY: get('--t-axis-y', '#3c9'),
    background: get('--t-surface-sunk', '#e4e9f4')
  };
};

/**
 * Lightweight 2D top view of the loaded program (the fallback of the 3D view and its alternative on weak devices): rapids dashed, cuts solid, finished moves in the "ok" color and a
 * marker at the live tool position. Pinch zooms, one finger pans (on this canvas only, `touch-action: none`);
 * the Fit button resets. Drawing is coalesced into one requestAnimationFrame and stops while the screen is hidden.
 */
class ToolpathPreview extends React.PureComponent<Props> {
  private canvas = React.createRef<HTMLCanvasElement>();

  private box = React.createRef<HTMLDivElement>();

  private size: Size = { width: 0, height: 0 };

  private dpr = 1;

  private view: View = FIT_VIEW;

  private frame = 0;

  private dirty = true;

  /** The numbers drawn in the last frame (test hook `data-scale-labels`). */
  private scaleText: { unit: ScaleUnit; step: number; x: string[]; y: string[] } | null = null;

  private observer: ResizeObserver | null = null;

  private colorObserver: MutationObserver | null = null;

  private pointers = new Map<number, Point>();

  private gesture: { view: View; mid: Point; dist: number } | null = null;

  componentDidMount() {
    const box = this.box.current;
    if (box && typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.measure());
      this.observer.observe(box);
    } else {
      window.addEventListener('resize', this.measure);
    }
    // Light/dark switch: the colors come from CSS variables, so repaint when the mode attribute changes.
    this.colorObserver = new MutationObserver(() => this.invalidate());
    this.colorObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-mode'] });
    this.measure();
  }

  componentDidUpdate(prev: Props) {
    if (prev.toolpath !== this.props.toolpath) {
      this.view = FIT_VIEW; // a new program starts fitted
    }
    if (this.props.active && !prev.active) {
      this.measure(); // sizes read 0 while the screen was hidden
    }
    this.invalidate();
  }

  componentWillUnmount() {
    if (this.observer) {
      this.observer.disconnect();
    }
    if (this.colorObserver) {
      this.colorObserver.disconnect();
    }
    window.removeEventListener('resize', this.measure);
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private measure = () => {
    const box = this.box.current;
    const canvas = this.canvas.current;
    if (!box || !canvas) {
      return;
    }
    const width = box.clientWidth;
    const height = box.clientHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (width === this.size.width && height === this.size.height && dpr === this.dpr) {
      return;
    }
    this.size = { width, height };
    this.dpr = dpr;
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    this.invalidate();
  };

  private invalidate() {
    this.dirty = true;
    if (!this.frame && this.props.active) {
      this.frame = requestAnimationFrame(this.paint);
    }
  }

  private paint = () => {
    this.frame = 0;
    const canvas = this.canvas.current;
    if (!canvas || !this.dirty || !this.props.active) {
      return;
    }
    this.dirty = false;
    const ctx = canvas.getContext('2d');
    const { width, height } = this.size;
    if (!ctx || width === 0 || height === 0) {
      return;
    }
    const { toolpath, doneSegments, toolX, toolY, simulating } = this.props;
    const palette = readPalette(canvas);
    const markerColor = simulating ? palette.sim : palette.tool;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const bbox = toolpath ? toolpath.bbox : null;
    const proj = projection(bbox, this.size, this.view);

    // faint dot grid: the canvas reads as a screen even when nothing is loaded
    ctx.fillStyle = palette.grid;
    for (let gx = 20; gx < width; gx += 28) {
      for (let gy = 20; gy < height; gy += 28) {
        ctx.fillRect(gx, gy, 2, 2);
      }
    }

    if (toolpath && bbox) {
      ctx.strokeStyle = palette.bbox;
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 4]);
      const x0 = proj.x(bbox.min.x);
      const y0 = proj.y(bbox.max.y);
      ctx.strokeRect(x0, y0, proj.x(bbox.max.x) - x0, proj.y(bbox.min.y) - y0);
      ctx.setLineDash([]);

      const { segments, kinds, count } = toolpath;
      const stroke = (from: number, to: number, kind: number, color: string, dash: number[], widthPx: number) => {
        ctx.beginPath();
        for (let i = from; i < to; ++i) {
          if (kinds[i] === kind) {
            ctx.moveTo(proj.x(segments[i * 4]), proj.y(segments[i * 4 + 1]));
            ctx.lineTo(proj.x(segments[i * 4 + 2]), proj.y(segments[i * 4 + 3]));
          }
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = widthPx;
        ctx.setLineDash(dash);
        ctx.stroke();
      };
      const done = Math.min(doneSegments, count);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      // remaining first, finished moves on top in the done color
      stroke(done, count, 0, palette.rapid, [6, 6], 1.5);
      stroke(done, count, KIND_CUT, palette.cut, [], 2.5);
      stroke(0, done, 0, palette.done, [6, 6], 1.5);
      stroke(0, done, KIND_CUT, palette.done, [], 3);
      ctx.setLineDash([]);
    }

    if (toolpath && toolX !== null && toolY !== null && Number.isFinite(toolX) && Number.isFinite(toolY)) {
      const px = proj.x(toolX);
      const py = proj.y(toolY);
      // crosshair first, then the glowing marker on top
      ctx.beginPath();
      ctx.moveTo(px - 18, py);
      ctx.lineTo(px + 18, py);
      ctx.moveTo(px, py - 18);
      ctx.lineTo(px, py + 18);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = markerColor;
      ctx.stroke();
      ctx.save();
      ctx.shadowColor = markerColor;
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.arc(px, py, 8, 0, Math.PI * 2);
      ctx.fillStyle = markerColor;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(px, py, 13, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = markerColor;
      ctx.globalAlpha = 0.55;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    this.paintScale(ctx, palette, proj, toolpath);
    this.paintGizmo(ctx, palette);
  };

  /** DOM rectangles (switch, badge, Fit key) in canvas px that scale numbers keep clear of. */
  private obstacles(): Rect[] {
    const box = this.box.current;
    if (!box) {
      return [];
    }
    const origin = box.getBoundingClientRect();
    return Array.from(box.querySelectorAll('[data-scale-obstacle]')).map((el) => {
      const rect = el.getBoundingClientRect();
      return { x: rect.left - origin.left - 4, y: rect.top - origin.top - 4, w: rect.width + 8, h: rect.height + 8 };
    });
  }

  /**
   * Numbers along the bottom (X) and left (Y) edge in cm (inch for G20), at the position of the pan/zoom view. The step
   * follows the zoom (1-2-5, at least SCALE_GAP_PX apart); the unit is added to the last number of each axis.
   */
  private paintScale(ctx: CanvasRenderingContext2D, palette: Palette, proj: Projection, toolpath: ToolpathData | null) {
    const { width, height } = this.size;
    const unit: ScaleUnit = scaleUnit(toolpath ? toolpath.inch : false);
    const step = spacingLabelStep(proj.scale, unit, SCALE_GAP_PX);
    const decimals = decimalsFor(step);
    const locale = i18next.language || 'en';
    const x0 = proj.x(0);
    const y0 = proj.y(0);
    const xs = ticksInRange((0 - x0) / proj.scale, (width - x0) / proj.scale, step, unit);
    const ys = ticksInRange((y0 - height) / proj.scale, y0 / proj.scale, step, unit);

    ctx.font = `800 ${SCALE_FONT_PX}px sans-serif`;
    ctx.textBaseline = 'middle';
    const edge = 6;
    const textHeight = SCALE_FONT_PX + 2;
    interface Item { text: string; x: number; y: number; axis: 'x' | 'y'; rect: Rect }
    const items: Item[] = [];
    xs.forEach((tick) => {
      const text = formatTick(tick.value, decimals, locale);
      const w = ctx.measureText(`${text} ${unit}`).width;
      const x = proj.x(tick.mm);
      items.push({ text, x, y: height - edge - textHeight / 2, axis: 'x', rect: { x: x - w / 2, y: height - edge - textHeight, w, h: textHeight } });
    });
    ys.forEach((tick) => {
      const text = formatTick(tick.value, decimals, locale);
      const w = ctx.measureText(`${text} ${unit}`).width;
      const y = proj.y(tick.mm);
      items.push({ text, x: edge, y, axis: 'y', rect: { x: edge, y: y - textHeight / 2, w, h: textHeight } });
    });
    const shown = pickVisible(items.map((item) => item.rect), { x: 0, y: 0, w: width, h: height }, this.obstacles());
    const visible = items.filter((_, i) => shown[i]);
    const lastX = visible.filter((item) => item.axis === 'x').pop();
    const lastY = visible.filter((item) => item.axis === 'y').pop();

    visible.forEach((item) => {
      const color = item.axis === 'x' ? palette.axisX : palette.axisY;
      const label = item === lastX || item === lastY ? `${item.text} ${unit}` : item.text;
      ctx.textAlign = item.axis === 'x' ? 'center' : 'left';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = palette.background;
      ctx.strokeText(label, item.x, item.y);
      ctx.fillStyle = color;
      ctx.fillText(label, item.x, item.y);
    });
    this.scaleText = {
      unit,
      step,
      x: visible.filter((item) => item.axis === 'x').map((item) => item.text),
      y: visible.filter((item) => item.axis === 'y').map((item) => item.text)
    };
    const root = this.box.current;
    if (root) {
      root.setAttribute('data-scale-labels', JSON.stringify(this.scaleText));
    }
  }

  /** Axis gizmo in the lower left corner: X to the right (red), Y up (green), as the top view is oriented. */
  private paintGizmo(ctx: CanvasRenderingContext2D, palette: Palette) {
    const ox = 62;
    const oy = this.size.height - 46;
    const len = 34;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.font = '800 13px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const arm = (dx: number, dy: number, color: string, label: string) => {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + dx * len, oy + dy * len);
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = color;
      ctx.fillText(label, ox + dx * (len + 12), oy + dy * (len + 12));
    };
    arm(1, 0, palette.axisX, 'X');
    arm(0, -1, palette.axisY, 'Y');
  }

  private local(event: React.PointerEvent): Point {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private beginGesture() {
    const points = Array.from(this.pointers.values());
    if (points.length === 0) {
      this.gesture = null;
      return;
    }
    this.gesture = points.length >= 2
      ? { view: this.view, mid: midpoint(points[0], points[1]), dist: distance(points[0], points[1]) }
      : { view: this.view, mid: points[0], dist: 0 };
  }

  private handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!this.props.toolpath) {
      return;
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // capture is best effort (synthetic or already released pointers)
    }
    this.pointers.set(event.pointerId, this.local(event));
    this.beginGesture();
  };

  private handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!this.pointers.has(event.pointerId) || !this.gesture) {
      return;
    }
    this.pointers.set(event.pointerId, this.local(event));
    const points = Array.from(this.pointers.values());
    const { view, mid, dist } = this.gesture;
    this.view = points.length >= 2
      ? gestureView(view, mid, dist, midpoint(points[0], points[1]), distance(points[0], points[1]), this.size)
      : gestureView(view, mid, 1, points[0], 1, this.size);
    this.invalidate();
  };

  private handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (this.pointers.delete(event.pointerId)) {
      this.beginGesture(); // the remaining finger continues as a pan from where the view is now
    }
  };

  private handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!this.props.toolpath) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    this.view = gestureView(this.view, at, 1, at, event.deltaY < 0 ? 1.15 : 1 / 1.15, this.size);
    this.invalidate();
  };

  private fit = () => {
    this.view = FIT_VIEW;
    this.invalidate();
  };

  render() {
    const { toolpath, emptyText, corner } = this.props;
    return (
      <>
        <div
          ref={this.box}
          className={styles.root}
          data-testid="tablet-run-preview-2d"
          data-segments={toolpath ? toolpath.count : 0}
          onPointerDown={this.handlePointerDown}
          onPointerMove={this.handlePointerMove}
          onPointerUp={this.handlePointerEnd}
          onPointerCancel={this.handlePointerEnd}
          onWheel={this.handleWheel}
        >
          <canvas
            ref={this.canvas}
            className={styles.canvas}
            aria-label={i18n._('Toolpath preview, top view')}
          />
          {!toolpath && <div className={styles.empty} data-testid="tablet-run-preview-empty">{emptyText}</div>}
          {corner && (
            <div className={styles.corner} data-scale-obstacle onPointerDown={(event) => event.stopPropagation()}>{corner}</div>
          )}
          {toolpath && (
            <div className={styles.fit} data-scale-obstacle>
              <TouchButton
                size="md" variant="secondary" icon="refresh"
                data-testid="tablet-run-preview-fit"
                onClick={this.fit}
                // the button sits on the gesture surface: keep its taps out of the pan logic
                onPointerDown={(event) => event.stopPropagation()}
              >
                {i18n._('Fit')}
              </TouchButton>
            </div>
          )}
        </div>
      </>
    );
  }
}

export default ToolpathPreview;
