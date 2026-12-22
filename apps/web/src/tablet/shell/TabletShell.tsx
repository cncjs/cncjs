import React from 'react';
import i18n from 'app/lib/i18n';
import connectMachine from 'app/lib/machine/connectMachine';
import { typedController } from 'app/lib/controller';
import type { MachineState } from 'app/lib/machine';
import type { ColorPref } from '../lib/colorPref';
import type { TabletConnection } from '../lib/connection';
import { getBrowserStorage, readItem, writeItem } from '../lib/storage';
import { isHoldActive, setActivity } from '../lib/keepAwake';
import { TABLET_CONTROLLER, toneForState } from '../lib/stateTone';
import { screens } from '../screens/registry';
import type { Orientation, ScreenId } from '../screens/types';
import { InlineMessage, ToastHost, TouchButton, showToast } from '../ui';
import AlarmBanner from './AlarmBanner';
import ConnectSheet from './ConnectSheet';
import ControlBar from './ControlBar';
import MenuSheet from './MenuSheet';
import StatusBar, { type MachineView } from './StatusBar';
import NavRail from './NavRail';
import SpindleSheet from './SpindleSheet';
import WcsSheet from './WcsSheet';
import styles from './TabletShell.styl';

export const ACTIVE_SCREEN_KEY = 'cncjs.tablet.screen';

interface ShellOwnProps {
  connection: TabletConnection;
  orientation: Orientation;
  colorPref: ColorPref;
  onColorPref: (pref: ColorPref) => void;
  onDesktop: () => void;
  /** Present only when sessions are enabled. */
  onSignOut?: () => void;
  version: string;
}

type ShellProps = ShellOwnProps & MachineView & { workflowState: string; homingEnabled: boolean; responding: boolean };

interface ShellState {
  active: ScreenId;
  /** Screens mount on first visit and then stay mounted (hidden) so their state survives tab switches. */
  visited: ScreenId[];
  menuOpen: boolean;
  connectOpen: boolean;
  spindleOpen: boolean;
  wcsOpen: boolean;
}

const isScreenId = (value: string | null): value is ScreenId => screens.some((s) => s.id === value);

const readInitialScreen = (): ScreenId => {
  const stored = readItem(getBrowserStorage(), ACTIVE_SCREEN_KEY);
  return isScreenId(stored) ? stored : screens[0].id;
};

class TabletShell extends React.Component<ShellProps, ShellState> {
  state: ShellState = (() => {
    const active = readInitialScreen();
    return { active, visited: [active], menuOpen: false, connectOpen: false, spindleOpen: false, wcsOpen: false };
  })();

  componentDidMount() {
    // Android back gesture: a sentinel history entry lets us absorb it (see handlePopState).
    this.guardHash = window.location.hash;
    window.history.pushState({ tabletGuard: true }, '');
    window.addEventListener('popstate', this.handlePopState);
    setActivity('job', this.props.workflowState === 'running');
  }

  componentWillUnmount() {
    window.removeEventListener('popstate', this.handlePopState);
    setActivity('job', false);
  }

  /**
   * Back must never drop the user out of the app mid-motion. While a jog key is held or a sheet is
   * open the gesture is absorbed (a sheet closes); otherwise it goes through to the previous page.
   */
  private leaving = false;

  /** Hash the guard entry was pushed on: a popstate on a different hash is in-app navigation, not Back. */
  private guardHash = '';

  private handlePopState = () => {
    if (this.leaving || window.location.hash !== this.guardHash) {
      return;
    }
    if (isHoldActive() || this.state.menuOpen || this.state.connectOpen || this.state.spindleOpen || this.state.wcsOpen) {
      this.setState({ menuOpen: false, connectOpen: false, spindleOpen: false, wcsOpen: false });
      window.history.pushState({ tabletGuard: true }, '');
      return;
    }
    this.leaving = true;
    window.history.back();
    // If there is nowhere to go back to, absorb the next gesture again.
    setTimeout(() => { this.leaving = false; }, 500);
  };

  componentDidUpdate(prev: ShellProps) {
    if (this.props.workflowState !== prev.workflowState) {
      setActivity('job', this.props.workflowState === 'running');
    }
    // A successful connect closes the sheet; the pill takes over from there.
    if (this.state.connectOpen && this.props.isOpen && !prev.isOpen) {
      this.setState({ connectOpen: false });
    }
  }

  private selectScreen = (id: ScreenId) => {
    writeItem(getBrowserStorage(), ACTIVE_SCREEN_KEY, id);
    this.setState((state) => ({
      active: id,
      visited: state.visited.includes(id) ? state.visited : [...state.visited, id],
    }));
  };

  private openConnect = () => this.setState({ connectOpen: true, menuOpen: false });

  private closeConnect = () => this.setState({ connectOpen: false });

  private openWcs = () => this.setState({ wcsOpen: true });

  private closeWcs = () => this.setState({ wcsOpen: false });

  private openMenu = () => this.setState({ menuOpen: true });

  private closeMenu = () => this.setState({ menuOpen: false });

  private openSpindle = () => this.setState({ spindleOpen: true });

  private closeSpindle = () => this.setState({ spindleOpen: false });

  // Machine commands go through the typed facade. Stop-type commands are never gated or confirmed.
  private feedHold = () => typedController.commands.feedhold();

  private resume = () => typedController.commands.cyclestart();

  private reset = () => typedController.commands.reset();

  private unlock = () => typedController.commands.unlock();

  private home = () => typedController.commands.homing();

