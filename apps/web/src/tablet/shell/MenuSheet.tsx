import React from 'react';
import i18n from 'app/lib/i18n';
import type { ColorPref } from '../lib/colorPref';
import type { MachineActionGate } from '../lib/machineActions';
import { SegmentedControl, Sheet, TouchButton } from '../ui';
import MachineActions from './MachineActions';
import styles from './MenuSheet.styl';

interface MenuSheetProps {
  open: boolean;
  onClose: () => void;
  colorPref: ColorPref;
  onColorPref: (pref: ColorPref) => void;
  onDesktop: () => void;
  onConnection: () => void;
  /** Only passed when authentication is enabled on the server. */
  onSignOut?: () => void;
  version: string;
  /** Machine state for the machine actions. */
  machine: MachineActionGate;
}

const MenuSheet = (props: MenuSheetProps) => (
  <Sheet
    open={props.open} onClose={props.onClose} title={i18n._('Menu')}
    data-testid="tablet-menu-sheet"
  >
    <h3 className={styles.heading}>{i18n._('Machine')}</h3>
    <MachineActions {...props.machine} testIdPrefix="tablet-menu" onDone={props.onClose} />

    <h3 className={styles.heading}>{i18n._('Appearance')}</h3>
    <SegmentedControl<ColorPref>
      aria-label={i18n._('Appearance')}
      data-testid="tablet-menu-color"
      value={props.colorPref}
      onChange={props.onColorPref}
      options={[
        { value: 'auto', label: i18n._('Auto'), testId: 'tablet-menu-color-auto' },
        { value: 'light', label: i18n._('Light'), testId: 'tablet-menu-color-light' },
        { value: 'dark', label: i18n._('Dark'), testId: 'tablet-menu-color-dark' },
      ]}
    />
    <p className={styles.hint}>{i18n._('Applies to this device only. Auto follows the setting of the desktop UI.')}</p>

    <h3 className={styles.heading}>{i18n._('Interface')}</h3>
    <div className={styles.stack}>
      <TouchButton
        fullWidth size="lg" icon="plug"
        data-testid="tablet-menu-connection" onClick={props.onConnection}
      >
        {i18n._('Connection')}
      </TouchButton>
      <TouchButton
        fullWidth size="lg" icon="desktop"
        data-testid="tablet-menu-desktop" onClick={props.onDesktop}
      >
        {i18n._('Desktop UI')}
      </TouchButton>
      {props.onSignOut && (
        <TouchButton
          fullWidth size="lg" icon="signout"
          data-testid="tablet-menu-signout" onClick={props.onSignOut}
        >
          {i18n._('Sign Out')}
        </TouchButton>
      )}
    </div>
    <p className={styles.version}>{props.version}</p>
  </Sheet>
);

export default MenuSheet;
