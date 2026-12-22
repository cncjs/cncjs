import React from 'react';
import i18n from 'app/lib/i18n';
import { typedController } from 'app/lib/controller';
import classNames from '../lib/cx';
import {
  WCS_NAMES, buildWcsCommand, canSwitchWcs, formatOffset, parseOffsetLine, type WcsName, type WcsOffsets,
} from '../lib/wcs';
import type { MachineGate } from '../screens/Jog/jogLogic';
import { Sheet } from '../ui';
import styles from './WcsSheet.styl';

interface WcsSheetProps {
  open: boolean;
  onClose: () => void;
  /** Active system from the machine-state store (modal state). */
  wcs: string;
  machine: MachineGate;
}

interface WcsSheetState {
  offsets: WcsOffsets;
}

/**
 * Picks the work coordinate system (G54-G59). The offsets come from `$#`, which is sent when the sheet opens
 * (Idle only); the store does not keep them, so the `[G54:x,y,z]` lines are read from the controller output.
 */
class WcsSheet extends React.Component<WcsSheetProps, WcsSheetState> {
  state: WcsSheetState = { offsets: {} };

  componentDidUpdate(prev: WcsSheetProps) {
    const { open } = this.props;
    if (open && !prev.open) {
      this.listen();
      this.requestOffsets();
    } else if (!open && prev.open) {
      this.unlisten();
    }
  }

  componentWillUnmount() {
    this.unlisten();
  }

  private listening = false;

  private listen() {
    if (!this.listening) {
      this.listening = true;
      typedController.addListener('serialport:read', this.handleRead);
    }
  }

  private unlisten() {
    if (this.listening) {
      this.listening = false;
      typedController.removeListener('serialport:read', this.handleRead);
    }
  }

  private requestOffsets() {
    if (canSwitchWcs(this.props.machine)) {
      typedController.writeln('$#');
    }
  }

  private handleRead = (line: string) => {
    const parsed = parseOffsetLine(String(line));
    if (parsed) {
      this.setState((state) => ({ offsets: { ...state.offsets, [parsed.wcs]: parsed.offset } }));
    }
  };

  private select(wcs: WcsName) {
    // Checked again here: the machine may have changed while the sheet was open.
    const command = buildWcsCommand(wcs);
    if (command && canSwitchWcs(this.props.machine)) {
      if (wcs !== this.props.wcs) {
        typedController.commands.gcode(command);
      }
      this.props.onClose();
    }
  }

  render() {
    const { open, onClose, wcs, machine } = this.props;
    const { offsets } = this.state;
    const allowed = canSwitchWcs(machine);

    return (
      <Sheet open={open} onClose={onClose} title={i18n._('Work coordinate system')} data-testid="tablet-wcs-sheet">
        <div className={styles.grid} role="group" aria-label={i18n._('Work coordinate system')}>
          {WCS_NAMES.map((name) => {
            const offset = offsets[name];
            const active = name === wcs;
            return (
              <button
                key={name}
                type="button"
                className={classNames(styles.choice, { [styles.active]: active })}
                aria-pressed={active}
                aria-disabled={!allowed}
                data-testid={`tablet-wcs-${name}`}
                data-active={active}
                onClick={() => this.select(name)}
              >
                <span className={styles.name}>{name}</span>
                {(['x', 'y', 'z'] as const).map((axis) => (
                  <span key={axis} className={styles.axis} data-testid={`tablet-wcs-${name}-${axis}`}>
                    <span className={styles.axisName}>{axis.toUpperCase()}</span>
                    <span className={styles.axisValue}>{offset ? formatOffset(offset[axis]) : '-'}</span>
                  </span>
                ))}
              </button>
            );
          })}
        </div>
        <p className={styles.hint} data-testid="tablet-wcs-hint">
          {allowed
            ? i18n._('Offsets are the machine position of each work zero as Grbl reports it ($#).')
            : i18n._('The work coordinate system can be changed when the machine is Idle and no program is running.')}
        </p>
      </Sheet>
    );
  }
}

export default WcsSheet;
