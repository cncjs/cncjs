# Socket protocol types and typed client

Steps 2.3 / 2.3b (types and typed client), extended by 2.4 (`machine:state`), 2.7c (error shape, `session:resume`) and
5C.1 (`jog:start` / `jog:heartbeat` / `jog:cancel`). The server runs Socket.IO 4.8 (see "Transport and authentication").

## Where things live

| What | Path |
|---|---|
| Protocol types and name tables | `packages/shared/src/protocol/` (import `@cncjs-next/shared/protocol`) |
| Typed command facade | `apps/web/src/lib/controller/commands.ts` (`createCommands`) |
| Typed wrapper over the controller | `apps/web/src/lib/controller/typed.ts` (`createTypedController`) |
| Legacy untyped controller | `apps/web/src/lib/controller/Controller.js` (unchanged) |

The shared module has no runtime dependency. It exports types and a few `const` tables:
`SERVER_EVENT_NAMES`, `SOCKET_LIFECYCLE_EVENT_NAMES`, `CLIENT_EVENT_NAMES`, `COMMAND_NAMES`,
`COMMAND_SUPPORT` (controller support per command), `ERROR_CODES`.

## Transport and authentication

- Socket.IO 4.8 on the server and the web client (Engine.IO v4). `allowEIO3` stays on so that old pendants with
  `socket.io-client` 2.x can still connect. `maxHttpBufferSize` is 100 MB because G-code files are sent over the socket.
- The JWT is read from the handshake `auth: { token }` (Socket.IO 3+ clients) or, as a fallback, from the `?token=` query
  (old pendants). It is verified by an own middleware (`services/cncengine/socket-auth.js`, replaces `socketio-jwt`);
  the decoded payload is available as `socket.decoded_token`. Then the IP whitelist and the user check run.
- Reconnect events (`reconnect*`) come from the Manager (`socket.io`), not from the socket; the client wrapper forwards them.
- Cross-origin access: by default the server sends no CORS headers (same origin only). A pendant that is served from another
  origin needs `"allowedOrigins": ["http://192.168.1.50:3000"]` in the `.cncrc` file. The list applies to the Socket.IO
  server and to the REST API (`/api/signin` and the `Authorization: Bearer` calls, including the preflight). Entries are
  exact origins (`scheme://host[:port]`); wildcards are rejected and logged. Pendants that run in Node.js (no browser) send no
  `Origin` and never need this. The WebSocket transport itself is not restricted by CORS in browsers, the token is the
  protection there.

## Types

- `ServerToClientEvents` and `ClientToServerEvents` are Socket.IO 4 style maps of the current wire format
  (positional arguments). Use them as `Socket<ServerToClientEvents, ClientToServerEvents>`.
- `SocketLifecycleEvents` lists the `connect`, `reconnect*` events that the client wrapper forwards.
- `CommandMap` maps each `command` sub-command to its argument tuple. `Command` is the discriminated union
  `{cmd, args}`. `COMMAND_SUPPORT` records which controllers implement each command.
- The callback may sit in the position of `context` for `gcode:load` and `macro:*`. Both forms are typed.

## Typed facade

```ts
import controller, { typedController } from 'app/lib/controller';

typedController.commands.gcodeStart();               // controller.command('gcode:start')
typedController.commands.gcodeStop({ force: true }); // controller.command('gcode:stop', { force: true })
typedController.commands.jog({ x: 1 });              // gcode G91, gcode G0 X1, gcode G90 (as Axes does today)
typedController.addListener('workflow:state', (state) => { /* state: WorkflowState */ });
```

Each method emits exactly the `command` call the widgets make today. The unit tests in
`apps/web/src/lib/controller/__tests__/commands.test.ts` pin this. Optional arguments that are
`undefined` are not sent. `commands.send(cmd, ...args)` gives typed access to every command.
The untyped `controller` default export still works. The tablet Jog screen uses the facade.

`events.test.ts` checks that the event list in `Controller.js` equals `ServerToClientEvents` plus the
lifecycle events, both at runtime and with `tsc`.

## Jog dead-man switch (implemented, Grbl only)

Hold-to-jog with a server-side dead-man switch. Types: `JogStartParams`, `JogStartResult`, `JogSessionRef`,
`JOG_ERROR_CODES` in `commands.ts`; the commands are in `CommandMap` and `COMMAND_SUPPORT` (Grbl only).

