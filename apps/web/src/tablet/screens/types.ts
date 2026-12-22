import type React from 'react';
import type { IconName } from '../ui';

export type ScreenId = 'jog' | 'run' | 'console' | 'macros' | 'camera' | 'settings';

export type Orientation = 'portrait' | 'landscape';

/**
 * Props every screen component receives from the shell. Everything else (machine state, commands)
 * is obtained the same way widgets do it: `connectMachine` for state, `typedController` for commands.
 * See docs/tablet-ui.md.
 */
export interface ScreenProps {
  /**
   * True while this screen's tab is selected. Screens stay mounted (hidden) after their first visit
   * so state such as console output survives tab switches: pause expensive work (WebGL, timers)
   * when this is false.
   */
  isActive: boolean;
  /** Layout hint from the viewport (width >= height is landscape). CSS media queries work too. */
  orientation: Orientation;
}

export interface ScreenDefinition {
  id: ScreenId;
  /** Tab label. A function so the string is translated at render time, after i18n is initialised. */
  label: () => string;
  icon: IconName;
  component: React.ComponentType<ScreenProps>;
  /** `end` pins the tab to the bottom of the rail (Settings). */
  placement?: 'start' | 'end';
}
