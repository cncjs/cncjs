import React from 'react';
import i18n from 'app/lib/i18n';
import connectMachine from 'app/lib/machine/connectMachine';
import { typedController } from 'app/lib/controller';
import type { MachineState } from 'app/lib/machine';
import classNames from '../../lib/cx';
import { getBrowserStorage, type KeyValueStorage } from '../../lib/storage';
import { tabletPrefs, type TabletPrefs } from '../../lib/prefs';
import {
  AxisBadge, Card, ConfirmDialog, Dial, dialGeometry, HoldButton, InlineMessage, NumberDisplay, Rocker, SegmentedControl, TouchButton, showToast,
  type DialKeyGeometry,
} from '../../ui';
import type { ScreenProps } from '../types';
import {
  CONTINUOUS_REPEAT_MS,
  buildContinuousStart, buildGoToZeroCommand, buildStepJog, buildZeroCommand, formatWord, fromMm, getAvailability,
  loadPrefs, savePrefs, selectedPreset,
  type Availability, type Direction, type DisabledReason, type DroAxis, type JogAxis, type JogMode, type JogPrefs,
  type PrimaryPosition, type TravelLimits, type Units,
} from './jogLogic';
import { ContinuousJog, type ServerError } from './continuousJog';
import { fitDial } from './fitDial';
import MachineActions from '../../shell/MachineActions';
import ProbeSheet from './ProbeSheet';
import styles from './index.styl';

type Pos = { x: number; y: number; z: number; a?: number } | null;

interface JogMachineProps {
  isOpen: boolean;
  controllerType: string;
  activeState: string;
  workflowState: string;
  units: Units;
  wcs: string;
  distanceMode: string;
  workPosition: Pos;
  machinePosition: Pos;
  softLimits: boolean;
  maxTravel: TravelLimits['maxTravel'];
  homingEnabled: boolean;
  /** The probe input is triggered (`Pn:P`). */
  probeActive: boolean;
}

type Props = ScreenProps & JogMachineProps;

type Confirm = 'goto-z' | 'zero-all' | null;

interface State {
  prefs: JogPrefs;
  /** Editable presets and DRO decimals from the Settings screen. */
  tablet: TabletPrefs;
  confirm: Confirm;
  probeOpen: boolean;
  /** Diameter of the jog dial, from the space the pad area has (see fitPad). */
  dialSize: number | null;
}

interface PadButton {
  axis: JogAxis;
  direction: Direction;
  testId: string;
  glyph: string;
  label: string;
  ariaLabel: () => string;
}

// Labels are functions so they are translated at render time, after i18n is initialised.
const PAD_BUTTONS: PadButton[] = [
  {
    axis: 'y', direction: 1, testId: 'tablet-jog-y-plus', glyph: '↑', label: 'Y+', ariaLabel: () => i18n._('Jog Y plus'),
  },
  {
    axis: 'x', direction: -1, testId: 'tablet-jog-x-minus', glyph: '←', label: 'X−', ariaLabel: () => i18n._('Jog X minus'),
  },
  {
    axis: 'x', direction: 1, testId: 'tablet-jog-x-plus', glyph: '→', label: 'X+', ariaLabel: () => i18n._('Jog X plus'),
  },
  {
    axis: 'y', direction: -1, testId: 'tablet-jog-y-minus', glyph: '↓', label: 'Y−', ariaLabel: () => i18n._('Jog Y minus'),
  },
  {
    axis: 'z', direction: 1, testId: 'tablet-jog-z-plus', glyph: '↑', label: 'Z+', ariaLabel: () => i18n._('Jog Z plus'),
  },
  {
    axis: 'z', direction: -1, testId: 'tablet-jog-z-minus', glyph: '↓', label: 'Z−', ariaLabel: () => i18n._('Jog Z minus'),
  },
];

const reasonText = (reason: DisabledReason, activeState: string, controllerType: string): string => {
  switch (reason) {
  case 'offline':
    return i18n._('Not connected. Use the connection chip in the status bar.');
  case 'unsupported':
    return i18n._('Jogging needs a Grbl controller, this one is {{- type}}.', { type: controllerType });
  case 'alarm':
    return i18n._('The machine is in Alarm. Unlock or home it before jogging.');
  case 'running':
    return i18n._('A program is running. Jogging is off until it finishes.');
  case 'unknown':
    return i18n._('Waiting for the first status report from the machine.');
  default:
    return i18n._('Jogging is off while the machine is {{- state}}.', { state: activeState });
  }
};

