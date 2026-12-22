import i18n from 'app/lib/i18n';
import Camera from './Camera';
import Console from './Console';
import Jog from './Jog';
import Macros from './Macros';
import Run from './Run';
import Settings from './Settings';
import type { ScreenDefinition } from './types';

/**
 * The tabs of the tablet shell, in tab-bar order. Each screen lives in its own folder
 * (`screens/<Name>/index.tsx`, default export = the screen component) and only that folder
 * changes when a screen is implemented: this registry, the shell and the primitives stay untouched.
 */
export const screens: ReadonlyArray<ScreenDefinition> = [
  { id: 'jog', label: () => i18n._('Jog'), icon: 'jog', component: Jog },
  { id: 'run', label: () => i18n._('Run'), icon: 'run', component: Run },
  { id: 'console', label: () => i18n._('Console'), icon: 'console', component: Console },
  { id: 'macros', label: () => i18n._('Macros'), icon: 'macros', component: Macros },
  { id: 'camera', label: () => i18n._('Camera'), icon: 'camera', component: Camera },
  {
    id: 'settings', label: () => i18n._('Settings'), icon: 'settings', component: Settings, placement: 'end',
  },
];

export type { ScreenDefinition, ScreenId, ScreenProps, Orientation } from './types';
