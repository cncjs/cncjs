import i18n from 'app/lib/i18n';
import type { StateTone } from '../lib/stateTone';

/** Visible state names. Literals on purpose so the i18n scanner finds them. */
export const labelForTone = (tone: StateTone): string => {
  switch (tone) {
  case 'idle': return i18n._('Idle');
  case 'run': return i18n._('Run');
  case 'hold': return i18n._('Hold');
  case 'jog': return i18n._('Jog');
  case 'alarm': return i18n._('Alarm');
  case 'door': return i18n._('Door');
  case 'home': return i18n._('Home');
  case 'check': return i18n._('Check');
  case 'sleep': return i18n._('Sleep');
  case 'unsupported': return i18n._('Not Grbl');
  default: return i18n._('Offline');
  }
};

/** Second line of the pill from the Grbl sub-state (`Hold:0/1`, `Door:0..3`). */
export const detailForState = (tone: StateTone, subState: number): string | undefined => {
  if (tone === 'hold') {
    return subState === 1 ? i18n._('Stopping') : undefined;
  }
  if (tone === 'door') {
    switch (subState) {
    case 0: return i18n._('Closed, ready');
    case 1: return i18n._('Door ajar');
    case 2: return i18n._('Door open');
    case 3: return i18n._('Resuming');
    default: return undefined;
    }
  }
  return undefined;
};