const droAxes = (position: Pos): DroAxis[] => {
  const axes: DroAxis[] = ['x', 'y', 'z'];
  if (position && typeof position.a === 'number') {
    axes.push('a');
  }
  return axes;
};

class JogScreen extends React.PureComponent<Props, State> {
  private storage: KeyValueStorage | null = getBrowserStorage();

  state: State = {
    prefs: loadPrefs(this.storage, tabletPrefs.get()),
    tablet: tabletPrefs.get(),
    confirm: null,
    probeOpen: false,
    dialSize: null,
  };

  private unsubscribePrefs: (() => void) | null = null;

  private padRef = React.createRef<HTMLDivElement>();

  private padObserver: ResizeObserver | null = null;

  componentDidMount() {
    this.unsubscribePrefs = tabletPrefs.subscribe((tablet) => this.setState({ tablet }));
    this.fitPad();
    if (typeof ResizeObserver === 'function' && this.padRef.current) {
      this.padObserver = new ResizeObserver(() => this.fitPad());
      this.padObserver.observe(this.padRef.current);
    }
    window.addEventListener('resize', this.fitPad);
  }

  componentDidUpdate(prevProps: Props) {
    if (prevProps.orientation !== this.props.orientation || prevProps.isActive !== this.props.isActive) {
      this.fitPad();
    }
  }

  /**
   * Sizes the dial to the pad area: as big as the free width (minus the Z rocker) and, in landscape, the free height
   * allow, up to the design size. Hidden screens measure 0 and keep their last size.
   */
  private fitPad = () => {
    const pad = this.padRef.current;
    if (!pad || pad.clientWidth === 0) {
      return;
    }
    const rocker = pad.lastElementChild as HTMLElement | null;
    const gap = parseFloat(window.getComputedStyle(pad).columnGap) || 0;
    const landscape = this.props.orientation === 'landscape';
    const dialSize = fitDial({
      width: pad.clientWidth,
      height: pad.clientHeight,
      fitHeight: landscape,
      sideWidth: (rocker ? rocker.offsetWidth : 96) + gap,
      min: 180,
      max: landscape ? 352 : 440,
    });
    if (dialSize !== this.state.dialSize) {
      this.setState({ dialSize });
    }
  };

  /** The selected step/feed: the stored selection while it is still in the edited list, else the default one. */
  private selectedStep(units: Units): number {
    const { prefs, tablet } = this.state;
    return selectedPreset(tablet.stepPresets[units], prefs.step[units], tablet.defaultStep[units]);
  }

  private selectedFeed(units: Units): number {
    const { prefs, tablet } = this.state;
    return selectedPreset(tablet.feedPresets[units], prefs.feed[units], tablet.defaultFeed[units]);
  }

  /** The dead-man jog of the current hold: start, heartbeat on every tick, cancel on release. */
  private jog = new ContinuousJog(
    {
      jogStart: (params, ack) => typedController.commands.jogStart(params, ack),
      jogHeartbeat: (id) => typedController.commands.jogHeartbeat(id),
      jogCancelSession: (id) => typedController.commands.jogCancelSession(id),
      jogCancel: () => typedController.commands.jogCancel(),
    },
    (error) => this.jogRefused(error),
  );

  private availability(): Availability {
    const {
      isOpen, controllerType, activeState, workflowState,
    } = this.props;
    return getAvailability({
      isOpen, controllerType, activeState, workflowState,
    });
  }

  private limits(): TravelLimits {
    const { softLimits, homingEnabled, maxTravel, machinePosition } = this.props;
    return { softLimits, homingEnabled, maxTravel, machinePosition };
  }

  private updatePrefs(change: (prefs: JogPrefs) => JogPrefs) {
    this.setState((state) => {
      const prefs = change(state.prefs);
      savePrefs(this.storage, prefs);
      return { prefs };
    });
  }

  private setMode = (mode: JogMode) => this.updatePrefs((p) => ({ ...p, mode }));