| Command | Arguments | Result |
|---|---|---|
| `jog:start` | `{axes: {x?, y?, z?: -1 \| 0 \| 1}, feedrate, units?: 'mm' \| 'in'}`, `ack` | `ack(null, {id})` or `ack({code, message})` |
| `jog:heartbeat` | `{id}` every 100 ms | none |
| `jog:cancel` | `{id}`, `ack?` | `ack(null, {cancelled})`; a stale id is a no-op |

- `jog:start` is allowed only when the machine is `Idle` or `Jog` and the workflow is `idle`. Errors:
  `ERR_JOG_NOT_ALLOWED` (state, workflow, unknown position or no client socket), `ERR_JOG_INVALID` (bad parameters),
  `ERR_JOG_LIMIT` (axis at the end of its travel), `ERR_JOG_STOPPING` (the previous jog is still stopping, see below; also
  returned for a start that replaces a running session: that one is stopped, press again), `ERR_JOG_BUSY` (an MDI line waits for its reply).
- **Envelope (B17.1).** Machine space may be negative ([-travel, 0], stock Grbl) or positive ([0, travel]). The sign is read
  from the machine position (`packages/shared/src/machine/jogEnvelope.ts`, `jogRoom`): beyond +/-0.3 mm the sign of MPos is the sign
  of the space; inside it the sign is unknown and only 3 mm are allowed. The envelope exists when homing (`$22`) or soft limits (`$20`)
  is on and `$130..$133` is set; otherwise a continuous jog is capped at 1000 mm. The margin is 0.1 mm. Every `$J=` line that
  reaches the machine through the feeder (step jogs, keypad, console, macros) is scaled down (direction kept) or dropped by the
  same rule (`helpers/jogGuard.js`).
- **Streaming (B17.2).** The server does not send one long line. `JogSession` streams short segments
  `$J=G91 G21 ... F<mm/min>` (about 60 ms of motion each, every moving axis the same distance), at most 2 unacknowledged, and
  only while the planner holds less than `min(40 mm, v^2/2a + 0.2 s * v)` ahead of the machine (position from status reports, which the
  session requests every 100 ms; `a` from `$120..$122`). Grbl always plans to stop at the end of what it holds, so the
  **worst-case overrun when the process, the serial port or USB stalls completely is that lead plus one segment**: about 10 mm at
  1000 mm/min and 25 mm/s^2, 44 mm at 4000 mm/min (cap 40 mm + 4 mm). The old single line could run 1000 mm.
- The session ends with `jogCancel` (0x85) followed by `G4P0` when the last heartbeat is older than 300 ms (`heartbeat-timeout`), no
  status report arrived for 500 ms (`no-status`), Grbl answered a segment with an error, the machine left Idle/Jog, the owning
  socket disconnects, `jog:cancel` arrives, or a new start replaces it. Any 0x85 written to the port is followed by `G4P0`. No new
  jog is accepted (`ERR_JOG_STOPPING`) until the ok of `G4P0` came back and the machine left `Jog`, or 2 s passed. A session whose
  stream reached the end of the envelope stays registered until the machine is Idle.
- `jogCancel` drops queued `$J=` lines in the feeder and stops waiting for the reply of the last `$J=` line (Grbl drops lines in its
  receive buffer with the cancel; waiting for that reply froze the feeder, and with it every later MDI/step jog).
- **Controller health (B17.4).** A watchdog (`GrblWatchdog.js`) reports a port that is open but sends no status report for 2 s, or whose
  serial write does not complete for 2 s: one error log line and `controller:health {responding, reason: 'no-status' | 'write-stall',
  since}`, carried as `machine:state.health`. The `reconnect` command (ack) closes and reopens the port (Grbl resets) and keeps the clients attached.
- Server code: `controllers/Grbl/JogSession.js`, `controllers/Grbl/commands/jog.js`.
- Client: `typedController.commands.jogStart(params, ack)`, `jogHeartbeat(id)`, `jogCancelSession(id, ack?)`.

## `machine:state` and capabilities (implemented, Grbl only)

`serialport:open` carries `capabilities` for Grbl: `['machine:state', 'jog:start']`. Marlin, Smoothie and TinyG omit the
field, and clients then keep reducing the legacy events themselves. All legacy events keep flowing unchanged next to it.

`machine:state` payload: `{ seq: number, state: MachineState }` (type `MachineStateEvent`, state from `@cncjs-next/shared/machine`).

- `seq` is +1 per state change of the server's session and never goes back during one controller session. Throttled-away
  intermediate states leave gaps. A new controller session (new `serialport:open`) starts a new series: clients reset
  their last seq on `serialport:open`, `serialport:close` and socket `connect`, otherwise ignore a `seq` lower than the last applied.
