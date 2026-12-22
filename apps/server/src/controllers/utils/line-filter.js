import { ensureArray, ensureString } from 'ensure-type';
import * as gcodeParser from 'gcode-parser';
import evaluateAssignmentExpression from '../../lib/evaluate-assignment-expression';
import x from '../../lib/json-stringify';
import translateExpression from '../../lib/translate-expression';
import config from '../../services/configstore';
import {
  BUILTIN_COMMAND_MSG,
  BUILTIN_COMMAND_WAIT,
  TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS,
  TOOL_CHANGE_POLICY_SEND_M6_COMMANDS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO,
  TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING,
} from '../constants';
import * as builtinCommand from './builtin-command';
import { isM0, isM1, isM6, replaceM6 } from './gcode';

/**
 * Creates the `dataFilter` of a Feeder or Sender.
 *
 * The program line filter handles the builtin `%msg`, `%wait` and `%expr`
 * commands, expression translation (`G0 X[posx - 8]`) and the M0/M1/M6 pause
 * policies. The feeder and the sender share all of that and differ only in how
 * they pause and in the extra log detail, which is why those two are injected.
 *
 * @param {object} options
 * @param {function} options.populateContext `(context) => context` fills the evaluation context with the machine state.
 * @param {function} options.getMessageSlot `() => MessageSlot` returns the slot that carries `%msg` text to the next pause.
 * @param {function} options.holdWait `(data, originalLine) => void` is called for `%wait`. It takes the pending `%msg` itself (`messageSlot.take() ?? originalLine`) so the order of side effects stays under the caller's control.
 * @param {function} options.pause `(data, originalLine) => void` is called for M0, M1 and (policy permitting) M6, same contract as `holdWait`.
 * @param {function} options.onToolChange `() => void` is called for M6 under the manual tool change policies, after `pause`.
 * @param {function} [options.getLogDetail] `() => string` returns a suffix for the debug log lines (evaluated once per line, before the context is populated).
 * @param {object} options.log Logger.
 * @returns {function} `(line, context) => string`
 */
export const createLineFilter = ({
  populateContext,
  getMessageSlot,
  holdWait,
  pause,
  onToolChange,
  getLogDetail = () => '',
  log,
}) => (line, context) => {
  const originalLine = line;
  const detail = getLogDetail();
  line = line.trim();
  context = populateContext(context);

  if (line[0] === '%') {
    const [command, commandArgs] = ensureArray(builtinCommand.match(line));

    // %msg
    if (command === BUILTIN_COMMAND_MSG) {
      log.debug(`${command}: line=${x(originalLine)}${detail}`);
      const msg = translateExpression(commandArgs, context);
      getMessageSlot().put(msg);
      return '';
    }

    // %wait
    if (command === BUILTIN_COMMAND_WAIT) {
      log.debug(`${command}: line=${x(originalLine)}${detail}`);
      holdWait(BUILTIN_COMMAND_WAIT, originalLine);
      const delay = parseFloat(commandArgs) || 0.5; // in seconds
      const pauseValue = delay.toFixed(3) * 1;
      return `G4 P${pauseValue}`; // dwell
    }

    // Expression
    // %_x=posx,_y=posy,_z=posz
    const parts = line.split(/;(.*)/s); // `s` is the modifier for single-line mode
    const expr = ensureString(parts[0]).trim().slice(1);
    log.debug(`%: expr=${x(expr)}, line=${x(originalLine)}${detail}`);
    evaluateAssignmentExpression(expr, context);
    return '';
  }

  // Example: `G0 X[posx - 8] Y[ymax]` is converted to `G0 X2 Y50`
  line = translateExpression(line, context);

  const { line: strippedLine, words } = gcodeParser.parseLine(line, {
    flatten: true,
    lineMode: 'stripped',
  });
  line = strippedLine;

  // M0 Program Pause
  if (words.find(isM0)) {
    log.debug(`M0 Program Pause: line=${x(originalLine)}${detail}`);

    pause('M0', originalLine);
  }

  // M1 Program Pause
  if (words.find(isM1)) {
    log.debug(`M1 Program Pause: line=${x(originalLine)}${detail}`);

    pause('M1', originalLine);
  }

  // M6 Tool Change
  if (words.find(isM6)) {
    log.debug(`M6 Tool Change: line=${x(originalLine)}${detail}`);

    const toolChangePolicy = config.get('tool.toolChangePolicy', TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS);
    const isManualToolChange = [
      TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_WCS,
      TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_TLO,
      TOOL_CHANGE_POLICY_MANUAL_TOOL_CHANGE_CUSTOM_PROBING,
    ].includes(toolChangePolicy);

    if (toolChangePolicy === TOOL_CHANGE_POLICY_IGNORE_M6_COMMANDS) {
      // Ignore M6 commands
      line = replaceM6(line, (x) => `(${x})`); // replace with parentheses

      pause('M6', originalLine);
    } else if (toolChangePolicy === TOOL_CHANGE_POLICY_SEND_M6_COMMANDS) {
      // Send M6 commands
    } else if (isManualToolChange) {
      // Manual Tool Change
      line = replaceM6(line, (x) => `(${x})`); // replace with parentheses

      pause('M6', originalLine);

      onToolChange();
    }
  }

  return line;
};

export default createLineFilter;