  private setPrimary = (primary: PrimaryPosition) => this.updatePrefs((p) => ({ ...p, primary }));

  private setStep = (value: number) => {
    const { units } = this.props;
    this.updatePrefs((p) => ({ ...p, step: { ...p.step, [units]: value } }));
  };

  private setFeed = (value: number) => {
    const { units } = this.props;
    this.updatePrefs((p) => ({ ...p, feed: { ...p.feed, [units]: value } }));
  };

  // ---- jogging --------------------------------------------------------------------------

  /** Sends a jog line only when jogging is allowed right now (checked here, not only when rendering). */
  private sendJog(line: string | null): boolean {
    if (line === null || !this.availability().canJog) {
      return false;
    }
    typedController.commands.gcode(line);
    return true;
  }

  private stepJog(button: PadButton) {
    const { units } = this.props;
    const line = buildStepJog({
      axis: button.axis,
      direction: button.direction,
      distance: this.selectedStep(units),
      feed: this.selectedFeed(units),
      units,
      limits: this.limits(),
    });
    if (line === null) {
      if (this.availability().canJog) {
        showToast(i18n._('{{- axis}} is at its soft limit.', { axis: button.axis.toUpperCase() }), 'warn');
      }
      return;
    }
    this.sendJog(line);
  }

  private jogRefused(error: ServerError) {
    if (error.code === 'ERR_JOG_LIMIT') {
      showToast(i18n._('The machine is at its soft limit.'), 'warn');
    } else if (error.code === 'ERR_JOG_STOPPING' || error.code === 'ERR_JOG_BUSY') {
      showToast(i18n._('The previous jog is still stopping. Try again in a moment.'), 'warn');
    } else {
      showToast(i18n._('Jogging is not allowed right now.'), 'warn');
    }
  }

  private handleHoldStart(button: PadButton) {
    if (!this.availability().canJog) {
      return;
    }
    const { units } = this.props;
    const params = buildContinuousStart({
      axis: button.axis,
      direction: button.direction,
      feed: this.selectedFeed(units),
      units,
      limits: this.limits(),
    });
    if (params === null) {
      showToast(i18n._('{{- axis}} is at its soft limit.', { axis: button.axis.toUpperCase() }), 'warn');
      return;
    }
    this.jog.start(params);
  }

  componentWillUnmount() {
    this.unsubscribePrefs?.();
    this.padObserver?.disconnect();
    window.removeEventListener('resize', this.fitPad);
    this.jog.end();
  }

  /** Every hold tick keeps the server's dead-man switch alive; a tick that is far too late ends the jog. */
  private handleHoldRepeat() {
    this.jog.tick();
  }

  /** The one place a continuous jog ends. */
  private handleHoldEnd() {
    this.jog.end();
  }

  /** Stopping is never disabled: ends the hold session and cancels whatever jog is running. */
  private stopJog = () => {
    this.jog.end();
    typedController.commands.jogCancel();
  };

  // ---- zero, go to zero, home -----------------------------------------------------------

  private act(command: string) {
    if (!this.availability().canAct) {
      return;
    }
    typedController.commands.gcode(command);
  }

  private zero(axes: readonly DroAxis[]) {
    this.act(buildZeroCommand(this.props.wcs, axes));
  }

  private goToZero(axis: DroAxis) {
    this.act(buildGoToZeroCommand(axis, this.props.distanceMode));
  }

  private requestGoToZero(axis: DroAxis) {
    if (axis === 'z') {
      this.setState({ confirm: 'goto-z' });
      return;
    }
    this.goToZero(axis);
  }

  private closeConfirm = () => this.setState({ confirm: null });

  private confirmed = () => {
    const { confirm } = this.state;
    this.setState({ confirm: null });
    if (confirm === 'goto-z') {
      this.goToZero('z');
    } else if (confirm === 'zero-all') {
      this.zero(droAxes(this.props.workPosition));
    }
  };

  // ---- rendering ------------------------------------------------------------------------

