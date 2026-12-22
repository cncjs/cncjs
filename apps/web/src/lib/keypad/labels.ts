import i18n from 'app/lib/i18n';

/** Human readable name of an action. `macro:<id>` shows the macro name when it is known. */
export const actionLabel = (action: string, macroName?: string): string => {
  switch (action) {
  case 'jog:x+': return i18n._('Jog X+');
  case 'jog:x-': return i18n._('Jog X-');
  case 'jog:y+': return i18n._('Jog Y+');
  case 'jog:y-': return i18n._('Jog Y-');
  case 'jog:z+': return i18n._('Jog Z+');
  case 'jog:z-': return i18n._('Jog Z-');
  case 'step:next': return i18n._('Next step size');
  case 'step:prev': return i18n._('Previous step size');
  case 'mode:toggle': return i18n._('Step / continuous');
  case 'cycle:start': return i18n._('Cycle start / resume');
  case 'feed:hold': return i18n._('Feed hold');
  case 'program:start': return i18n._('Start program');
  case 'program:stop': return i18n._('Stop program');
  case 'reset': return i18n._('Reset');
  case 'homing': return i18n._('Home');
  case 'unlock': return i18n._('Unlock');
  case 'zero:x': return i18n._('Zero X');
  case 'zero:y': return i18n._('Zero Y');
  case 'zero:z': return i18n._('Zero Z');
  case 'zero:xy': return i18n._('Zero XY');
  case 'zero:all': return i18n._('Zero XYZ');
  case 'goto:xy': return i18n._('Go to work zero XY');
  default:
    return action.startsWith('macro:')
      ? i18n._('Macro: {{name}}', { name: macroName || action.slice('macro:'.length) })
      : action;
  }
};

/** Why a key was not executed (`KeypadStatus.lastAction.code`). */
export const refusalLabel = (code: string | undefined, fallback?: string): string => {
  switch (code) {
  case 'no-controller': return i18n._('No serial port is open.');
  case 'ambiguous-controller': return i18n._('Several ports are open. Set keypad.port in the config file.');
  case 'unsupported': return i18n._('This needs a Grbl controller.');
  case 'job-running': return i18n._('A program is running.');
  case 'job-active': return i18n._('Not while a program runs or is paused.');
  case 'not-idle': return i18n._('The machine is not idle.');
  case 'tool-change': return i18n._('Waiting for a tool change. Resume on the screen.');
  case 'no-program': return i18n._('No G-code program is loaded.');
  default: return fallback || i18n._('The key was not executed.');
  }
};
