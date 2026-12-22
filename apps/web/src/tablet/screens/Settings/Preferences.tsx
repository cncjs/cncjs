import React, { useEffect, useState } from 'react';
import i18n from 'app/lib/i18n';
import {
  type ColorPref, changeColorPref, readColorPref, subscribeColorPref, COLOR_PREF_KEY,
} from '../../lib/colorPref';
import { applyLanguagePref } from '../../lib/language';
import {
  DECIMAL_CHOICES, DEFAULT_FEED_PRESETS, DEFAULT_STEP_PRESETS, FEED_LIMITS, STEP_LIMITS, tabletPrefs,
  type LanguagePref, type TabletPrefs, type Units, snapToPresets,
} from '../../lib/prefs';
import { getBrowserStorage, removeItem } from '../../lib/storage';
import {
  Card, ConfirmDialog, SegmentedControl, TouchButton,
} from '../../ui';
import { PREFS_KEY as JOG_PREFS_KEY, formatWord } from '../Jog/jogLogic';
import PresetEditor from './PresetEditor';
import type { Orientation } from '../types';
import classNames from '../../lib/cx';
import styles from './index.styl';

const usePrefs = (): TabletPrefs => {
  const [prefs, setPrefs] = useState<TabletPrefs>(tabletPrefs.get());
  useEffect(() => tabletPrefs.subscribe(setPrefs), []);
  return prefs;
};

const useColorPref = (): ColorPref => {
  const [pref, setPref] = useState<ColorPref>(readColorPref());
  useEffect(() => subscribeColorPref(setPref), []);
  return pref;
};

interface RowProps {
  title: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}

export const Row = ({
  title, hint, children, className,
}: RowProps) => (
  <div className={classNames(styles.prefRow, className)}>
    <div className={styles.prefText}>
      <span className={styles.prefTitle}>{title}</span>
      {hint && <span className={styles.prefHint}>{hint}</span>}
    </div>
    <div className={styles.prefControl}>{children}</div>
  </div>
);

interface SwitchProps {
  label: string;
  value: boolean;
  onChange: (value: boolean) => void;
  testId: string;
}

export const Switch = ({
  label, value, onChange, testId,
}: SwitchProps) => (
  <SegmentedControl<'on' | 'off'>
    aria-label={label}
    data-testid={testId}
    fill={false}
    value={value ? 'on' : 'off'}
    onChange={(next) => onChange(next === 'on')}
    options={[
      { value: 'off', label: i18n._('Off'), testId: `${testId}-off` },
      { value: 'on', label: i18n._('On'), testId: `${testId}-on` },
    ]}
  />
);