  private renderDro(availability: Availability) {
    const { units, workPosition, machinePosition } = this.props;
    const { prefs } = this.state;
    const decimals = this.state.tablet.decimals[units];
    const axes = droAxes(workPosition);
    const value = (position: Pos, axis: DroAxis) => (
      position && typeof position[axis] === 'number' ? fromMm(position[axis] as number, units) : null
    );

    return (
      <Card className={styles.dro} aria-label={i18n._('Position')} data-testid="tablet-jog-dro">
        <div className={styles.droHeader}>
          <SegmentedControl<PrimaryPosition>
            aria-label={i18n._('Main position display')}
            data-testid="tablet-jog-primary"
            fill={false}
            value={prefs.primary}
            onChange={this.setPrimary}
            options={[
              { value: 'work', label: i18n._('Work'), testId: 'tablet-jog-primary-work' },
              { value: 'machine', label: i18n._('Machine'), testId: 'tablet-jog-primary-machine' },
            ]}
          />
          <div className={styles.quick}>
            <TouchButton
              disabled={!availability.canAct}
              data-testid="tablet-jog-zero-all"
              onClick={() => this.setState({ confirm: 'zero-all' })}
            >
              {i18n._('Zero all')}
            </TouchButton>
          </div>
        </div>
        {axes.map((axis) => {
          const work = value(workPosition, axis);
          const machine = value(machinePosition, axis);
          const primaryIsWork = prefs.primary === 'work';
          const name = axis.toUpperCase();
          return (
            <div className={styles.droRow} key={axis} data-testid={`tablet-jog-row-${axis}`}>
              <AxisBadge axis={axis} className={styles.axisName} />
              <div className={styles.droValues}>
                <NumberDisplay
                  size="dro"
                  decimals={decimals}
                  value={primaryIsWork ? work : machine}
                  data-testid={`tablet-jog-dro-${primaryIsWork ? 'work' : 'machine'}-${axis}`}
                />
                <span className={styles.secondary}>
                  <span className={styles.secondaryLabel}>{primaryIsWork ? i18n._('Machine') : i18n._('Work')}</span>
                  <NumberDisplay
                    size="sm"
                    decimals={decimals}
                    value={primaryIsWork ? machine : work}
                    data-testid={`tablet-jog-dro-${primaryIsWork ? 'machine' : 'work'}-${axis}`}
                  />
                </span>
              </div>
              <div className={styles.droActions}>
                <TouchButton
                  className={styles.rowKey}
                  disabled={!availability.canAct}
                  title={i18n._('Zero')}
                  aria-label={i18n._('Zero {{- axis}}', { axis: name })}
                  data-testid={`tablet-jog-zero-${axis}`}
                  onClick={() => this.zero([axis])}
                >
                  Ø0
                </TouchButton>
                <TouchButton
                  className={styles.rowKey}
                  disabled={!availability.canAct}
                  title={i18n._('Go to 0')}
                  aria-label={i18n._('Go to zero {{- axis}}', { axis: name })}
                  data-testid={`tablet-jog-goto-${axis}`}
                  onClick={() => this.requestGoToZero(axis)}
                >
                  →0
                </TouchButton>
                {axis === 'z' && (
                  <TouchButton
                    className={styles.rowKey}
                    disabled={!availability.canAct}
                    icon="probe"
                    title={i18n._('Probe Z')}
                    aria-label={i18n._('Probe Z')}
                    data-testid="tablet-jog-probe"
                    onClick={() => this.setState({ probeOpen: true })}
                  />
                )}
              </div>
            </div>
          );
        })}
      </Card>
    );
  }