- Publishing is leading + trailing with a 100 ms window (at most 10 per second). The first change after a quiet period goes
  out at once, changes inside the window coalesce into one trailing message with the newest state. `serialport:open/close`
  skip the window. A `machine:state` is always sent after the legacy event that caused it.
- On attach (`addConnection`, also on a socket that joins an already open port) the server replays the legacy events and ends
  with a snapshot `{seq, state}` of the current state, also for a closed controller (`connection.isOpen: false`).
  The replayed feeder/sender/state are fed into the session first, so the snapshot is never behind the replay.
- The session runs without any socket attached (WCO caching, `$13` conversion keep accumulating).
- Server code: `controllers/Grbl/MachineSession.js`, hooks `ClientHub#onEmit` (reduce) and `ClientHub#afterEmit` (publish),
  `helpers/replayState.js` (snapshot on attach). Client: `lib/machine/bindController.ts` (source switch, stale seq).
- Size observed against the simulator: see docs/machine-state.md "Server-side state".

## Errors, `open` and `session:resume` (implemented, all controllers)

- `ProtocolError {code, message}`: every error that leaves the server is this object. Acknowledgements of `command`, `open`,
  `close` and `session:resume`, `serialport:error`, `task:error` and `protocol:error` carry it, for Grbl, Marlin, Smoothie and TinyG.
  An `Error` object would arrive as `{}`. `code` is one of `ERROR_CODES` (`EINVAL`, `ENOPORT`, `EBUSY`, `ENOTSUP`, `ERR_OPEN`,
  `ERR_TASK`, `ERR_UNKNOWN`, ...) or the code of an underlying error (`ENOENT`, `EACCES`, `EINVALIDNAME`, `ENOTCONFIGURED`).
  A client that talks to older servers checks truthiness first and reads `code`/`message` only when present.
- `EPORTLOCKED` refines `ERR_OPEN`: the serial port is held by another program (the lock was refused: "Cannot lock port",
  `EAGAIN`, `EBUSY`). It arrives in the `open` ack and in `serialport:error {port, err}`. The desktop Connection widget and the
  tablet connect sheet show a dedicated message for it (`apps/web/src/lib/serialOpenError.ts`); other codes keep the generic one.
- A port that goes away while open (device unplugged or re-enumerated, failing write) ends with `serialport:close
  {port, inuse: false, reason: 'lost'}`; the server stays up and the client may `open` again.
- `open(port, options, ack)` is always acknowledged, once, for every controller type: `ack(null)` when the socket is attached to
  an open port (also when the port was already open), `ack({code, message})` otherwise (`ERR_OPEN` with the reason, `ENOTSUP`
  unknown controller type, `EINVAL` bad port). Concurrent `open` requests for the same port share one attempt. A failed open leaves
  no controller behind. `close` answers `ENOPORT` for an unknown port and `EBUSY` while the port is opening.
- `command`, `write`, `writeln` for a port that is not open: `ack({code:'ENOPORT', message})` when an ack function is among the
  arguments, otherwise the server event `protocol:error {code:'ENOPORT', message}`.
- `startup.capabilities` lists server-wide extensions; `serialport:open.capabilities`
  adds `machine:state` and `jog:start` for Grbl. `startup.capabilities` is `['session:resume']` today.
- `session:resume({port?}, ack)`: after a Socket.IO reconnect the new socket is attached to no controller and no room.
  The request attaches it to the open port (`port`) or to every open port (no `port`). The server replays the controller state
  exactly as for `open`: `serialport:open`, settings, state, feeder, sender (+ `gcode:load` of a loaded program), workflow, and
  for Grbl the `machine:state` snapshot last. The ack is `(null, {ports: [{port, inuse:true}], attached: [port, ...]})`;
  `attached` lacks the port when it is no longer open. Client: `Controller.js` calls it after every `startup` but the first
  (only with a known open port and the capability); `attached` without the port, or an error, becomes a local `serialport:close`.
  A running program is not affected by a dropped socket.

## REST errors

Every failing `/api` route answers `{code, message, details?, msg}` (`msg` is the deprecated alias of `message`) with the
HTTP status that fits: 400 `EINVAL` (with `details: [{path, message}]` for validation), 401 `EAUTH`, 404 `ENOENT`/`ENOPORT`,
409 `EEXIST`, 412 `EPRECOND`, 413 `ETOOLARGE`, 415 `EBADEXTENSION`, 500 `EIO`/`EINTERNAL`, 502 `EUPSTREAM`, 507 `ENOSPC`.
Successful responses keep their shapes.

Runtime validation of inbound socket messages and shared REST types are not part of 2.7.