  // Closes and reopens the port of a controller that stopped answering; Grbl resets, so this is the user's call
  private reconnect = () => typedController.commands.reconnect((err) => {
    if (err) {
      showToast(i18n._('Reconnect failed.'), 'danger');
    }
  });

  private renderBody() {
    const { isOpen, controllerType, orientation } = this.props;
    const { active, visited } = this.state;

    if (isOpen && controllerType !== TABLET_CONTROLLER) {
      return (
        <div className={styles.unsupported} data-testid="tablet-shell-unsupported">
          <InlineMessage
            tone="warn"
            title={i18n._('Tablet UI supports Grbl only for now')}
            actions={(
              <>
                <TouchButton data-testid="tablet-shell-unsupported-desktop" onClick={this.props.onDesktop}>{i18n._('Open Desktop UI')}</TouchButton>
                <TouchButton data-testid="tablet-shell-unsupported-disconnect" onClick={() => this.props.connection.close()}>{i18n._('Disconnect')}</TouchButton>
              </>
            )}
          >
            {i18n._('The connected controller is {{- type}}. Open the Desktop UI to use it.', { type: controllerType })}
          </InlineMessage>
        </div>
      );
    }

    return screens.map((screen) => {
      if (!visited.includes(screen.id)) {
        return null;
      }
      const Screen = screen.component;
      const isActive = screen.id === active;
      return (
        <section
          key={screen.id}
          className={styles.screen}
          hidden={!isActive}
          aria-label={screen.label()}
          data-testid={`tablet-screen-${screen.id}`}
        >
          <Screen isActive={isActive} orientation={orientation} />
        </section>
      );
    });
  }

  render() {
    const { connection, isOpen, port, controllerType, activeState, homingEnabled, orientation, responding } = this.props;
    const tone = toneForState(this.props);
    const supported = controllerType === TABLET_CONTROLLER;

    const landscape = orientation === 'landscape';
    const controls = (
      <ControlBar
        isOpen={isOpen}
        supported={supported}
        activeState={activeState}
        layout={landscape ? 'dock' : 'rail'}
        onFeedHold={this.feedHold}
        onResume={this.resume}
        onReset={this.reset}
      />
    );

    return (
      <div className={styles.shell} data-testid="tablet-shell">
        {/* Portrait: Feed Hold / Reset live in the rail, so the screen keeps the full height. */}
        <NavRail
          screens={screens} active={this.state.active} orientation={orientation}
          onSelect={this.selectScreen}
        >
          {!landscape && controls}
        </NavRail>
        <div className={styles.content}>
          <StatusBar
            machine={this.props} orientation={orientation} onOpenConnect={this.openConnect}
            onOpenMenu={this.openMenu} onOpenSpindle={this.openSpindle} onOpenWcs={this.openWcs}
          />
          {isOpen && !responding && (
            <AlarmBanner
              kind="unresponsive" canHome={false} onUnlock={this.unlock}
              onHome={this.home} onReconnect={this.reconnect}
            />
          )}
          {(tone === 'alarm' || tone === 'door') && (
            <AlarmBanner
              kind={tone} canHome={homingEnabled} onUnlock={this.unlock}
              onHome={this.home}
            />
          )}
          <main className={styles.main}>{this.renderBody()}</main>
          {landscape && controls}
        </div>

        <ConnectSheet
          open={this.state.connectOpen}
          onClose={this.closeConnect}
          connection={connection}
          isOpen={isOpen}
          openPort={port}
        />
        <SpindleSheet open={this.state.spindleOpen} onClose={this.closeSpindle} />
        <WcsSheet
          open={this.state.wcsOpen}
          onClose={this.closeWcs}
          wcs={this.props.wcs}
          machine={{
            isOpen, controllerType, activeState, workflowState: this.props.workflowState,
          }}
        />
        <MenuSheet
          open={this.state.menuOpen}
          onClose={this.closeMenu}
          colorPref={this.props.colorPref}
          onColorPref={this.props.onColorPref}
          onDesktop={this.props.onDesktop}
          onConnection={this.openConnect}
          onSignOut={this.props.onSignOut}
          version={this.props.version}
          machine={{
            isOpen, controllerType, activeState, workflowState: this.props.workflowState, homingEnabled,
          }}
        />
        <ToastHost bottomOffset={landscape ? 112 : 0} />
      </div>
    );
  }
}

/** Reads only what the shell shows; screens map their own slices with connectMachine. */
export const mapMachineToShell = (machine: MachineState) => {
  const { connection, status, modal, settings, workflow } = machine;
  return {
    isOpen: connection.isOpen,
    port: connection.port,
    controllerType: connection.controllerType,
    activeState: status ? status.activeState : '',
    subState: status ? status.subState : 0,
    units: (modal && modal.units === 'in' ? 'in' : 'mm') as 'mm' | 'in',
    wcs: modal ? modal.wcs : '',
    feedrate: status ? status.feedrate : 0,
    spindleSpeed: status ? status.spindleSpeed : 0,
    workflowState: workflow.state,
    // Unknown settings (not yet received) offer Home: Grbl answers with an error if homing is off.
    homingEnabled: settings ? settings.homingEnabled !== false : true,
    // The server watchdog: false when the controller sends no status or a serial write is stuck (B17.4)
    responding: machine.health ? machine.health.responding !== false : true,
  };
};

export default connectMachine(mapMachineToShell)(TabletShell) as unknown as React.ComponentType<ShellOwnProps>;