  /**
   * A direction key: a step TouchButton, or a dead-man HoldButton in continuous mode. Tinted with its axis color.
   * Dial keys (`shape` given) draw their ring segment as SVG; the segment is the hit area, the button box only lays it out.
   */
  private renderKey(button: PadButton, mode: JogMode, enabled: boolean, keyClass: string, shape?: DialKeyGeometry) {
    const label = (
      <span className={styles.padLabel}>
        <span className={styles.glyph} aria-hidden="true">{button.glyph}</span>
        <span>{button.label}</span>
      </span>
    );
    const content = shape ? (
      <>
        <svg
          className={styles.segment} viewBox={shape.viewBox} width={shape.width} height={shape.height}
          style={{ overflow: 'visible' }} aria-hidden="true" focusable="false"
        >
          <path className={styles.segmentShape} d={shape.path} transform={`rotate(${shape.rotate} ${shape.center} ${shape.center})`} />
        </svg>
        <span className={styles.segmentLabel} style={{ left: shape.labelX, top: shape.labelY }}>{label}</span>
      </>
    ) : label;
    const common = {
      size: 'xl' as const,
      disabled: !enabled,
      'aria-label': button.ariaLabel(),
      'data-testid': button.testId,
      className: classNames(styles.padButton, styles[`axis-${button.axis}`], keyClass),
    };
    return mode === 'step' ? (
      <TouchButton key={button.testId} {...common} onClick={() => this.stepJog(button)}>
        {content}
      </TouchButton>
    ) : (
      <HoldButton
        key={button.testId}
        {...common}
        repeatMs={CONTINUOUS_REPEAT_MS}
        onHoldStart={() => this.handleHoldStart(button)}
        onHoldRepeat={() => this.handleHoldRepeat()}
        onHoldEnd={() => this.handleHoldEnd()}
      >
        {content}
      </HoldButton>
    );
  }

  /** One preset row: its own label (unit as a small suffix) at the left, the chips on the shared grid. */
  private renderOptionRow(label: string, unit: string, chips: React.ReactNode) {
    return (
      <div className={styles.optionRow}>
        <div className={styles.optionLabel}>
          <span>{label}</span>
          <span className={styles.optionUnit}>{unit}</span>
        </div>
        {chips}
      </div>
    );
  }

  private renderPad(availability: Availability) {
    // The dial and the Z rocker share one height. Tall 16:10 portrait tablets (800 x 1280) have room for a bigger pad.
    const dialSize = this.state.dialSize ?? (this.props.orientation === 'portrait' ? 440 : 352);
    const { isActive, units } = this.props;
    const { prefs, tablet } = this.state;
    const mode = prefs.mode;
    const unit = units === 'in' ? 'in' : 'mm';
    const feedUnit = `${unit}/min`;
    const enabled = availability.canJog && isActive;
    const geometry = dialGeometry(dialSize);
    const padButton = (id: string) => PAD_BUTTONS.find((b) => b.testId === id) as PadButton;
    const key = (id: string, direction: 'up' | 'down' | 'left' | 'right') => (
      this.renderKey(padButton(id), mode, enabled, styles.dialKey, geometry.keys[direction])
    );

    return (
      <div className={styles.padPanel}>
        <SegmentedControl<JogMode>
          aria-label={i18n._('Jog mode')}
          data-testid="tablet-jog-mode"
          value={mode}
          onChange={this.setMode}
          options={[
            { value: 'step', label: i18n._('Step'), testId: 'tablet-jog-mode-step' },
            { value: 'continuous', label: i18n._('Continuous'), testId: 'tablet-jog-mode-continuous' },
          ]}
        />
        {mode === 'step' ? this.renderOptionRow(i18n._('Step'), unit, (
          <SegmentedControl<number>
            variant="chips"
            aria-label={i18n._('Step size')}
            data-testid="tablet-jog-step"
            value={this.selectedStep(units)}
            onChange={this.setStep}
            options={tablet.stepPresets[units].map((step) => ({
              value: step, label: formatWord(step), testId: `tablet-jog-step-${formatWord(step)}`,
            }))}
          />
        )) : (
          <p className={styles.hint} data-testid="tablet-jog-hint">
            {i18n._('Hold a button to move, let go to stop.')}
          </p>
        )}
        {this.renderOptionRow(i18n._('Feed'), feedUnit, (
          <SegmentedControl<number>
            variant="chips"
            aria-label={i18n._('Jog feed rate ({{- unit}})', { unit: feedUnit })}
            data-testid="tablet-jog-feed"
            value={this.selectedFeed(units)}
            onChange={this.setFeed}
            options={tablet.feedPresets[units].map((feed) => ({
              value: feed, label: formatWord(feed), testId: `tablet-jog-feed-${formatWord(feed)}`,
            }))}
          />
        ))}
        <div ref={this.padRef} className={styles.pad} data-testid="tablet-jog-pad" data-mode={mode}>
          <Dial
            size={dialSize}
            up={key('tablet-jog-y-plus', 'up')}
            down={key('tablet-jog-y-minus', 'down')}
            left={key('tablet-jog-x-minus', 'left')}
            right={key('tablet-jog-x-plus', 'right')}
            center={(
              // Stopping is never disabled and never asks for confirmation.
              <TouchButton
                variant="danger"
                size="xl"
                className={classNames(styles.padButton, styles.stop)}
                aria-label={i18n._('Cancel jog')}
                data-testid="tablet-jog-stop"
                onClick={this.stopJog}
              >
                {i18n._('Stop')}
              </TouchButton>
            )}
          />
          <Rocker
            axis="z"
            height={dialSize}
            top={this.renderKey(padButton('tablet-jog-z-plus'), mode, enabled, styles.zKey)}
            bottom={this.renderKey(padButton('tablet-jog-z-minus'), mode, enabled, styles.zKey)}
          />
        </div>
      </div>
    );
  }

