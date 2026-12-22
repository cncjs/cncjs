import React from 'react';
import { Button, ButtonGroup } from 'app/components/Buttons';
import { formatDuration } from 'app/lib/gcode-sim/format';
import {
  PlaybackClock, SIM_SPEEDS, isSimSpeed, readSimSpeed, writeSimSpeed, type SimSpeed
} from 'app/lib/gcode-sim/playback';
import {
  DEFAULT_RAPID_RATE, buildTimeModel, nextLineTime, previousLineTime, sampleAt,
  type RapidRates, type SimSample, type TimeModel
} from 'app/lib/gcode-sim/simulation';
import i18n from 'app/lib/i18n';
import { getSimulationSource, lineFraction, type SimulationSource } from './simulationView';
import styles from './simulation-bar.styl';

/** Own key: the tablet UI stores its speed separately. */
export const DESKTOP_SIM_SPEED_KEY = 'cncjs.desktop.simSpeed';

const TRANSPORT_STYLE = { minWidth: 0, padding: '4px 10px' };

/** Resolution of the scrubber (the range input works on integers). */
const SCRUB_STEPS = 1000;

/** What the 3D visualizer needs to show the simulation (see `Visualizer.setSimulation`). */
export interface SimulationFrame {
  x: number;
  y: number;
  z: number;
  line: number;
  fraction: number;
}

export interface SimulationTarget {
  setSimulation(frame: SimulationFrame | null): void;
}

interface Props {
  /** The G-code text the visualizer shows. */
  content: string;
  /** The simulation may run (same rule as the tablet, plus the 3D view being visible). */
  enabled: boolean;
  rapidX: number | null;
  rapidY: number | null;
  rapidZ: number | null;
  getTarget: () => SimulationTarget | null;
  onExit: () => void;
}

interface State {
  playing: boolean;
  sample: SimSample | null;
  speed: SimSpeed;
}

/**
 * Playback bar of the G-code simulation in the desktop visualizer. A visual dry run: the clock feeds the 3D view
 * (ghost pointer and progress coloring) and never sends anything to the controller. The requestAnimationFrame loop
 * only runs while playing. Mounting the bar starts the simulation; unmounting ends it and restores the live view.
 */
class SimulationBar extends React.Component<Props, State> {
  state: State = { playing: false, sample: null, speed: readSimSpeed(DESKTOP_SIM_SPEED_KEY) };

  private source: SimulationSource | null = null;

  private model: TimeModel | null = null;

  private clock: PlaybackClock | null = null;

  private frame = 0;

  private resumeAfterScrub = false;

  componentDidMount() {
    const { content, enabled } = this.props;
    if (!enabled) {
      this.props.onExit();
      return;
    }
    try {
      this.source = getSimulationSource(content);
    } catch {
      this.props.onExit();
      return;
    }
    if (this.source.toolpath.count === 0) {
      this.props.onExit();
      return;
    }
    this.model = buildTimeModel(this.source.toolpath, this.source.lines, this.rapid());
    this.clock = new PlaybackClock(this.model.total, this.state.speed);
    this.clock.play(performance.now());
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.setState({ playing: true });
    this.publish();
    this.schedule();
  }

  componentDidUpdate(prev: Props) {
    const { enabled, content } = this.props;
    if (!enabled || prev.content !== content) {
      this.props.onExit(); // a job started, the machine moves, or another program was loaded
    }
  }

