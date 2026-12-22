import React, { useEffect, useMemo, useRef, useState } from 'react';
import i18n from 'app/lib/i18n';
import { typedController } from 'app/lib/controller';
import { tabletPrefs, PROBE_COMMANDS, PROBE_LIMITS, type ProbeCommand } from '../../lib/prefs';
import {
  CodeBlock, InlineMessage, SegmentedControl, Sheet, TouchButton, showToast,
} from '../../ui';
import type { MachineGate, Units } from './jogLogic';
import {
  PROBE_FIELDS, buildProbeLines, canProbe, parseProbeLine, toFieldText, toProbePrefs, validateProbeInput,
  type ProbeEvent, type ProbeField, type ProbeFieldError,
} from './probeLogic';
import styles from './ProbeSheet.styl';

export interface ProbeSheetProps {
  units: Units;
  /** Active work coordinate system (G54..G59), '' while unknown. */
  wcs: string;
  gate: MachineGate;
  /** The probe pin (`Pn:P` in the status report) is triggered right now. */
  probeActive: boolean;
  onClose: () => void;
}

type Phase = 'edit' | 'confirm' | 'running' | 'failed';

const fieldLabel = (field: ProbeField): string => {
  switch (field) {
  case 'depth': return i18n._('Probe Depth');
  case 'feed': return i18n._('Probe Feedrate');
  case 'plateHeight': return i18n._('Touch Plate Thickness');
  default: return i18n._('Retraction Distance');
  }
};

const commandHint = (command: ProbeCommand): string => {
  switch (command) {
  case 'G38.2': return i18n._('G38.2 probe toward workpiece, stop on contact, signal error if failure');
  case 'G38.3': return i18n._('G38.3 probe toward workpiece, stop on contact');
  case 'G38.4': return i18n._('G38.4 probe away from workpiece, stop on loss of contact, signal error if failure');
  default: return i18n._('G38.5 probe away from workpiece, stop on loss of contact');
  }
};

const errorText = (error: ProbeFieldError, field: ProbeField, units: Units): string => {
  switch (error) {
  case 'number': return i18n._('Enter a value.');
  case 'positive': return i18n._('The value must be greater than 0.');
  case 'min': return i18n._('The value must not be negative.');
  default: {
    const max = PROBE_LIMITS[field].max;
    return i18n._('The value must be at most {{- limit}}.', { limit: toFieldText(max, units) });
  }
  }
};

const initialTexts = (units: Units): Record<ProbeField, string> => {
  const { probe } = tabletPrefs.get();
  return {
    depth: toFieldText(probe.depth, units),
    feed: toFieldText(probe.feed, units),
    plateHeight: toFieldText(probe.plateHeight, units),
    retraction: toFieldText(probe.retraction, units),
  };
};

/** Why the probe cannot start now. */
const blockText = (gate: MachineGate): string => (
  gate.isOpen
    ? i18n._('Probing needs a Grbl machine that is Idle with no program running. It is {{- state}} now.', { state: gate.activeState || '?' })
    : i18n._('Not connected. Use the connection chip in the status bar.')
);

const failureText = (event: ProbeEvent, depth: string, unit: string): string => {
  if (event.kind === 'alarm') {
    if (event.code === 4) {
      return i18n._('Probe alarm (ALARM:4): the probe was not in the expected state before the move. Check the cable and that the tool does not already touch the plate. No zero was set.');
    }
    if (event.code === 5) {
      return i18n._('Probe alarm (ALARM:5): no contact within {{- depth}} {{- unit}}. Check that the tool is above the touch plate and that it is connected, or raise the probe depth. No zero was set.', { depth, unit });
    }
    return i18n._('The machine raised alarm {{- code}} while probing. No zero was set.', { code: event.code });
  }
  return i18n._('No contact within {{- depth}} {{- unit}}. This probe command raises no alarm, so Z zero was set at the end of the move: set it again.', { depth, unit });
};

/**
 * Z probe sheet: probe command, touch plate thickness, depth, feed and retraction (stored per device, shown in the
 * machine's units), the exact G-code, a confirm, then the run. The result is the new Z zero of the active WCS.
 * Mounted only while open.
 */
