import React, { useEffect, useState } from 'react';
import i18n from 'app/lib/i18n';
import connectMachine from 'app/lib/machine/connectMachine';
import { typedController } from 'app/lib/controller';
import type { MachineState } from 'app/lib/machine';
import { tabletPrefs } from '../lib/prefs';
import {
  canUseSpindleAction, coolantState, maxSpindleSpeed, needsSpindleConfirm, spindleCommand, spindleDirection,
  validateSpeed, type SpeedInvalid, type SpindleAction, type SpindleGate,
} from '../lib/spindle';
import {
  ConfirmDialog, InlineMessage, Sheet, TouchButton,
} from '../ui';
import styles from './SpindleSheet.styl';

interface SpindleSheetOwnProps {
  open: boolean;
  onClose: () => void;
}

interface SpindleSheetProps extends SpindleSheetOwnProps, SpindleGate {
  modalSpindle: string;
  /** Active coolant words joined by a space. */
  modalCoolant: string;
  spindleSpeed: number;
  laserMode: boolean;
  /** `$30`, null while the settings are unknown. */
  maxSpeed: number | null;
}

const speedErrorText = (reason: SpeedInvalid): string => {
  switch (reason) {
    case 'empty': return i18n._('Enter a value.');
    case 'negative': return i18n._('The value must not be negative.');
    case 'max': return i18n._('The value must be at most {{- limit}}.', { limit: 1000000 });
    default: return i18n._('This is not a number. Use digits and a dot, for example 12000.');
  }
};

const blockText = (gate: SpindleGate): string | null => {
  if (!gate.isOpen) {
    return i18n._('Not connected. Use the connection chip in the status bar.');
  }
  if (gate.controllerType !== 'Grbl') {
    return i18n._('Settings need a Grbl controller.');
  }
  if (gate.workflowState === 'running') {
    return i18n._('A program is running. Use Feed Hold in the control bar to stop it.');
  }
  if (!canUseSpindleAction('cw', gate)) {
    return i18n._('The machine is {{- state}}. The spindle starts only when it is Idle.', { state: gate.activeState || '?' });
  }
  return null;
};

