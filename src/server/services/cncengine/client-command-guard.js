import { ensureArray } from 'ensure-type';
import {
  CLIENT_COMMAND_POLICY_ALLOWED,
  CLIENT_COMMAND_POLICY_PAUSED_JOGGING,
  CLIENT_COMMAND_POLICY_PAUSED_LOCKED,
  CLIENT_COMMANDS_ALLOWED_DURING_JOB,
  getRefusalMessage,
  isJogCommand,
  isReadOnlyQuery,
  toRealtimeCommand,
} from '../../controllers/utils/client-command-policy';

/**
 * @brief Reads the controller's client command policy.
 * @param controller - the controller a client request is addressed to
 * @return the controller's CLIENT_COMMAND_POLICY_* value, or CLIENT_COMMAND_POLICY_ALLOWED for a controller without a policy
 */
const policyOf = (controller) => (
  (controller && typeof controller.getClientCommandPolicy === 'function')
    ? controller.getClientCommandPolicy()
    : CLIENT_COMMAND_POLICY_ALLOWED
);

/**
 * @brief Builds the refusal message for a client request, with the controller's hint for the refused line when it has one.
 * @param controller - the controller the request is addressed to
 * @param request - a short description of the request
 * @param policy - the CLIENT_COMMAND_POLICY_* value that caused the refusal
 * @param isQuery - true when the request was a read-only query
 * @param line - the refused line, or null when the request carries no G-code line
 * @return the refusal message
 */
const refusalOf = (controller, request, policy, isQuery, line) => {
  const message = getRefusalMessage(request, policy, isQuery);
  const hint = (typeof line === 'string' && controller && typeof controller.getClientCommandRefusalHint === 'function')
    ? controller.getClientCommandRefusalHint(line, policy)
    : '';
  return hint ? `${message} ${hint}` : message;
};

/**
 * @brief Decides whether a client `command` request may be forwarded to the controller.
 * @param controller - the controller the request is addressed to
 * @param cmd - the command name, e.g. 'gcode' or 'feedhold'
 * @param args - the command arguments
 * @return null to forward the command, or the refusal message
 */
export const screenClientCommand = (controller, cmd, args = []) => {
  const policy = policyOf(controller);

  if (policy === CLIENT_COMMAND_POLICY_ALLOWED || CLIENT_COMMANDS_ALLOWED_DURING_JOB.includes(cmd)) {
    return null;
  }

  // A single read-only query (e.g. `$$` from a widget) is harmless while the controller is idle
  // at a locked pause: it changes nothing and its reply cannot be taken for a program reply.
  const isQuery = (cmd === 'gcode') && isReadOnlyQuery(args[0]);
  if (isQuery && policy === CLIENT_COMMAND_POLICY_PAUSED_LOCKED) {
    return null;
  }

  // A jog at a tool change while the previous jog is still executing (handwheel)
  if ((cmd === 'gcode') && policy === CLIENT_COMMAND_POLICY_PAUSED_JOGGING && isJogCommand(ensureArray(args[0]).join('\n'))) {
    return null;
  }

  const line = (cmd === 'gcode') ? ensureArray(args[0]).join('\n') : null;
  return refusalOf(controller, `command "${cmd}"`, policy, isQuery, line);
};

/**
 * @brief Decides whether data from a client `write` or `writeln` request may be written to the controller, and what to write.
 * @param controller - the controller the request is addressed to
 * @param data - the data the client asked to write
 * @param request - a short description of the request for the refusal message, e.g. 'writeln "M5"'
 * @return { data, realtime } to forward (realtime is true when only a realtime command byte is to be written, with any line ending dropped), or { refused } with the refusal message
 */
export const screenClientWrite = (controller, data, request) => {
  const policy = policyOf(controller);

  if (policy === CLIENT_COMMAND_POLICY_ALLOWED) {
    return { data, realtime: false };
  }

  // Realtime commands act immediately and get no reply. Drop a line ending (the Console sends
  // `?` as `?\n`): Grbl answers an empty line with `ok`, which would be credited to the program.
  const realtimeCommand = toRealtimeCommand(data);
  if (realtimeCommand !== null) {
    return { data: realtimeCommand, realtime: true };
  }

  const isQuery = isReadOnlyQuery(data);
  if (isQuery && policy === CLIENT_COMMAND_POLICY_PAUSED_LOCKED) {
    return { data, realtime: false };
  }

  if (policy === CLIENT_COMMAND_POLICY_PAUSED_JOGGING && isJogCommand(data)) {
    return { data, realtime: false };
  }

  return { refused: refusalOf(controller, request, policy, isQuery, data) };
};