const ProbeSheet = ({
  units, wcs, gate, probeActive, onClose,
}: ProbeSheetProps) => {
  const [command, setCommand] = useState<ProbeCommand>(() => tabletPrefs.get().probe.command);
  const [texts, setTexts] = useState(() => initialTexts(units));
  const [phase, setPhase] = useState<Phase>('edit');
  const [failure, setFailure] = useState<string | null>(null);
  const stopListening = useRef<(() => void) | null>(null);

  useEffect(() => () => stopListening.current?.(), []);

  // The parser switched between mm and inch: show the stored values in the new units.
  const unitsRef = useRef(units);
  useEffect(() => {
    if (unitsRef.current !== units) {
      unitsRef.current = units;
      setTexts(initialTexts(units));
    }
  }, [units]);

  // The machine went into Alarm (Stop, door, ...) while probing and no probe line said why.
  useEffect(() => {
    if (phase === 'running' && gate.activeState === 'Alarm') {
      stopListening.current?.();
      setFailure(i18n._('The machine is in Alarm. Probing stopped and no zero was set.'));
      setPhase('failed');
    }
  }, [phase, gate.activeState]);

  // The message sits below the fields: bring it into view on short screens
  useEffect(() => {
    if (phase === 'failed' || phase === 'confirm') {
      const id = phase === 'failed' ? 'tablet-probe-error' : 'tablet-probe-confirm';
      document.querySelector(`[data-testid="${id}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [phase]);

  const unit = units === 'in' ? 'in' : 'mm';
  const checked = useMemo(() => validateProbeInput(texts, units), [texts, units]);
  const lines = useMemo(
    () => (checked.ok ? buildProbeLines(command, checked.values.display, wcs) : []),
    [checked, command, wcs],
  );
  const allowed = canProbe(gate);
  const canStart = checked.ok && allowed && phase === 'edit';

  const edit = (field: ProbeField, text: string) => setTexts((current) => ({ ...current, [field]: text }));

  const finish = (event: ProbeEvent) => {
    stopListening.current?.();
    if (event.kind === 'result' && event.contact) {
      showToast(i18n._('Z zero set by probing (touch plate {{- height}} {{- unit}}).', {
        height: checked.ok ? checked.values.display.plateHeight : '', unit,
      }), 'ok');
      onClose();
      return;
    }
    setFailure(failureText(event, checked.ok ? String(checked.values.display.depth) : '', unit));
    setPhase('failed');
  };

  const run = () => {
    // Checked again here: the machine may have changed while the question was open.
    if (!checked.ok || !canProbe(gate)) {
      setPhase('edit');
      return;
    }
    tabletPrefs.update((prefs) => ({ ...prefs, probe: toProbePrefs(command, checked.values) }));
    // G38.3 and G38.5 raise no alarm without contact: their `[PRB:...:0]` is the failure. For G38.2/G38.4 it is followed by ALARM:5.
    const signalsError = command === 'G38.2' || command === 'G38.4';
    const onRead = (line: string) => {
      const event = parseProbeLine(String(line));
      if (event && (event.kind === 'alarm' || event.contact || !signalsError)) {
        finish(event);
      }
    };
    typedController.addListener('serialport:read', onRead);
    stopListening.current = () => {
      typedController.removeListener('serialport:read', onRead);
      stopListening.current = null;
    };
    setFailure(null);
    setPhase('running');
    typedController.commands.gcode(lines);
  };

  // Stops the move at once (soft reset, same as the Reset key in the control bar, which the sheet covers).
  const stop = () => typedController.commands.reset();

  const close = () => {
    if (phase === 'running') {
      return;
    }
    if (checked.ok) {
      tabletPrefs.update((prefs) => ({ ...prefs, probe: toProbePrefs(command, checked.values) }));
    }
    onClose();
  };

  const footer = (() => {
    if (phase === 'running') {
      return (
        <TouchButton fullWidth variant="danger" icon="stop" data-testid="tablet-probe-stop" onClick={stop}>
          {i18n._('Stop')}
        </TouchButton>
      );
    }
    if (phase === 'confirm') {
      return (
        <>
          <TouchButton fullWidth data-testid="tablet-probe-confirm-back" onClick={() => setPhase('edit')}>
            {i18n._('Back')}
          </TouchButton>
          <TouchButton fullWidth variant="primary" data-testid="tablet-probe-confirm-start" onClick={run}>
            {i18n._('Start probing')}
          </TouchButton>
        </>
      );
    }
    return (
      <>
        <TouchButton fullWidth data-testid="tablet-probe-cancel" onClick={close}>
          {phase === 'failed' ? i18n._('Close') : i18n._('Cancel')}
        </TouchButton>
        <TouchButton
          fullWidth
          variant="primary"
          disabled={!canStart && phase === 'edit'}
          data-testid="tablet-probe-start"
          onClick={() => (phase === 'failed' ? setPhase('edit') : setPhase('confirm'))}
        >
          {phase === 'failed' ? i18n._('Try again') : i18n._('Probe Z')}
        </TouchButton>
      </>
    );
  })();

  const locked = phase !== 'edit' && phase !== 'failed';

  return (
    <Sheet
      open
      title={i18n._('Probe Z')}
      hideClose
      onClose={close}
      data-testid="tablet-probe-sheet"
      footer={footer}
    >
      <div className={styles.layout}>
        <div className={styles.form}>
          <SegmentedControl<ProbeCommand>
            aria-label={i18n._('Probe Command')}
            data-testid="tablet-probe-command"
            value={command}
            disabled={locked}
            onChange={setCommand}
            options={PROBE_COMMANDS.map((value) => ({ value, label: value, testId: `tablet-probe-command-${value}` }))}
          />
          <p className={styles.hint} data-testid="tablet-probe-command-hint">{commandHint(command)}</p>
          <div className={styles.fields}>
            {PROBE_FIELDS.map((field) => {
              const error = !checked.ok ? checked.errors[field] : undefined;
              const label = field === 'feed' ? `${fieldLabel(field)} (${unit}/min)` : `${fieldLabel(field)} (${unit})`;
              return (
                <label key={field} className={styles.field}>
                  <span className={styles.label}>{label}</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    enterKeyHint="done"
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className={`${styles.input}${error ? ` ${styles.invalid}` : ''}`}
                    aria-invalid={error !== undefined}
                    disabled={locked}
                    data-testid={`tablet-probe-${field}`}
                    value={texts[field]}
                    onChange={(event) => edit(field, event.target.value)}
                    onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
                  />
                  {error && (
                    <span className={styles.fieldError} data-testid={`tablet-probe-${field}-error`}>
                      {errorText(error, field, units)}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </div>
        <div className={styles.side}>
          <div className={styles.label}>{i18n._('G-code that will be sent')}</div>
          <CodeBlock code={lines.join('\n')} maxHeight="180px" className={styles.code} data-testid="tablet-probe-code" />
          <div className={styles.pin} data-testid="tablet-probe-pin" data-triggered={probeActive ? 'true' : 'false'}>
            <span className={styles.pinDot} aria-hidden="true" />
            <span>
              {i18n._('Probe input')}
              {': '}
              <strong>{probeActive ? i18n._('Triggered') : i18n._('Not triggered')}</strong>
            </span>
          </div>
          <p className={styles.hint} data-testid="tablet-probe-test-hint">
            {i18n._('Test the probe connection: touch the tool to the plate. The probe input must show Triggered and go back to Not triggered when you lift it.')}
          </p>
        </div>
      </div>
      {!allowed && phase === 'edit' && (
        <InlineMessage tone="warn" data-testid="tablet-probe-blocked">{blockText(gate)}</InlineMessage>
      )}
      {phase === 'confirm' && (
        <InlineMessage tone="warn" title={i18n._('Ready to probe?')} data-testid="tablet-probe-confirm">
          {i18n._('Is the tool above the touch plate? Is the touch plate connected?')}
        </InlineMessage>
      )}
      {phase === 'running' && (
        <InlineMessage tone="info" title={i18n._('Probing')} data-testid="tablet-probe-running">
          {i18n._('The machine is probing. Tap Stop to halt it.')}
        </InlineMessage>
      )}
      {phase === 'failed' && failure && (
        <InlineMessage tone="danger" data-testid="tablet-probe-error">{failure}</InlineMessage>
      )}
    </Sheet>
  );
};

export default ProbeSheet;
