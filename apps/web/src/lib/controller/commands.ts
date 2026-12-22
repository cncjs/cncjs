import type {
  Ack,
  ApplyProbeCompensationParams,
  AutolevelProbeStateResult,
  AutolevelStartParams,
  CommandArgs,
  CommandName,
  Context,
  JogStartParams,
  JogStartResult,
  RapidOverride,
  SenderStatus,
  StepOverride,
} from '@cncjs-next/shared/protocol';

/** The part of the legacy `Controller` instance the facade needs. */
export interface CommandTransport {
  command(cmd: string, ...args: unknown[]): void;
}

/** Drops trailing `undefined` so omitted optional arguments never reach the wire. */
const trimTrailingUndefined = <T extends unknown[]>(args: T): T => {
  const out = [...args] as unknown[];
  while (out.length > 0 && out[out.length - 1] === undefined) {
    out.pop();
  }
  return out as T;
};

/** Axis letter to distance, in the order they are written to the G-code line. */
export type JogParams = Partial<Record<string, number>>;

const axesToWords = (params: JogParams): string => (
  Object.entries(params)
    .map(([letter, value]) => `${letter.toUpperCase()}${value}`)
    .join(' ')
);

/**
 * Typed facade over `controller.command(...)`. Every method emits exactly the `command`
 * call the existing widgets make today. Nothing here changes the wire format.
 */
export const createCommands = (transport: CommandTransport) => {
  const send = <K extends CommandName>(cmd: K, ...args: CommandArgs<K>): void => {
    transport.command(cmd, ...trimTrailingUndefined(args as unknown[]));
  };

  return {
    /** Escape hatch with full typing of `cmd` and its arguments. */
    send,

    // G-code sender
    gcodeLoad: (name: string, gcode: string, context?: Context, ack?: Ack<SenderStatus>) => (
      context === undefined && ack === undefined
        ? send('gcode:load', name, gcode)
        : send('gcode:load', name, gcode, context as Context, ack)
    ),
    gcodeUnload: () => send('gcode:unload'),
    gcodeStart: () => send('gcode:start'),
    gcodeStop: (options?: { force?: boolean }) => send('gcode:stop', options),
    gcodePause: () => send('gcode:pause'),
    gcodeResume: () => send('gcode:resume'),

    // Feeder
    feederFeed: (commands: string | string[], context?: Context) => send('feeder:feed', commands, context),
    feederStart: () => send('feeder:start'),
    feederStop: () => send('feeder:stop'),

    // Realtime and machine commands
    feedhold: () => send('feedhold'),
    cyclestart: () => send('cyclestart'),
    statusreport: () => send('statusreport'),
    homing: () => send('homing'),
    sleep: () => send('sleep'),
    unlock: () => send('unlock'),
    reset: () => send('reset'),
    jogCancel: () => send('jogCancel'),
    /** Close and reopen the port (Grbl resets); for a controller that stopped answering. */
    reconnect: (ack?: Ack<void>) => send('reconnect', ack),
    /** Dead-man jog (Grbl): short `$J=` segments that the server stops when `jogHeartbeat` stops for 300 ms. */
    jogStart: (params: JogStartParams, ack?: Ack<JogStartResult>) => send('jog:start', params, ack),
    /** Send every 100 ms while the jog should go on. */
    jogHeartbeat: (id: string) => send('jog:heartbeat', { id }),
    /** Ends the session `id` at once (a stale id is a no-op on the server). */
    jogCancelSession: (id: string, ack?: Ack<{ cancelled: boolean }>) => send('jog:cancel', { id }, ack),
    feedOverride: (value?: StepOverride) => send('feedOverride', value),
    spindleOverride: (value?: StepOverride) => send('spindleOverride', value),
    rapidOverride: (value?: RapidOverride) => send('rapidOverride', value),
    lasertestOn: (power?: number, durationMs?: number, maxS?: number) => send('lasertest:on', power, durationMs, maxS),
    lasertestOff: () => send('lasertest:off'),
    energizeMotorsOn: () => send('energizeMotors:on'),
    energizeMotorsOff: () => send('energizeMotors:off'),

    // Raw G-code through the feeder
    gcode: (commands: string | string[], context?: Context) => send('gcode', commands, context),

    /**
     * Relative jog exactly as Axes/index.jsx does it today: three separate `gcode` commands
     * (G91, G0 ..., G90). Continuous hold-to-jog uses `jogStart` instead.
     */
    jog: (params: JogParams = {}) => {
      send('gcode', 'G91'); // relative
      send('gcode', 'G0 ' + axesToWords(params));
      send('gcode', 'G90'); // absolute
    },
    /** Absolute rapid move (Axes `move`). */
    move: (params: JogParams = {}) => send('gcode', 'G0 ' + axesToWords(params)),

    // Macros
    macroRun: (id: string, context?: Context, ack?: Ack) => (
      context === undefined ? send('macro:run', id, ack) : send('macro:run', id, context, ack)
    ),
    macroLoad: (id: string, context?: Context, ack?: Ack) => (
      context === undefined ? send('macro:load', id, ack) : send('macro:load', id, context, ack)
    ),

    watchdirLoad: (file: string, ack?: Ack<SenderStatus>) => send('watchdir:load', file, ack),

    // Autolevel
    autolevelStart: (params: AutolevelStartParams) => send('autolevel:start', params),
    autolevelStop: () => send('autolevel:stop'),
    autolevelGetProbeState: (ack: Ack<AutolevelProbeStateResult>) => send('autolevel:getProbeState', null, ack),
    autolevelLoadFromFile: (filepath: string, ack?: Ack) => send('autolevel:loadFromFile', filepath, ack),
    autolevelSaveToFile: (filepath: string, ack?: Ack) => send('autolevel:saveToFile', filepath, ack),
    autolevelApplyProbeCompensation: (
      params: ApplyProbeCompensationParams,
      ack: Ack<{ compensatedGcode: string }>,
    ) => send('autolevel:applyProbeCompensation', params, ack),
  };
};

export type Commands = ReturnType<typeof createCommands>;
