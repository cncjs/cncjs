# Machine state store

One shared, framework-independent store holds the normalized state of the connected machine.
Widgets read from it instead of subscribing to `controller:state`, `controller:settings`,
`workflow:state`, `sender:status` or `feeder:status` themselves.

- Types and pure logic: `packages/shared/src/machine/` (package `@cncjs-next/shared`, import `@cncjs-next/shared/machine`)
- Browser binding and React HOC: `apps/web/src/lib/machine/`
- Fixtures and tests: `packages/shared/src/machine/__tests__/` (real payloads from the server's `GrblRunner`,
  regenerate with `npx babel-node scripts/gen-machine-fixtures.js`)
- Debug view: open `#/workspace?debug=machine`

## Model

```ts
interface MachineState {
  connection: { isOpen: boolean; port: string; baudrate: number | null; controllerType: string };
  workflow:   { state: 'idle' | 'running' | 'paused' };
  controller: { type: string; raw: unknown; settingsRaw: unknown };  // untouched payloads
  status:   MachineStatus | null;    // normalized, Grbl only
  modal:    Modal | null;            // normalized, Grbl only
  settings: MachineSettings | null;  // normalized, Grbl only
  sender:   SenderStatus | null;     // 'sender:status' payload as sent
  feeder:   FeederStatus | null;     // 'feeder:status' payload as sent
  health:   { responding: boolean; reason: 'no-status' | 'write-stall' | null; since: number | null };  // server watchdog
}
```

`MachineStatus`: `activeState`, `subState` (Hold:0/1, Door:0..3), `machinePosition`, `workPosition`,
`workCoordinateOffset` (all `Position`), `feedrate` (mm/min), `spindleSpeed`, `overrides`
(`{ feed, rapid, spindle }` in percent or `null`), `buffer` (`{ planner, rx }` or `null`),
`pins` (`['X','P']`), `accessories` (`['S','F','M']`), `line` (`Ln:` or `null`).

`Modal`: `motion`, `wcs`, `plane`, `units` (`'mm' | 'in'`, the parser mode), `distance`,
`feedrateMode`, `spindle` (`M3/M4/M5`), `coolant` (`[]`, `['M7']`, `['M8']`, `['M7','M8']`),
`program`, `tool` (number).

`MachineSettings`: `reportInches`, `homingEnabled`, `softLimits`, `laserMode`,
`maxTravel {x,y,z}` (mm, `null` if unknown), `raw` (all `$n=value`).

`Position` is `{ x, y, z, a?, b?, c? }` of numbers; a/b/c exist only if the controller reports them.

### Units

- **All positions and feed rates in the store are mm / mm/min.** The normalizer applies `$13`
  (report inches) once. Widgets must not convert with `in2mm` again.
- `modal.units` is the G-code parser mode (G20/G21). Use it to decide how to *display* values,
  not to convert them.
- If `$13` arrives after the first status report, the store re-normalizes the last report.

### Work coordinate offset

Grbl only sends `WCO:` every N reports. The server already caches it and always sends both
`mpos` and `wpos`; the normalizer additionally keeps the last offset (`workCoordinateOffset`)
and falls back to `mpos - wpos`. Both positions are therefore always present.

### Non-Grbl controllers

For Marlin, Smoothie and TinyG `status`, `modal` and `settings` are `null`. Their payloads are
available untouched as `controller.raw` / `controller.settingsRaw`, exactly the second argument
of the socket event, so existing per-controller code paths keep working:

```js
const { type, raw } = machine.controller;
if (type === 'Marlin') { /* raw.pos ... */ }
```

### Reference stability

Unchanged sub-objects (`status.machinePosition`, `modal`, `overrides`, ...) keep their reference
between reports, and the reducer returns the same state object when an event changes nothing.
Selectors can therefore use `Object.is` / shallow equality.

## Consuming it in a widget

```jsx
import connectMachine from 'app/lib/machine/connectMachine';

class Axes extends PureComponent {
  render() {
    const { activeState, workPosition, isRunning } = this.props;
    // ...
  }
}

export default connectMachine((machine, ownProps) => ({
  activeState: machine.status ? machine.status.activeState : '',
  workPosition: machine.status ? machine.status.workPosition : null,
  isRunning: machine.workflow.state === 'running',
}))(Axes);
```

