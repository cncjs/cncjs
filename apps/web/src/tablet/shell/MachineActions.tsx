import React from 'react';
import i18n from 'app/lib/i18n';
import { typedController } from 'app/lib/controller';
import classNames from '../lib/cx';
import {
  MACHINE_ACTIONS, canUseMachineAction, isMachineActionHighlighted, needsMachineActionConfirm,
  type MachineAction, type MachineActionGate,
} from '../lib/machineActions';
import { ConfirmDialog, TouchButton, type IconName } from '../ui';
import styles from './MachineActions.styl';

interface MachineActionsProps extends MachineActionGate {
  /** Test id prefix: `<prefix>-home|sleep|unlock`, dialogs `<prefix>-confirm-home|sleep`. */
  testIdPrefix: string;
  className?: string;
  /** Called after an action was sent (the menu closes itself). */
  onDone?: () => void;
}

interface MachineActionsState {
  confirm: MachineAction | null;
}

const ICONS: Record<MachineAction, IconName> = { home: 'home', sleep: 'sleep', unlock: 'unlock' };

// Same labels as the desktop header (QuickAccessToolbar), so the translations are shared.
const label = (action: MachineAction): string => {
  switch (action) {
  case 'home': return i18n._('Homing');
  case 'sleep': return i18n._('Sleep');
  default: return i18n._('Unlock');
  }
};

/**
 * Homing, Sleep and Unlock as a row of keys with their confirmations. Reset is not here: it lives in the
 * ControlBar and is never confirmed. Commands go through the same typed controller facade as the desktop header.
 */
class MachineActions extends React.PureComponent<MachineActionsProps, MachineActionsState> {
  state: MachineActionsState = { confirm: null };

  private send(action: MachineAction) {
    // Checked again here: the machine may have changed while the dialog was open.
    if (!canUseMachineAction(action, this.props)) {
      return;
    }
    if (action === 'home') {
      typedController.commands.homing();
    } else if (action === 'sleep') {
      typedController.commands.sleep();
    } else {
      typedController.commands.unlock();
    }
    this.props.onDone?.();
  }

  private request(action: MachineAction) {
    if (needsMachineActionConfirm(action)) {
      this.setState({ confirm: action });
    } else {
      this.send(action);
    }
  }

  private cancel = () => this.setState({ confirm: null });

  private confirmed = () => {
    const { confirm } = this.state;
    this.setState({ confirm: null });
    if (confirm) {
      this.send(confirm);
    }
  };

  render() {
    const { testIdPrefix, className, activeState } = this.props;
    const { confirm } = this.state;

    return (
      <>
        <div className={classNames(styles.row, className)} role="group" aria-label={i18n._('Machine actions')}>
          {MACHINE_ACTIONS.map((action) => (
            <TouchButton
              key={action}
              className={classNames(styles.key, styles[action])}
              variant={isMachineActionHighlighted(action, activeState) ? 'warn' : 'secondary'}
              icon={ICONS[action]}
              stacked
              disabled={!canUseMachineAction(action, this.props)}
              title={action === 'home' && !this.props.homingEnabled ? i18n._('Homing is disabled on this controller ($22=0).') : undefined}
              data-testid={`${testIdPrefix}-${action}`}
              onClick={() => this.request(action)}
            >
              {label(action)}
            </TouchButton>
          ))}
        </div>
        <ConfirmDialog
          open={confirm === 'home'}
          data-testid={`${testIdPrefix}-confirm-home`}
          title={i18n._('Start homing?')}
          message={i18n._('The machine moves to its limit switches. Is the work area clear?')}
          confirmLabel={i18n._('Homing')}
          onCancel={this.cancel}
          onConfirm={this.confirmed}
        />
        <ConfirmDialog
          open={confirm === 'sleep'}
          data-testid={`${testIdPrefix}-confirm-sleep`}
          title={i18n._('Put the machine to sleep?')}
          message={i18n._('Motors and spindle switch off. A Reset is needed to wake the machine up.')}
          confirmLabel={i18n._('Sleep')}
          onCancel={this.cancel}
          onConfirm={this.confirmed}
        />
      </>
    );
  }
}

export default MachineActions;
