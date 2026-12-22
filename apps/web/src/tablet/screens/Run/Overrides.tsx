import React from 'react';
import i18n from 'app/lib/i18n';
import { typedController } from 'app/lib/controller';
import { Card, SegmentedControl, TouchButton } from '../../ui';
import { formatPercent } from '../../lib/format';
import Percent from './Percent';
import styles from './Overrides.styl';

type Step = -10 | -1 | 1 | 10;

interface Props {
  feed: number | null;
  spindle: number | null;
  rapid: number | null;
  /** Realtime overrides work in any state while connected; only the connection gates them. */
  enabled: boolean;
}

interface RowProps {
  id: 'feed' | 'spindle';
  label: string;
  value: number | null;
  enabled: boolean;
  onStep: (step: Step | 0) => void;
}

const STEPS: Array<{ step: Step; key: string; label: string }> = [
  { step: -10, key: 'minus10', label: '-10' },
  { step: -1, key: 'minus1', label: '-1' },
  { step: 1, key: 'plus1', label: '+1' },
  { step: 10, key: 'plus10', label: '+10' },
];

const OverrideRow = ({ id, label, value, enabled, onStep }: RowProps) => (
  <div className={styles.row} data-testid={`tablet-run-ov-${id}`}>
    <div className={styles.head}>
      <span className={styles.label}>{label}</span>
      <span className={styles.value} data-testid={`tablet-run-ov-${id}-value`}>
        {value === null ? '--' : <Percent value={value} />}
      </span>
    </div>
    <div className={styles.buttons}>
      {STEPS.slice(0, 2).map(({ step, key, label: text }) => (
        <TouchButton
          key={key} variant="secondary" disabled={!enabled}
          chip
          aria-label={i18n._('{{- name}} override {{- step}} percent', { name: label, step: text })}
          data-testid={`tablet-run-ov-${id}-${key}`}
          onClick={() => onStep(step)}
        >
          {text}
        </TouchButton>
      ))}
      <TouchButton
        variant="primary" chip disabled={!enabled}
        aria-label={i18n._('Reset {{- name}} override to 100 percent', { name: label })}
        data-testid={`tablet-run-ov-${id}-reset`}
        onClick={() => onStep(0)}
      >
        {formatPercent(100)}
      </TouchButton>
      {STEPS.slice(2).map(({ step, key, label: text }) => (
        <TouchButton
          key={key} variant="secondary" disabled={!enabled}
          chip
          aria-label={i18n._('{{- name}} override {{- step}} percent', { name: label, step: text })}
          data-testid={`tablet-run-ov-${id}-${key}`}
          onClick={() => onStep(step)}
        >
          {text}
        </TouchButton>
      ))}
    </div>
  </div>
);

const RAPID_VALUES = [25, 50, 100] as const;

/** Feed / spindle / rapid override controls; the same realtime commands as the desktop Grbl widget. */
class Overrides extends React.PureComponent<Props> {
  private feed = (step: Step | 0) => typedController.commands.feedOverride(step);

  private spindle = (step: Step | 0) => typedController.commands.spindleOverride(step);

  private rapid = (value: number) => {
    if (value === 25 || value === 50 || value === 100) {
      typedController.commands.rapidOverride(value);
    }
  };

  render() {
    const { feed, spindle, rapid, enabled } = this.props;
    return (
      <Card className={styles.root} padding="sm" data-testid="tablet-run-overrides">
        <OverrideRow
          id="feed" label={i18n._('Feed')} value={feed}
          enabled={enabled} onStep={this.feed}
        />
        <OverrideRow
          id="spindle" label={i18n._('Spindle')} value={spindle}
          enabled={enabled} onStep={this.spindle}
        />
        <div className={styles.row} data-testid="tablet-run-ov-rapid">
          <div className={styles.head}>
            <span className={styles.label}>{i18n._('Rapid')}</span>
            <span className={styles.value} data-testid="tablet-run-ov-rapid-value">
              {rapid === null ? '--' : <Percent value={rapid} />}
            </span>
          </div>
          <div className={styles.buttons}>
            <div className={styles.rapidSpan}>
              <SegmentedControl<number>
                aria-label={i18n._('Rapid override')}
                fill
                variant="chips"
                disabled={!enabled}
                value={rapid === null ? -1 : rapid}
                options={RAPID_VALUES.map((v) => ({ value: v, label: formatPercent(v), testId: `tablet-run-ov-rapid-${v}` }))}
                onChange={this.rapid}
              />
            </div>
          </div>
        </div>
      </Card>
    );
  }
}

export default Overrides;