  componentWillUnmount() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    document.removeEventListener('visibilitychange', this.handleVisibility);
    const target = this.props.getTarget();
    if (target) {
      target.setSimulation(null);
    }
  }

  private handleVisibility = () => {
    if (document.hidden) {
      this.pause();
    }
  };

  private rapid(): RapidRates | null {
    const { rapidX, rapidY, rapidZ } = this.props;
    return rapidX === null && rapidY === null && rapidZ === null ? null : { x: rapidX, y: rapidY, z: rapidZ };
  }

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

  /** Pushes the clock's time to the bar and the 3D view; the only place the sample changes while playing. */
  private publish() {
    if (!this.clock || !this.model || !this.source) {
      return;
    }
    const sample = sampleAt(this.model, this.source.toolpath, this.clock.read(performance.now()));
    const target = this.props.getTarget();
    if (target) {
      target.setSimulation({
        x: sample.x,
        y: sample.y,
        z: sample.z,
        line: Math.max(0, sample.line),
        fraction: lineFraction(this.model, sample.time, sample.line)
      });
    }
    this.setState({ sample, playing: this.clock.playing });
  }

  private play() {
    if (this.clock) {
      this.clock.play(performance.now());
      this.setState({ playing: true });
      this.schedule();
    }
  }

  private pause() {
    if (this.clock && this.clock.playing) {
      this.clock.pause(performance.now());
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
    this.clock.seek(seconds, performance.now());
    this.publish();
    if (this.clock.playing) {
      this.schedule();
    }
  }

  private stepBack = () => {
    if (this.clock && this.model) {
      this.pause();
      this.seek(previousLineTime(this.model, this.clock.read(performance.now())));
    }
  };

  private stepForward = () => {
    if (this.clock && this.model) {
      this.pause();
      this.seek(nextLineTime(this.model, this.clock.read(performance.now())));
    }
  };

  private changeSpeed = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const speed = Number(event.target.value);
    if (!isSimSpeed(speed)) {
      return;
    }
    writeSimSpeed(DESKTOP_SIM_SPEED_KEY, speed);
    if (this.clock) {
      this.clock.setSpeed(speed, performance.now());
    }
    this.setState({ speed });
  };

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

  render() {
    const { sample, playing, speed } = this.state;
    const model = this.model;
    const source = this.source;
    if (!sample || !model || !source) {
      return null;
    }
    const lineCount = model.lineEnd.length;
    const lineText = sample.line >= 0 ? (source.lines[sample.line] || '').trim() : '';
    const ended = !playing && model.total > 0 && sample.time >= model.total;
    const progress = model.total > 0 ? sample.time / model.total : 0;
    const estimate = model.rapidAssumed ? i18n._('Estimate, rapids assumed') : i18n._('Estimate');
    const detail = [
      i18n._('The estimate ignores acceleration; the real run takes longer.'),
      model.rapidAssumed ? i18n._('Rapids use {{rate}} mm/min because the machine settings are not known.', { rate: DEFAULT_RAPID_RATE }) : '',
      model.inverseTime ? i18n._('Inverse time feed (G93) is used.') : '',
      model.perRevolution ? i18n._('Feed per revolution (G95) is treated as feed per minute.') : ''
    ].filter(Boolean).join(' ');

    return (
      <>
        <div
          className={styles.bar}
          role="group"
          aria-label={i18n._('Simulation')}
          data-testid="sim-bar"
          data-state={playing ? 'playing' : 'paused'}
          data-time={sample.time.toFixed(3)}
          data-total={model.total.toFixed(3)}
          data-progress={progress.toFixed(4)}
          data-line={sample.line + 1}
          data-speed={speed}
          data-ended={ended ? '1' : '0'}
        >
          <div className={styles.badge} data-testid="sim-badge">
            <i aria-hidden="true" className="fa fa-flask" />
            {i18n._('SIMULATION')}
          </div>
          <div className={styles.row}>
            <ButtonGroup btnSize="sm" btnStyle="flat" className={styles.transport} innerRef={null}>
              <Button
                aria-label={i18n._('Previous line')} title={i18n._('Previous line')}
                data-testid="sim-back" style={TRANSPORT_STYLE} onClick={this.stepBack}
              >
                <i aria-hidden="true" className="fa fa-fw fa-step-backward" />
              </Button>
              <Button
                aria-label={playing ? i18n._('Pause') : i18n._('Play')}
                title={playing ? i18n._('Pause') : i18n._('Play')}
                data-testid="sim-play" style={TRANSPORT_STYLE} onClick={this.toggle}
              >
                <i aria-hidden="true" className={playing ? 'fa fa-fw fa-pause' : 'fa fa-fw fa-play'} />
              </Button>
              <Button
                aria-label={i18n._('Next line')} title={i18n._('Next line')}
                data-testid="sim-forward" style={TRANSPORT_STYLE} onClick={this.stepForward}
              >
                <i aria-hidden="true" className="fa fa-fw fa-step-forward" />
              </Button>
              <Button
                aria-label={i18n._('Stop')} title={i18n._('Stop')}
                data-testid="sim-stop" style={TRANSPORT_STYLE} onClick={this.props.onExit}
              >
                <i aria-hidden="true" className="fa fa-fw fa-stop" />
              </Button>
            </ButtonGroup>
            <input
              type="range" className={styles.scrub}
              min={0} max={SCRUB_STEPS} step={1}
              value={Math.round(progress * SCRUB_STEPS)}
              aria-label={i18n._('Simulation position')}
              data-testid="sim-scrub"
              onChange={this.scrub}
              onPointerDown={this.scrubStart}
              onPointerUp={this.scrubEnd}
              onPointerCancel={this.scrubEnd}
            />
            <div className={styles.time} title={detail}>
              <span className={styles.timeValue} data-testid="sim-time">
                {`${formatDuration(sample.time * 1000)} / ${formatDuration(model.total * 1000)}`}
              </span>
              <span className={styles.estimate} data-testid="sim-estimate">{estimate}</span>
            </div>
            <select
              className={`form-control input-sm ${styles.speed}`}
              value={speed}
              aria-label={i18n._('Simulation speed')}
              title={i18n._('Simulation speed')}
              data-testid="sim-speed"
              onChange={this.changeSpeed}
            >
              {SIM_SPEEDS.map((value) => (
                <option key={value} value={value}>{`${value}×`}</option>
              ))}
            </select>
          </div>
          <div className={styles.lineRow}>
            <span className={styles.lineNo} data-testid="sim-line">
              {i18n._('Line {{current}} / {{total}}', { current: sample.line + 1, total: lineCount })}
            </span>
            <code className={styles.lineText} data-testid="sim-code" title={lineText}>{lineText || ' '}</code>
          </div>
        </div>
      </>
    );
  }
}

export default SimulationBar;
