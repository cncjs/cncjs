import React from 'react';
import i18n from 'app/lib/i18n';
import { useKeypad } from 'app/lib/keypad';
import classNames from '../lib/cx';
import type { Orientation } from '../screens/types';
import { feedForUnits, type DisplayUnits } from '../lib/format';
import { toneForState } from '../lib/stateTone';
import {
  Icon, NumberDisplay, StatusPill, TouchButton,
} from '../ui';
import { detailForState, labelForTone } from './stateLabels';
import styles from './StatusBar.styl';

export interface MachineView {
  isOpen: boolean;
  port: string;
  controllerType: string;
  activeState: string;
  subState: number;
  units: DisplayUnits;
  wcs: string;
  /** mm/min, as in the machine-state store. */
  feedrate: number;
  spindleSpeed: number;
  /** False when the controller does not answer (server watchdog); undefined counts as responding. */
  responding?: boolean;
}

interface StatusBarProps {
  machine: MachineView;
  orientation: Orientation;
  onOpenConnect: () => void;
  onOpenMenu: () => void;
  /** Tapping the spindle readout (while connected). */
  onOpenSpindle: () => void;
  /** Tapping the WCS readout opens the coordinate system sheet. */
  onOpenWcs: () => void;
}

const Readout = ({
  label, children, testId, onClick, ariaLabel,
}: {
  label: string; children: React.ReactNode; testId: string; onClick?: () => void; ariaLabel?: string;
}) => {
  const content = (
    <>
      <span className={styles.readoutLabel}>{label}</span>
      <span className={styles.readoutValue}>{children}</span>
    </>
  );
  // A tappable readout is a real button with the same look (the touch area grows, the numerals stay put).
  return onClick
    ? (
      <button
        type="button" className={classNames(styles.readout, styles.readoutKey)} aria-label={ariaLabel}
        data-testid={testId} onClick={onClick}
      >
        {content}
      </button>
    )
    : <div className={styles.readout} data-testid={testId}>{content}</div>;
};

/** Top bar: connection, the big state plate, units/WCS/feed/spindle readouts, menu. */
const StatusBar = ({
  machine, orientation, onOpenConnect, onOpenMenu, onOpenSpindle, onOpenWcs,
}: StatusBarProps) => {
  const tone = toneForState(machine);
  const connected = machine.isOpen;
  const feedUnit = machine.units === 'in' ? 'in/min' : 'mm/min';
  // The wireless keypad has its own step; the chip shows it while the keypad is connected
  const { status: keypad } = useKeypad();
  const keypadOn = !!keypad && keypad.enabled && keypad.connected;

  return (
    <header className={classNames(styles.bar, { [styles.landscape]: orientation === 'landscape' })} data-testid="tablet-shell-status">
      <button
        type="button"
        className={styles.connection}
        data-testid="tablet-shell-connection"
        data-connected={connected}
        aria-label={connected ? i18n._('Connection: {{- port}}', { port: machine.port }) : i18n._('Not connected. Open connection settings')}
        onClick={onOpenConnect}
      >
        <span className={styles.dot} aria-hidden="true" />
        <span className={styles.connectionText}>
          <span className={styles.connectionTitle}>{connected ? machine.port : i18n._('Not connected')}</span>
          <span className={styles.connectionHint}>{connected ? (machine.responding === false ? i18n._('No response') : i18n._('Grbl')) : i18n._('Tap to connect')}</span>
        </span>
      </button>

      <StatusPill
        className={styles.pill}
        tone={tone}
        label={labelForTone(tone)}
        detail={detailForState(tone, machine.subState)}
        data-testid="tablet-shell-state"
      />

      <div className={classNames(styles.readouts, { [styles.withKeypad]: keypadOn })}>
        <Readout label={i18n._('Units')} testId="tablet-shell-units">{connected ? machine.units : '-'}</Readout>
        <Readout
          label={i18n._('WCS')} testId="tablet-shell-wcs"
          onClick={connected ? onOpenWcs : undefined}
          ariaLabel={connected ? i18n._('Work coordinate system {{- wcs}}. Change it', { wcs: machine.wcs || '-' }) : undefined}
        >
          {connected && machine.wcs ? machine.wcs : '-'}
        </Readout>
        <Readout label={i18n._('Feed')} testId="tablet-shell-feed">
          {connected
            ? (
              <NumberDisplay
                value={feedForUnits(machine.feedrate, machine.units)} decimals={machine.units === 'in' ? 1 : 0} unit={feedUnit}
                size="sm" signColumn={false}
              />
)
            : '-'}
        </Readout>
        <Readout
          label={i18n._('Spindle')} testId="tablet-shell-spindle"
          onClick={connected ? onOpenSpindle : undefined}
        >
          {connected
            ? (
              <NumberDisplay
                value={machine.spindleSpeed} decimals={0} unit="rpm"
                size="sm" signColumn={false}
              />
)
            : '-'}
        </Readout>
        {keypadOn && keypad && (
          <Readout label={i18n._('Keypad')} testId="tablet-shell-keypad">
            <span data-testid="tablet-shell-keypad-mode" data-mode={keypad.mode} className={styles.keypadValue}>
              <Icon name="keypad" size={16} />
              {keypad.mode === 'step' ? i18n._('Step {{- step}}', { step: keypad.step }) : i18n._('Continuous')}
            </span>
          </Readout>
        )}
      </div>

      <TouchButton
        className={styles.menu}
        variant="ghost"
        icon="menu"
        aria-label={i18n._('Menu')}
        data-testid="tablet-shell-menu"
        onClick={onOpenMenu}
      />
    </header>
  );
};

export default StatusBar;
