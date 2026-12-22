import React, { useState } from 'react';
import i18n from 'app/lib/i18n';
import connectMachine from 'app/lib/machine/connectMachine';
import type { MachineState } from 'app/lib/machine';
import { SegmentedControl } from '../../ui';
import type { ScreenProps } from '../types';
import GrblSettingsView from './GrblSettingsView';
import KeypadSettings from './KeypadSettings';
import Preferences from './Preferences';
import styles from './index.styl';

interface SettingsMachineProps {
  raw: Record<string, string> | null;
  isOpen: boolean;
  controllerType: string;
  activeState: string;
  workflowState: string;
}

type Section = 'prefs' | 'keypad' | 'grbl';

const SettingsScreen = (props: ScreenProps & SettingsMachineProps) => {
  const [section, setSection] = useState<Section>('prefs');
  const {
    orientation, isActive, ...machine
  } = props;

  return (
    <div className={styles.root} data-testid="tablet-settings-screen" data-orientation={orientation}>
      <SegmentedControl<Section>
        aria-label={i18n._('Settings section')}
        data-testid="tablet-settings-section"
        fill={false}
        value={section}
        onChange={setSection}
        options={[
          { value: 'prefs', label: i18n._('This tablet'), testId: 'tablet-settings-section-prefs' },
          { value: 'keypad', label: i18n._('Keypad'), testId: 'tablet-settings-section-keypad' },
          { value: 'grbl', label: i18n._('Grbl settings ($$)'), testId: 'tablet-settings-section-grbl' },
        ]}
      />
      <div className={styles.body} hidden={section !== 'prefs'}>
        <Preferences orientation={orientation} />
      </div>
      <div className={styles.body} hidden={section !== 'keypad'}>
        {section === 'keypad' && <KeypadSettings orientation={orientation} />}
      </div>
      <div className={styles.body} hidden={section !== 'grbl'}>
        <GrblSettingsView {...machine} isActive={isActive && section === 'grbl'} />
      </div>
    </div>
  );
};

export const mapMachineToSettings = (machine: MachineState): SettingsMachineProps => ({
  raw: machine.settings ? machine.settings.raw : null,
  isOpen: machine.connection.isOpen,
  controllerType: machine.connection.controllerType,
  activeState: machine.status ? machine.status.activeState : '',
  workflowState: machine.workflow.state,
});

export default connectMachine(mapMachineToSettings)(SettingsScreen) as unknown as React.ComponentType<ScreenProps>;