  render() {
    const {
      orientation, activeState, controllerType, workPosition, isOpen, workflowState, homingEnabled,
    } = this.props;
    const { confirm, probeOpen } = this.state;
    const availability = this.availability();

    return (
      <div
        className={classNames(styles.root, orientation === 'landscape' ? styles.landscape : styles.portrait)}
        data-testid="tablet-jog-screen"
        data-orientation={orientation}
      >
        {availability.reason && (
          <InlineMessage
            tone={availability.reason === 'alarm' ? 'danger' : 'warn'}
            className={styles.reason}
            data-testid="tablet-jog-reason"
          >
            {reasonText(availability.reason, activeState, controllerType)}
          </InlineMessage>
        )}
        <div className={styles.columns}>
          <div className={styles.column}>
            <MachineActions
              isOpen={isOpen} controllerType={controllerType} activeState={activeState}
              workflowState={workflowState} homingEnabled={homingEnabled}
              testIdPrefix="tablet-jog" className={styles.machine}
            />
            {this.renderDro(availability)}
          </div>
          <div className={styles.column}>
            {this.renderPad(availability)}
          </div>
        </div>
        {probeOpen && (
          <ProbeSheet
            units={this.props.units}
            wcs={this.props.wcs}
            gate={{
              isOpen, controllerType, activeState, workflowState,
            }}
            probeActive={this.props.probeActive}
            onClose={() => this.setState({ probeOpen: false })}
          />
        )}
        <ConfirmDialog
          open={confirm === 'goto-z'}
          data-testid="tablet-jog-confirm-goto-z"
          title={i18n._('Move Z to work zero?')}
          message={i18n._('The tool moves to Z0 of the active work coordinate system, towards the work if Z0 is the surface.')}
          confirmLabel={i18n._('Go to Z0')}
          onCancel={this.closeConfirm}
          onConfirm={this.confirmed}
        />
        <ConfirmDialog
          open={confirm === 'zero-all'}
          data-testid="tablet-jog-confirm-zero-all"
          title={i18n._('Zero all axes?')}
          message={i18n._('The current position becomes zero on {{- axes}} in the active work coordinate system.', {
            axes: droAxes(workPosition).map((axis) => axis.toUpperCase()).join(', '),
          })}
          confirmLabel={i18n._('Zero all')}
          tone="danger"
          onCancel={this.closeConfirm}
          onConfirm={this.confirmed}
        />
      </div>
    );
  }
}

export const mapMachineToJog = (machine: MachineState): JogMachineProps => {
  const {
    connection, status, modal, settings, workflow,
  } = machine;
  return {
    isOpen: connection.isOpen,
    controllerType: connection.controllerType,
    activeState: status ? status.activeState : '',
    workflowState: workflow.state,
    units: modal && modal.units === 'in' ? 'in' : 'mm',
    wcs: modal ? modal.wcs : '',
    distanceMode: modal ? modal.distance : '',
    workPosition: status ? status.workPosition : null,
    machinePosition: status ? status.machinePosition : null,
    softLimits: settings ? settings.softLimits === true : false,
    maxTravel: settings ? settings.maxTravel : null,
    homingEnabled: settings ? settings.homingEnabled !== false : true,
    probeActive: status ? status.pins.includes('P') : false,
  };
};

export default connectMachine(mapMachineToJog)(JogScreen) as unknown as React.ComponentType<ScreenProps>;
