import React from 'react';
import i18n from 'app/lib/i18n';
import { Card, SegmentedControl, TouchButton } from '../../ui';
import cx from '../../lib/cx';
import PreviewPanel from './PreviewPanel';
import { formatDuration } from './lib/progress';
import { PlaybackClock, SIM_SPEEDS, type SimSpeed } from 'app/lib/gcode-sim/playback';
import { readSimSpeed, writeSimSpeed } from './lib/playback';
import {
  DEFAULT_RAPID_RATE, buildTimeModel, nextLineTime, previousLineTime, sampleAt,
  type RapidRates, type SimSample, type TimeModel
} from 'app/lib/gcode-sim/simulation';
import type { ToolpathData } from 'app/lib/gcode-sim/toolpath';
import styles from './SimPreview.styl';

/** Resolution of the scrubber (the range input works on integers). */
const SCRUB_STEPS = 1000;

interface Props {
  toolpath: ToolpathData | null;
  /** The source lines `toolpath` was built from. */
  lines: string[] | null;
  /** $110..$112 (mm/min); all null when the controller did not report them. */
  rapidX: number | null;
  rapidY: number | null;
  rapidZ: number | null;
  /** A program is loaded, no job runs and the machine is not moving: a simulation may exist. */
  canSimulate: boolean;
  /** The Run screen is visible. */
  active: boolean;
  /** Live machine position and progress, shown while no simulation runs. */
  doneSegments: number;
  toolX: number | null;
  toolY: number | null;
  toolZ: number | null;
  emptyText: string;
  /** Job progress strip shown at the top while the preview is enlarged. */
  expandedInfo?: React.ReactNode;
}

interface State {
  /** The preview covers the Run screen (the status bar and the control bar stay visible). */
  expanded: boolean;
  on: boolean;
  playing: boolean;
  sample: SimSample | null;
  speed: SimSpeed;
  /** The speed chips are open (a popover, so the bar stays low on small screens). */
  speedOpen: boolean;
}

/**
 * The preview card plus, in simulation mode, the playback bar. The simulation is a visual dry run: it only feeds the
 * preview (progress coloring and tool marker) from a clock and never sends anything to the controller. The clock
 * drives a requestAnimationFrame loop only while playing; otherwise the preview renders on demand as before.
 */
class SimPreview extends React.Component<Props, State> {
  state: State = { expanded: false, on: false, playing: false, sample: null, speed: readSimSpeed(), speedOpen: false };

  private model: TimeModel | null = null;

  private clock: PlaybackClock | null = null;

  private frame = 0;

  /** The drag on the scrubber paused a running simulation: resume afterwards. */
  private resumeAfterScrub = false;

  componentDidUpdate(prev: Props) {
    if (this.state.expanded && !this.props.active) {
      this.setState({ expanded: false });
    }
    if (!this.state.on) {
      return;
    }
    const { canSimulate, toolpath, active } = this.props;
    if (!canSimulate || prev.toolpath !== toolpath) {
      this.exit(); // a real job started, the machine moves, or another program was loaded
    } else if (!active && prev.active) {
      this.pause();
    }
  }

  componentWillUnmount() {
    document.removeEventListener('keydown', this.handleKey);
    cancelAnimationFrame(this.frame);
    document.removeEventListener('visibilitychange', this.handleVisibility);
  }