/** The tablet's per-device preferences (localStorage, this device only). */
const Preferences = ({ orientation }: { orientation: Orientation }) => {
  const prefs = usePrefs();
  const color = useColorPref();
  const [units, setUnits] = useState<Units>('mm');
  const [confirmReset, setConfirmReset] = useState(false);

  const update = (change: (p: TabletPrefs) => TabletPrefs) => tabletPrefs.update(change);
  const unitLabel = units === 'in' ? 'in' : 'mm';
  const feedUnit = `${unitLabel}/min`;

  const setSteps = (values: number[]) => update((p) => ({
    ...p,
    stepPresets: { ...p.stepPresets, [units]: values },
    defaultStep: { ...p.defaultStep, [units]: snapToPresets(values, p.defaultStep[units], values[0]) },
  }));
  const setFeeds = (values: number[]) => update((p) => ({
    ...p,
    feedPresets: { ...p.feedPresets, [units]: values },
    defaultFeed: { ...p.defaultFeed, [units]: snapToPresets(values, p.defaultFeed[units], values[0]) },
  }));
  const restorePresets = () => update((p) => {
    const defaults = { mm: { step: 1, feed: 1000 }, in: { step: 0.1, feed: 50 } }[units];
    return {
      ...p,
      stepPresets: { ...p.stepPresets, [units]: [...DEFAULT_STEP_PRESETS[units]] },
      feedPresets: { ...p.feedPresets, [units]: [...DEFAULT_FEED_PRESETS[units]] },
      defaultStep: { ...p.defaultStep, [units]: defaults.step },
      defaultFeed: { ...p.defaultFeed, [units]: defaults.feed },
    };
  });

  const setLanguage = (language: LanguagePref) => {
    update((p) => ({ ...p, language }));
    applyLanguagePref(language);
  };

  const resetAll = () => {
    const storage = getBrowserStorage();
    tabletPrefs.reset();
    removeItem(storage, JOG_PREFS_KEY);
    removeItem(storage, COLOR_PREF_KEY);
    setConfirmReset(false);
    // The Jog screen keeps its selection in memory: a reload brings every screen back to the defaults.
    if (!applyLanguagePref('auto')) {
      window.location.reload();
    }
  };

  return (
    <div
      className={classNames(styles.prefs, orientation === 'landscape' ? styles.prefsLandscape : styles.prefsPortrait)}
      data-testid="tablet-settings-prefs"
    >
      <Card className={styles.card} data-testid="tablet-settings-jog-card">
        <div className={styles.cardHeader}>
          <h3 className={styles.heading}>{i18n._('Jog presets')}</h3>
          <SegmentedControl<Units>
            aria-label={i18n._('Unit system')}
            data-testid="tablet-settings-units"
            fill={false}
            value={units}
            onChange={setUnits}
            options={[
              { value: 'mm', label: 'mm', testId: 'tablet-settings-units-mm' },
              { value: 'in', label: 'in', testId: 'tablet-settings-units-in' },
            ]}
          />
        </div>
        <Row title={i18n._('Step sizes')} hint={unitLabel}>
          <PresetEditor
            label={i18n._('Step size')} values={prefs.stepPresets[units]} limits={STEP_LIMITS[units]}
            testId={`step-${units}`} onCommit={setSteps}
          />
        </Row>
        <Row title={i18n._('Default step')} hint={unitLabel}>
          <SegmentedControl<number>
            variant="chips"
            aria-label={i18n._('Default step')}
            data-testid="tablet-settings-default-step"
            value={prefs.defaultStep[units]}
            onChange={(value) => update((p) => ({ ...p, defaultStep: { ...p.defaultStep, [units]: value } }))}
            options={prefs.stepPresets[units].map((value) => ({
              value, label: formatWord(value), testId: `tablet-settings-default-step-${formatWord(value)}`,
            }))}
          />
        </Row>
        <Row title={i18n._('Feed rates')} hint={feedUnit}>
          <PresetEditor
            label={i18n._('Feed rate')} values={prefs.feedPresets[units]} limits={FEED_LIMITS[units]}
            testId={`feed-${units}`} onCommit={setFeeds}
          />
        </Row>
        <Row title={i18n._('Default feed')} hint={feedUnit}>
          <SegmentedControl<number>
            variant="chips"
            aria-label={i18n._('Default feed')}
            data-testid="tablet-settings-default-feed"
            value={prefs.defaultFeed[units]}
            onChange={(value) => update((p) => ({ ...p, defaultFeed: { ...p.defaultFeed, [units]: value } }))}
            options={prefs.feedPresets[units].map((value) => ({
              value, label: formatWord(value), testId: `tablet-settings-default-feed-${formatWord(value)}`,
            }))}
          />
        </Row>
        <div className={styles.cardFooter}>
          <TouchButton variant="ghost" data-testid="tablet-settings-presets-restore" onClick={restorePresets}>
            {i18n._('Restore standard values')}
          </TouchButton>
        </div>
      </Card>

      <div className={styles.stack}>
        <Card className={styles.card} data-testid="tablet-settings-display-card">
          <h3 className={styles.heading}>{i18n._('Display')}</h3>
          <Row title={i18n._('Decimals in mm')} hint={i18n._('Position readout')}>
            <SegmentedControl<number>
              aria-label={i18n._('Decimals in mm')}
              data-testid="tablet-settings-decimals-mm"
              fill={false}
              value={prefs.decimals.mm}
              onChange={(value) => update((p) => ({ ...p, decimals: { ...p.decimals, mm: value } }))}
              options={DECIMAL_CHOICES.mm.map((value) => ({
                value, label: (0).toFixed(value), testId: `tablet-settings-decimals-mm-${value}`,
              }))}
            />
          </Row>
          <Row title={i18n._('Decimals in inch')} hint={i18n._('Position readout')}>
            <SegmentedControl<number>
              aria-label={i18n._('Decimals in inch')}
              data-testid="tablet-settings-decimals-in"
              fill={false}
              value={prefs.decimals.in}
              onChange={(value) => update((p) => ({ ...p, decimals: { ...p.decimals, in: value } }))}
              options={DECIMAL_CHOICES.in.map((value) => ({
                value, label: (0).toFixed(value), testId: `tablet-settings-decimals-in-${value}`,
              }))}
            />
          </Row>
          <Row title={i18n._('Appearance')} hint={i18n._('Applies to this device only.')}>
            <SegmentedControl<ColorPref>
              aria-label={i18n._('Appearance')}
              data-testid="tablet-settings-color"
              value={color}
              onChange={changeColorPref}
              options={[
                { value: 'auto', label: i18n._('Auto'), testId: 'tablet-settings-color-auto' },
                { value: 'light', label: i18n._('Light'), testId: 'tablet-settings-color-light' },
                { value: 'dark', label: i18n._('Dark'), testId: 'tablet-settings-color-dark' },
              ]}
            />
          </Row>
          <Row title={i18n._('Language')} hint={i18n._('The page reloads when it changes.')}>
            <SegmentedControl<LanguagePref>
              aria-label={i18n._('Language')}
              data-testid="tablet-settings-language"
              value={prefs.language}
              onChange={setLanguage}
              options={[
                { value: 'auto', label: i18n._('Auto'), testId: 'tablet-settings-language-auto' },
                { value: 'de', label: 'Deutsch', testId: 'tablet-settings-language-de' },
                { value: 'en', label: 'English', testId: 'tablet-settings-language-en' },
              ]}
            />
          </Row>
        </Card>

        <Card className={styles.card} data-testid="tablet-settings-device-card">
          <h3 className={styles.heading}>{i18n._('Behavior')}</h3>
          <Row title={i18n._('Keep screen awake')} hint={i18n._('While the tablet UI is open. Jobs and held jog keys always do.')}>
            <Switch
              label={i18n._('Keep screen awake')} value={prefs.keepAwake} testId="tablet-settings-keep-awake"
              onChange={(keepAwake) => update((p) => ({ ...p, keepAwake }))}
            />
          </Row>
          <Row title={i18n._('Ask before macros that move')} hint={i18n._('Macros with motion commands need a confirmation.')}>
            <Switch
              label={i18n._('Ask before macros that move')} value={prefs.confirmMotionMacros} testId="tablet-settings-confirm-macros"
              onChange={(confirmMotionMacros) => update((p) => ({ ...p, confirmMotionMacros }))}
            />
          </Row>
          <div className={styles.cardFooter}>
            <TouchButton variant="danger" data-testid="tablet-settings-reset" onClick={() => setConfirmReset(true)}>
              {i18n._('Reset tablet settings')}
            </TouchButton>
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmReset}
        data-testid="tablet-settings-reset-confirm"
        title={i18n._('Reset tablet settings?')}
        message={i18n._('Presets, decimals, appearance, language and jog choices on this device go back to their defaults. The page reloads.')}
        confirmLabel={i18n._('Reset')}
        tone="danger"
        onCancel={() => setConfirmReset(false)}
        onConfirm={resetAll}
      />
    </div>
  );
};

export default Preferences;
