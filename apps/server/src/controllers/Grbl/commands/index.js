import autolevel from './autolevel';
import jog from './jog';
import laser from './laser';
import macro from './macro';
import program from './program';
import realtime from './realtime';
import toolChange from './toolChange';

/**
 * The command registry of the Grbl controller: command name -> handler.
 *
 * A handler is `(ctrl, args, cmd) => void | Promise` where `ctrl` is the
 * controller facade (the "command context": `command`, `write`, `writeln`,
 * `emit`, `event`, `runner`, `feeder`, `sender`, `workflow`, `probe`, `state`)
 * and `args` the positional arguments of the call. A fourth argument `origin`
 * (`{socket}`) is set when a client socket sent the command. The registry is built once
 * at module load.
 */
export const createCommandRegistry = () => new Map(
  [realtime, jog, program, macro, laser, toolChange, autolevel]
    .flatMap(handlers => Object.entries(handlers))
);

export default createCommandRegistry();