  private handleKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      this.setExpanded(false);
    }
  };

  private setExpanded(expanded: boolean) {
    if (expanded === this.state.expanded) {
      return;
    }
    if (expanded) {
      document.addEventListener('keydown', this.handleKey);
    } else {
      document.removeEventListener('keydown', this.handleKey);
    }
    this.setState({ expanded });
  }

  private toggleExpanded = () => this.setExpanded(!this.state.expanded);

  private handleVisibility = () => {
    if (document.hidden) {
      this.pause();
    }
  };

  private now(): number {
    return performance.now();
  }

  private rapid(): RapidRates | null {
    const { rapidX, rapidY, rapidZ } = this.props;
    return rapidX === null && rapidY === null && rapidZ === null ? null : { x: rapidX, y: rapidY, z: rapidZ };
  }

  private start = () => {
    const { toolpath, lines, canSimulate } = this.props;
    if (!toolpath || !lines || !canSimulate || toolpath.count === 0 || this.state.on) {
      return;
    }
    this.model = buildTimeModel(toolpath, lines, this.rapid());
    this.clock = new PlaybackClock(this.model.total, this.state.speed);
    this.clock.play(this.now());
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.setState({ on: true, playing: true, sample: sampleAt(this.model, toolpath, 0) });
    this.schedule();
  };

  private exit = () => {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.model = null;
    this.clock = null;
    this.resumeAfterScrub = false;
    this.setState({ on: false, playing: false, sample: null, speedOpen: false });
  };

  private schedule() {
    if (!this.frame) {
      this.frame = requestAnimationFrame(this.tick);
    }
  }

  private tick = () => {
    this.frame = 0;
    if (!this.clock) {
      return;
    }
    this.publish();
    if (this.clock.playing) {
      this.schedule();
    }
  };

  /** Pushes the clock's time to the view; the only place the sample changes while playing. */
  private publish() {
    const { toolpath } = this.props;
    if (!this.clock || !this.model || !toolpath) {
      return;
    }
    const time = this.clock.read(this.now());
    this.setState({ sample: sampleAt(this.model, toolpath, time), playing: this.clock.playing });
  }

  private play() {
    if (this.clock) {
      this.clock.play(this.now());
      this.setState({ playing: true });
      this.schedule();
    }
  }

  private pause() {
    if (this.clock && this.clock.playing) {
      this.clock.pause(this.now());
      cancelAnimationFrame(this.frame);
      this.frame = 0;
      this.publish();
    }
  }

  private toggle = () => {
    if (this.clock && this.clock.playing) {
      this.pause();
    } else {
      this.play();
    }
  };

  private seek(seconds: number) {
    if (!this.clock) {
      return;
    }
    this.clock.seek(seconds, this.now());
    this.publish();
    if (this.clock.playing) {
      this.schedule();
    }
  }

  private stepBack = () => {
    if (this.clock && this.model) {
      this.pause();
      this.seek(previousLineTime(this.model, this.clock.read(this.now())));
    }
  };

  private stepForward = () => {
    if (this.clock && this.model) {
      this.pause();
      this.seek(nextLineTime(this.model, this.clock.read(this.now())));
    }
  };

  private setSpeed = (speed: SimSpeed) => {
    writeSimSpeed(speed);
    if (this.clock) {
      this.clock.setSpeed(speed, this.now());
    }
    this.setState({ speed, speedOpen: false });
  };

  private toggleSpeed = () => this.setState((state) => ({ speedOpen: !state.speedOpen }));

  private scrub = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (this.model) {
      this.seek((Number(event.target.value) / SCRUB_STEPS) * this.model.total);
    }
  };

  private scrubStart = () => {
    if (this.clock && this.clock.playing) {
      this.resumeAfterScrub = true;
      this.pause();
    }
  };

  private scrubEnd = () => {
    if (this.resumeAfterScrub) {
      this.resumeAfterScrub = false;
      this.play();
    }
  };

  private renderBar() {
    const { lines } = this.props;
    const { sample, playing, speed, speedOpen } = this.state;
    const model = this.model;
    if (!sample || !model) {
      return null;
    }
    const lineCount = model.lineEnd.length;
    const lineText = lines && sample.line >= 0 ? (lines[sample.line] || '').trim() : '';
    const ended = !playing && model.total > 0 && sample.time >= model.total;
    const state = playing ? 'playing' : 'paused';
    const progress = model.total > 0 ? sample.time / model.total : 0;
    const estimate = model.rapidAssumed
      ? i18n._('Estimate, rapids assumed')
      : i18n._('Estimate');
    const detail = [
      i18n._('The estimate ignores acceleration; the real run takes longer.'),
      model.rapidAssumed ? i18n._('Rapids use {{- rate}} mm/min because the machine settings are not known.', { rate: DEFAULT_RAPID_RATE }) : '',
      model.inverseTime ? i18n._('Inverse time feed (G93) is used.') : '',
      model.perRevolution ? i18n._('Feed per revolution (G95) is treated as feed per minute.') : '',
    ].filter(Boolean).join(' ');
    return (
      <Card
        tone="raised" padding="sm" className={styles.bar}
        data-testid="tablet-run-sim" aria-label={i18n._('Simulation')}
        data-state={state}
        data-time={sample.time.toFixed(3)}
        data-total={model.total.toFixed(3)}
        data-progress={progress.toFixed(4)}
        data-line={sample.line + 1}
        data-speed={speed}
        data-ended={ended ? '1' : '0'}
      >
        <div className={styles.lineRow}>
          <span className={styles.lineNo} data-testid="tablet-run-sim-line">
            {i18n._('Line {{- current}} / {{- total}}', { current: sample.line + 1, total: lineCount })}
          </span>
          <code className={styles.lineText} data-testid="tablet-run-sim-code" title={lineText}>{lineText || ' '}</code>
        </div>
        <div className={styles.scrubRow}>
          <input
            type="range" className={styles.scrub}
            min={0} max={SCRUB_STEPS} step={1}
            value={Math.round(progress * SCRUB_STEPS)}
            aria-label={i18n._('Simulation position')}
            data-testid="tablet-run-sim-scrub"
            onChange={this.scrub}
            onPointerDown={this.scrubStart}
            onPointerUp={this.scrubEnd}
            onPointerCancel={this.scrubEnd}
          />
          <div className={styles.time} title={detail}>
            <span className={styles.timeValue} data-testid="tablet-run-sim-time">
              {`${formatDuration(sample.time * 1000)} / ${formatDuration(model.total * 1000)}`}
            </span>
            <span className={styles.estimate} data-testid="tablet-run-sim-estimate">{estimate}</span>
          </div>
        </div>
        <div className={styles.controls}>
          <div className={styles.transport}>
            <TouchButton
              size="md" variant="secondary" icon="stepBack"
              aria-label={i18n._('Previous line')} data-testid="tablet-run-sim-back"
              onClick={this.stepBack}
            />
            <TouchButton
              size="md" variant="primary" icon={playing ? 'pause' : 'run'}
              aria-label={playing ? i18n._('Pause') : i18n._('Play')}
              data-testid="tablet-run-sim-play" onClick={this.toggle}
            />
            <TouchButton
              size="md" variant="secondary" icon="stepForward"
              aria-label={i18n._('Next line')} data-testid="tablet-run-sim-forward"
              onClick={this.stepForward}
            />
            <TouchButton
              size="md" variant="secondary" icon="stop"
              aria-label={i18n._('Stop')}
              data-testid="tablet-run-sim-stop" onClick={this.exit}
            />
          </div>
          <div className={styles.speedBox}>
            <TouchButton
              size="md" variant="secondary" pressed={speedOpen}
              aria-label={i18n._('Simulation speed')} aria-expanded={speedOpen}
              data-testid="tablet-run-sim-speed-toggle" onClick={this.toggleSpeed}
            >
              {`${speed}×`}
            </TouchButton>
            {speedOpen && (
              <SegmentedControl<SimSpeed>
                className={styles.speeds}
                aria-label={i18n._('Simulation speed')}
                data-testid="tablet-run-sim-speed"
                fill={false}
                value={speed}
                onChange={this.setSpeed}
                options={SIM_SPEEDS.map((value) => ({ value, label: `${value}×`, testId: `tablet-run-sim-speed-${value}` }))}
              />
            )}
          </div>
        </div>
      </Card>
    );
  }

  render() {
    const { toolpath, canSimulate, active, doneSegments, toolX, toolY, toolZ, emptyText, expandedInfo } = this.props;
    const { on, sample, expanded } = this.state;
    const simulating = on && sample !== null;
    const action = (
      <TouchButton
        size="md" variant="secondary" icon="run"
        disabled={!canSimulate || !toolpath || toolpath.count === 0}
        data-testid="tablet-run-sim-start"
        onClick={this.start}
        // the button floats over the gesture surface of the preview
        onPointerDown={(event) => event.stopPropagation()}
      >
        {i18n._('Simulate')}
      </TouchButton>
    );
    return (
      <div
        className={cx(styles.root, { [styles.expanded]: expanded })}
        data-testid="tablet-run-preview-root"
        data-expanded={expanded ? '1' : '0'}
      >
        {expanded && expandedInfo}
        <div className={styles.preview}>
          <PreviewPanel
            toolpath={toolpath}
            doneSegments={simulating ? sample.done : doneSegments}
            toolX={simulating ? sample.x : toolX}
            toolY={simulating ? sample.y : toolY}
            toolZ={simulating ? sample.z : toolZ}
            active={active}
            emptyText={emptyText}
            simulating={simulating}
            simulateAction={toolpath ? action : null}
            expanded={expanded}
            onToggleExpand={this.toggleExpanded}
          />
        </div>
        {simulating && this.renderBar()}
      </div>
    );
  }
}

export default SimPreview;