- Function components use the `useMachine(selector)` hook (`app/lib/machine`, built on `useSyncExternalStore`); class
  components use the `connectMachine` HOC shown above.
- `connectMachine(mapStateToProps, store = machine)(Component)`; mapped props are merged over the
  own props and everything is forwarded to the wrapped component (no ref forwarding).
- The component re-renders only when the mapped props are shallow-different. Map to the smallest
  slice you need; sub-objects such as `workPosition` keep their reference while unchanged.
- Outside React: `import machine from 'app/lib/machine'`:
  - `machine.getState()`
  - `machine.subscribe((state, prev) => ...)` returns an unsubscribe function
  - `machine.select(selector, equalityFn = Object.is)` returns `{ get(), subscribe(listener) }`
    where `listener(value, prev)` fires only when the selected value changed

Widget-local UI state (minimized, modals, config) stays in the widget. Commands still go through
`controller.command(...)`; the store is read-only for widgets.

The singleton is bound to `app/lib/controller` when `app/lib/machine` is first imported
(`app/index.jsx` imports it before the socket connects). If bound late it replays the controller's
cached port, settings, state and workflow state. `sender:status` / `feeder:status` are not cached by
the controller, so they appear with the next server emission.

## Server-side state (PLAN 2.4/2.5)

For Grbl the server runs the same reducer (`MachineSession`, per controller) over the events it emits, also without clients,
and publishes `machine:state` `{seq, state}` (leading + trailing 100 ms throttle, snapshot on attach, wire format in
docs/protocol.md). The client store (`lib/machine/bindController.ts`) picks its source per open port:

| Source | When | What feeds the store |
|---|---|---|
| `server` | `serialport:open.capabilities` contains `machine:state` (Grbl) | `store.replace(snapshot.state)` with structural sharing (unchanged sub-trees keep their references, an equal snapshot does not notify); legacy events are not reduced; a `seq` lower than the last applied is dropped |
| `local` | no capability (Marlin, Smoothie, TinyG, older servers), and after `serialport:close` | the legacy events through `reduceMachineEvent`, as before |

The store API for widgets and the tablet is unchanged. `machineLink` (`app/lib/machine`) exposes `{source, seq}`; the
`?debug=machine` inspector shows it (`data-testid="machine-state-source"`). `Controller` caches `capabilities` and the last
`machine:state` so a late binding starts from the snapshot. Equivalence is pinned by `MachineSession.test.js`: at every
published snapshot the server state equals the client reducer applied to all legacy events so far (golden runner line table included).

## Adding a normalizer for another controller

1. Add `packages/shared/src/machine/<controller>.ts` with pure functions in the style of `grbl.ts`:
   `normalizeXState(raw, settings, prev) => { status, modal }` and `normalizeXSettings(raw)`.
   Convert to mm there, reuse unchanged sub-objects with `reuse(prev, next)` from `equal.ts`,
   type the raw payload next to the code.
2. In `reducer.ts` `renormalize()` branch on `controller.type` and call it (today: `Grbl`).
3. Capture real payloads into `__tests__/fixtures/` (see `scripts/gen-machine-fixtures.js` for Grbl),
   and test the normalizer plus a reducer sequence (open, settings, states, close).
4. Migrate widgets from `machine.controller.raw` to the normalized fields.

## Public API summary

```ts
// @cncjs-next/shared/machine (also re-exported from app/lib/machine)
type MachineState, MachineStatus, Modal, MachineSettings, Position, Overrides, SenderStatus,
     FeederStatus, ControllerType, ActiveState, WorkflowState, UnitSystem
createMachineStore(initial?): MachineStore
reduceMachineEvent(state, eventName, ...args): MachineState
normalizeGrblState(raw, settings, prev?): { status, modal }
normalizeGrblSettings(raw): MachineSettings

interface MachineStore {
  getState(): MachineState
  subscribe(listener: (state, prev) => void): () => void
  select<T>(selector: (s: MachineState) => T, equalityFn?: (a: T, b: T) => boolean): { get(): T; subscribe(l: (v: T, prev: T) => void): () => void }
  dispatch(eventName, ...args): void
}

// app/lib/machine
default / machine: MachineStore            // singleton bound to the socket controller
bindController(controller, store): () => void
// app/lib/machine/connectMachine
connectMachine(mapStateToProps: (state: MachineState, ownProps) => object, store?)(Component)
```