/** Spindle and coolant: M3/M4 with S speed, M5, M7/M8/M9. Opened from the spindle readout in the status bar. */
const SpindleSheet = (props: SpindleSheetProps) => {
  const {
    open, onClose, modalSpindle, modalCoolant, spindleSpeed, laserMode, maxSpeed,
  } = props;
  const gate: SpindleGate = {
    isOpen: props.isOpen, controllerType: props.controllerType, activeState: props.activeState, workflowState: props.workflowState,
  };
  const [text, setText] = useState(String(tabletPrefs.get().spindleSpeed));
  const [touched, setTouched] = useState(false);
  const [pending, setPending] = useState<SpindleAction | null>(null);

  // A fresh sheet starts from the last speed used on this device.
  useEffect(() => {
    if (open) {
      setText(String(tabletPrefs.get().spindleSpeed));
      setTouched(false);
      setPending(null);
    }
  }, [open]);

  const checked = validateSpeed(text);
  const speed = checked.ok ? checked.value : 0;
  const direction = spindleDirection(modalSpindle);
  const coolant = coolantState(modalCoolant);
  const blocked = blockText(gate);
  const speedError = touched && !checked.ok ? speedErrorText(checked.reason) : null;
  const tooFast = checked.ok && maxSpeed !== null && checked.value > maxSpeed;
  const allowed = (action: SpindleAction): boolean => (
    canUseSpindleAction(action, gate) && (!needsSpindleConfirm(action) || checked.ok)
  );

  const send = (action: SpindleAction) => {
    // Checked again here: the machine may have changed while the dialog was open.
    if (!canUseSpindleAction(action, gate) || (needsSpindleConfirm(action) && !checked.ok)) {
      return;
    }
    if (needsSpindleConfirm(action)) {
      tabletPrefs.update((prefs) => ({ ...prefs, spindleSpeed: speed }));
    }
    typedController.commands.gcode(spindleCommand(action, speed));
  };

  const request = (action: SpindleAction) => {
    if (needsSpindleConfirm(action)) {
      setTouched(true);
      setPending(action);
    } else {
      send(action);
    }
  };

  const confirmed = () => {
    const action = pending;
    setPending(null);
    if (action) {
      send(action);
    }
  };

  const key = (action: SpindleAction, label: string, extra: { pressed?: boolean; variant?: 'danger' } = {}) => (
    <TouchButton
      className={styles.key}
      variant={extra.variant}
      pressed={extra.pressed}
      disabled={!allowed(action)}
      data-testid={`tablet-spindle-${action}`}
      onClick={() => request(action)}
    >
      {label}
    </TouchButton>
  );

  const directionLabel = direction === 'cw' ? i18n._('CW (M3)') : (direction === 'ccw' ? i18n._('CCW (M4)') : i18n._('Off (M5)'));
  const coolantLabel = coolant.mist || coolant.flood
    ? [coolant.mist ? i18n._('Mist (M7)') : '', coolant.flood ? i18n._('Flood (M8)') : ''].filter(Boolean).join(' + ')
    : i18n._('Off (M9)');
  const title = laserMode ? i18n._('Laser & coolant') : i18n._('Spindle & coolant');

  return (
    <>
      <Sheet open={open} placement="center" title={title} onClose={onClose} data-testid="tablet-spindle-sheet">
        <div className={styles.body}>
          <div className={styles.state} data-testid="tablet-spindle-state" data-spindle={direction} data-mist={coolant.mist} data-flood={coolant.flood}>
            <div className={styles.stateItem}>
              <span className={styles.stateLabel}>{laserMode ? i18n._('Laser') : i18n._('Spindle')}</span>
              <span className={styles.stateValue} data-testid="tablet-spindle-state-spindle">{directionLabel}</span>
            </div>
            <div className={styles.stateItem}>
              <span className={styles.stateLabel}>{i18n._('Spindle Speed')}</span>
              <span className={styles.stateValue} data-testid="tablet-spindle-state-speed">{`${Math.round(spindleSpeed)} rpm`}</span>
            </div>
            <div className={styles.stateItem}>
              <span className={styles.stateLabel}>{i18n._('Coolant')}</span>
              <span className={styles.stateValue} data-testid="tablet-spindle-state-coolant">{coolantLabel}</span>
            </div>
          </div>

          <label className={styles.speed}>
            <span className={styles.speedLabel}>{laserMode ? i18n._('Laser power (S)') : i18n._('Speed (S)')}</span>
            <input
              type="text"
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              className={`${styles.input}${speedError ? ` ${styles.invalid}` : ''}`}
              aria-invalid={speedError !== null}
              data-testid="tablet-spindle-speed"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setTouched(true);
              }}
              onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
            />
            <span className={styles.unit}>rpm</span>
          </label>
          {speedError
            ? <p className={styles.fieldError} data-testid="tablet-spindle-speed-invalid">{speedError}</p>
            : (
              <p className={tooFast ? styles.fieldError : styles.range} data-testid="tablet-spindle-speed-hint">
                {maxSpeed !== null
                  ? i18n._('Maximum $30: {{- max}} rpm. 0 starts without an S value.', { max: maxSpeed })
                  : i18n._('0 starts without an S value.')}
              </p>
            )}

          <div className={styles.group} role="group" aria-label={laserMode ? i18n._('Laser') : i18n._('Spindle')}>
            {key('cw', i18n._('CW (M3)'), { pressed: direction === 'cw' })}
            {key('ccw', i18n._('CCW (M4)'), { pressed: direction === 'ccw' })}
            {key('stop', i18n._('Stop (M5)'), { variant: 'danger' })}
          </div>
          <div className={styles.group} role="group" aria-label={i18n._('Coolant')}>
            {key('mist', i18n._('Mist (M7)'), { pressed: coolant.mist })}
            {key('flood', i18n._('Flood (M8)'), { pressed: coolant.flood })}
            {key('off', i18n._('Off (M9)'))}
          </div>

          {laserMode && (
            <InlineMessage tone="info" data-testid="tablet-spindle-laser">
              {i18n._('Laser mode ($32=1): M3 and M4 arm the laser. It fires only while the machine moves.')}
            </InlineMessage>
          )}
          {blocked && <InlineMessage tone="warn" data-testid="tablet-spindle-blocked">{blocked}</InlineMessage>}
        </div>
      </Sheet>
      <ConfirmDialog
        open={open && pending !== null}
        data-testid="tablet-spindle-confirm"
        title={laserMode ? i18n._('Start laser?') : i18n._('Start spindle?')}
        message={speed > 0
          ? (laserMode
            ? i18n._('The laser starts with S{{- speed}}. Is the work area clear?', { speed })
            : i18n._('The spindle starts with S{{- speed}}. Is the work area clear?', { speed }))
          : i18n._('The spindle starts without an S value (the last one applies). Is the work area clear?')}
        confirmLabel={pending === 'ccw' ? i18n._('CCW (M4)') : i18n._('CW (M3)')}
        onCancel={() => setPending(null)}
        onConfirm={confirmed}
      />
    </>
  );
};

export const mapMachineToSpindleSheet = (machine: MachineState) => {
  const { connection, status, modal, settings, workflow } = machine;
  return {
    isOpen: connection.isOpen,
    controllerType: connection.controllerType,
    activeState: status ? status.activeState : '',
    workflowState: workflow.state,
    modalSpindle: modal ? modal.spindle : '',
    modalCoolant: modal ? modal.coolant.join(' ') : '',
    spindleSpeed: status ? status.spindleSpeed : 0,
    laserMode: !!settings && settings.laserMode,
    maxSpeed: maxSpindleSpeed(settings ? settings.raw : undefined),
  };
};

export default connectMachine(mapMachineToSpindleSheet)(SpindleSheet) as unknown as React.ComponentType<SpindleSheetOwnProps>;
