# Tablet UI

A touch-first second UI next to the desktop UI, for Grbl. Open `http://<host>:8000/#/tablet`, or add `?ui=tablet`
once on the device.

The foundation (this document, step 5A) provides routing, the per-device mode switch, the shell, the design
system and the screen contract. The screens Jog, Run, Console and Macros are placeholders until their agents
replace them.

## Modes and routing

| What | Where |
|---|---|
| Route `#/tablet` | `apps/web/src/index.jsx` (`<Switch>` before the desktop `App`), component `tablet/TabletRoute.jsx` |
| Mode logic (pure, tested) | `tablet/lib/uiMode.ts` |
| Tablet app root | `tablet/index.tsx` (outside the desktop Header/Sidebar) |
| Redirect for tablet-mode devices | `containers/App.jsx` (`/` and `/workspace` go to `/tablet`; `/settings/*` stay reachable) |
| Entry from the desktop UI | Header "Options" menu, "Tablet UI"; dismissible banner `tablet/TabletSuggestion.tsx` |

- The mode lives in `localStorage` (`cncjs.ui.mode`, per device, every access wrapped in try/catch).
- `?ui=tablet` / `?ui=desktop` sets it at startup and is removed from the URL. Choosing the desktop UI also dismisses the banner.
- The banner shows when the primary pointer is coarse (`(pointer: coarse)`), the viewport is at most 1366 px wide, the mode is
  desktop and it was not dismissed (`cncjs.ui.tabletSuggestionDismissed`).
- The route is a `ProtectedRoute`: the login flow is the desktop one and returns to `/tablet`.
- Grbl only. With another controller open the shell shows "Tablet UI supports Grbl only for now" with Open Desktop UI / Disconnect.

## File layout

```
apps/web/src/tablet/
  index.tsx              TabletApp: connection helper, color override, orientation
  TabletRoute.jsx        withRouter glue
  TabletSuggestion.tsx   desktop-side banner
  ambient.d.ts           *.styl and react-dom typings
  styles/tokens.styl     design tokens (scoped to [data-tablet-root]), global rules
  lib/                   pure logic + tests: uiMode, colorPref, stateTone, format, connection, storage, cx
  ui/                    design system (import from 'app/tablet/ui')
  shell/                 StatusBar, AlarmBanner, ControlBar, MachineActions, NavRail, ConnectSheet, MenuSheet, TabletShell
  screens/
    registry.ts          the tab list (do not edit when implementing a screen)
    types.ts             ScreenProps, ScreenDefinition
    Camera/              camera tab (see "Camera" below)
    Camera/              camera tab (see "Camera" below)
    Jog|Run|Console|Macros/index.tsx (+ index.styl)   one folder per screen: yours alone
```

## Screen contract

A screen is a React component, the default export of `screens/<Name>/index.tsx`:

```tsx
import type { ScreenProps } from '../types';
class RunScreen extends React.Component<ScreenProps> { ... }
export default RunScreen;
```

Props from the shell: `isActive: boolean` and `orientation: 'portrait' | 'landscape'`. That is all.

- **Lifecycle.** A screen mounts at its first visit and stays mounted (hidden) afterwards. Pause expensive work
  (WebGL render loop, polling) while `isActive` is false.
- **Size.** The shell gives the screen a box that fills the area between status bar/banner and the control bar. The
  screen root must be `height: 100%` and manage its own scrolling (`overflow: auto` inside); the page itself never scrolls.
- **Machine state.** Read it like widgets do, with `connectMachine` (`docs/machine-state.md`). Everything in the store is mm and mm/min.
  Never subscribe to `controller:state`, `workflow:state`, `sender:status` yourself.
  ```tsx
  import connectMachine from 'app/lib/machine/connectMachine';
  export default connectMachine((machine) => ({
    activeState: machine.status ? machine.status.activeState : '',
    isOpen: machine.connection.isOpen,
  }))(MyScreen);
  ```
  Map the smallest slice: the component re-renders when the mapped props change.
- **Commands.** `import { typedController } from 'app/lib/controller'` and call `typedController.commands.*`
  (`gcode`, `feederFeed`, `gcodeLoad/Start/Pause/Resume/Stop`, `macroRun`, `jogCancel`, `homing`, ...; see `docs/protocol.md`).
  The shell already owns Feed Hold / Resume, Reset, Unlock and Home: do not duplicate those buttons on a screen. The one exception is the shared `MachineActions` row (see "Machine actions" below).
- **Strings.** `i18n._('Text')` from `app/lib/i18n` for every visible string (also `aria-label`). Use literals so the scanner finds them.
- **Styles.** Stylus CSS Modules next to the component (`index.styl`), colors and sizes from the `--t-*` tokens only.
- **Toasts.** `showToast(message, 'ok' | 'info' | 'warn' | 'danger')` from `app/tablet/ui`.
- **Connect state.** The shell does not hide screens when disconnected. Show a disabled state or an `InlineMessage` that points to the
  connection chip in the status bar.

### Layout rules

- Targets: at least 48 px, primary controls 56 px or more (`TouchButton` enforces the minimum), 8 px or more between neighbours.
- Portrait (800 x 1280): single column, big numerals at the top, controls at the bottom. Feed Hold / Reset are in the nav rail, not under the screen.
- Landscape (1280 x 800): two columns, e.g. DRO left / pad right. Use `orientation` or `@media (orientation: landscape)`.
- No horizontal page scroll in either orientation (e2e checks it); no hover-only affordances; no text selection on controls
  (opt in for copyable text with `data-selectable`).
- Disabled controls look disabled without relying on color alone (one neutral disabled look from the `--t-disabled-*` tokens: flat plate, muted label, thin dashed outline, no glow; no opacity).

### Size tiers

The UI shrinks step by step instead of by one-off overrides. Media queries only (the oldest target is Chrome 101 on the 8" tablet:
no container queries, no `dvh`, no `:has()`; `tests: apps/web/src/__tests__/chrome101-compat.test.js` guards this).

| Tier | Width | Height |
|---|---|---|
| XL / tall (default, 1280 x 800, 800 x 1280) | >= 1200 | >= 760 |
| L / medium | 960..1199 (8" tablet landscape: 962) | 620..759 |
| M | 720..959 (portrait 800) | |
| S / short | < 720 (phones, portrait 600) | < 620 (8" tablet: 578, phone landscape) |

- `styles/tokens.styl` (end of the file, plain CSS) re-defines size tokens per tier: `--t-gutter --t-gap --t-pad-card(-sm) --t-ctl --t-seg --t-key --t-hit --t-dock-key --t-top-h --t-tab-h --t-rail-w --t-dro-fs --t-dro-row --t-dro-key --t-option-label --t-pad-gap --t-rocker-w`.
  Components use the tokens, never fixed sizes, where a tier matters. Defaults are the biggest tier; queries only remove space.
- `styles/breakpoints.styl` has the same numbers as Stylus variables (`@import '../../styles/breakpoints';` then `@media $bp-short { ... }`, `$bp-land-below-xl`, `$bp-land-short`, ...)
  for layout changes of a screen. Keep both files in sync.
- Touch targets stay >= 44 px (chips and segments 48 on short screens, keys 48+).
- Jog: the dial is sized by `fitDial` from the pad box (ResizeObserver), not by a fixed number. Run (short landscape): one-line file name, no
  current-line strip, compact progress. Console (short landscape): fixed quick-key rows, smaller input font.
- Phone-class portrait (< 720 px wide) is not fitted yet: screens may scroll vertically there, never horizontally (e2e `tablet-8in-portrait`, 600 x 938).
- e2e: `tablet-8in` (962 x 578 @ 1.33, Chrome 101 user agent) and `tablet-8in-portrait` run `tablet-fit.spec.js` (all screens, German, no clipping/scrolling,
  touch size, DRO vs axis badge, header vs menu key); screenshots on demand with `tablet-fit-screenshots.spec.js`.

### Test ids

`tablet-<screen>-<thing>` in kebab case, e.g. `tablet-jog-step-1`, `tablet-run-start`, `tablet-console-input`.
Shell parts use `tablet-shell-<thing>`, sheets `tablet-connect-*` / `tablet-menu-*`. Prefer roles and `aria-label`s where they are unique;
use test ids for numerals and repeated controls. The screen section itself is `tablet-screen-<id>`.

### e2e

- Spec files `e2e/specs/tablet-<screen>.spec.js` run on `tablet-portrait` (800x1280) and `tablet-landscape` (1280x800), never on desktop; `layout` and `tablet-shell` also run on `tablet-small` (1024x600). The projects are Chromium with an Android tablet user agent, touch, no mobile emulation (Chrome on Android tablets reports a desktop-class layout) and 2x scale.
- `const { test, expect } = require('../support/tablet');` gives the fixtures `tablet` (page object), `connectedTablet`
  (connected, Idle) and `motionDriver` (sends G-code through a second desktop-UI context until the Console screen exists).
  `Tablet` has `goto`, `connect`, `ensureIdle`, `state(name)`, `tab(name)`, `screen(name)`, `openMenu`, `setColorMode`.
- Leave the machine Idle and not in G91 at the end of a spec. Keep serial specs strictly serial (the config already does).

## Design system (`app/tablet/ui`)

Tokens: `styles/tokens.styl`, scoped to `[data-tablet-root]`, light and dark through the global `data-color-mode` on `<html>`.
A per-device override (Auto/Light/Dark, menu) is applied while the tablet UI is mounted and removed on leaving. The default
for a device without a stored choice is **dark** (`DEFAULT_COLOR_PREF`). The look is described in "Visual design: Cockpit" below. All text pairs
are contrast-tested (>= 4.5:1) in `lib/__tests__/tokens.test.ts`: change a token, run the test.

| Token group | Names |
|---|---|
| Surface and text | `--t-bg --t-surface --t-surface-2 --t-surface-pressed --t-border --t-text --t-text-muted --t-focus` |
| Actions | `--t-primary-bg/fg --t-danger-bg/fg --t-warn-bg/fg` (+ `-pressed`) |
| Message text | `--t-ok-text --t-warn-text --t-danger-text --t-info-text` |
| State plates | `--t-state-<idle|run|hold|jog|alarm|door|home|check|sleep|offline|unsupported>-bg/-fg` |
| Scale | `--t-fs-xs..3xl` (14 to 64 px), `--t-space-1..6` (4 to 32 px), `--t-hit-min` 48, `--t-hit` 56, `--t-hit-lg` 72, `--t-radius` |
| Fonts | `--t-font` (system UI), `--t-font-num` (system monospace, tabular numerals) |

| Component | Props (all also accept `data-testid`) |
|---|---|
| `TouchButton` | `variant: primary \| secondary \| danger \| warn \| ghost`, `size: md(56) \| lg(72) \| xl(96)`, `icon`, `stacked`, `fullWidth`, `pressed` (toggle), `disabled`, `onClick`, any button attribute. Disabled uses `aria-disabled` and swallows clicks |
| `HoldButton` | `TouchButton` props except `onClick`/`pressed`, plus `onHoldStart()`, `onHoldEnd(reason)`, `onHoldRepeat()`, `repeatMs`. `reason`: `release \| cancel \| lost-capture \| blur \| hidden \| disabled \| unmount` |
| `SegmentedControl<V>` | `options: {value, label, disabled?, testId?}[]`, `value`, `onChange(value)`, `aria-label` (required), `disabled`, `fill`, `variant: segmented \| chips` |
| `Sheet` | `open`, `onClose`, `title`, `placement: bottom \| center`, `hideClose`, `footer`, children. Portal into the tablet root, focus trap, Escape and scrim close, focus restored |
| `ConfirmDialog` | `open`, `title`, `message`, `confirmLabel`, `cancelLabel?`, `tone: primary \| danger`, `onConfirm`, `onCancel` |
| `NumberDisplay` | `value` (null shows dashes, never 0), `decimals` (3), `unit`, `size: sm \| md \| lg \| dro \| xl`, `signColumn` (true), `showPlus`. The test id element holds the signed number only (`-12.500`) |
| `StatusPill` | `tone`, `label`, `detail?`, `size: md \| lg` |
| `InlineMessage` | `tone: info \| ok \| warn \| danger`, `title?`, `actions?`, children |
| `showToast` / `ToastHost` | `showToast(message, tone?, durationMs?)`; the shell mounts the host |
| `Icon` | `name` (jog run console macros menu pause stop reset unlock home sleep plug close check alert desktop refresh signout sun moon tablet edit settings plus trash), `size` |

New in the Cockpit redesign: `Card`, `AxisBadge`, `Rocker`, `Dial` (see the next section).
Shared pieces promoted from the screens: `AxisBadge size="sm"` (28 px axis tag, `variant="chip"`), `TouchButton chip` (momentary
preset chip in mono type, e.g. Run overrides; `variant="primary"` for the accent chip) and `CodeBlock` (numbered, selectable
code block, Macros sheet).

Desktop side: the Header's "Tablet UI" entry (`TabletEntryLabel`) and the `TabletSuggestion` banner carry a Cockpit-blue accent
but use the desktop tokens. While the tablet UI is mounted it sets `<meta name="theme-color">` to the active theme's `--t-bg`
(`lib/themeColor.ts`) and restores the original on leaving. German: keep key labels short (Feed Hold is "Halt") because the
portrait rail keys are about 90 px wide; `tablet-i18n-screenshots.spec.js` fails on any clipped text.

Not available on purpose: a button below 48 px, hover-only states, a confirmation in front of stopping.

## Visual design: Cockpit

Dark first, with a light twin.
Change tokens, not screens: a screen that only uses tokens and primitives follows both themes.

**Tokens** (`styles/tokens.styl`; the old names all still exist, new ones are marked +):

| Group | Names |
|---|---|
| Page | `--t-bg` (navy `#0a0f1c`, light `#eef1f8`), + `--t-glow` (the radial glow at the top right, drawn on `[data-tablet-root]`) |
| Layers | `--t-surface` (card), `--t-surface-2` (raised: selected segment, key), + `--t-surface-sunk` (recessed track/well), + `--t-surface-fade` (card gradient end), `--t-surface-pressed` |
| Lines | `--t-border` (hairline, translucent), + `--t-border-strong`, `--t-border-w` is 1 px |
| Text | `--t-text`, `--t-text-muted`, `--t-ok/warn/danger/info-text` |
| Accent | `--t-primary-bg/fg` (the one blue action color), + `--t-accent` (glows, pips, edges) + `--t-accent-glow` |
| Actions | `--t-danger-bg/fg` (solid red, + `--t-danger-glow`), `--t-warn-bg/fg` (tinted amber plate, + `--t-warn-edge`) |
| Axes | + `--t-axis-x/y/z/a` (X red, Y green, Z blue, A purple; text-safe) and `--t-axis-*-soft` (translucent plate tint) |
| State | `--t-state-<tone>-bg/fg`: `-bg` is a tinted plate, `-fg` the bright state color (text, edge, glow). Idle green, Run blue, Hold amber, Jog orange, Alarm red, Door pink, Home violet |
| Depth | + `--t-shadow-card`, `--t-shadow-key`, `--t-shadow-dial`, `--t-shadow` (sheets) |
| Shape | `--t-radius-sm` 12 (chips, segments), `--t-radius` 16 (keys, pills), `--t-radius-lg` 22 (cards), + `--t-radius-xl` 48 (rocker) |
| Layout | `--t-rail-w` 100, `--t-top-h` 76, `--t-tab-h` 72 |
| Fonts | `--t-font` Manrope Variable, `--t-font-num` JetBrains Mono Variable. Bundled with `@fontsource-variable/*` (imported in `tablet/index.tsx`), no runtime fetch; the page uses tabular numerals |

Rules: use `-fg` colors for glows and edges via `currentColor` (see `StatusPill.styl`: edge in `::before`, glow in `::after`);
use `box-shadow: inset 0 0 0 1px` for hairlines on controls; never use hex values in screen styles; a lit/active thing needs more than
color (weight, raised plate, pip, dashed outline when disabled). Contrast (>= 4.5:1) of text, axis colors and state colors on
`bg`, `surface`, `surface-2` and `surface-sunk` is tested in `lib/__tests__/tokens.test.ts` for both themes; add every new text
token to that test. Do not write `border-radius: inherit` in `.styl` (it computes to 0 for pseudo-elements here): name the radius token.

**New primitives**

| Component | Props |
|---|---|
| `Card` | `as: section \| div \| article \| aside`, `padding: md \| sm \| none`, `tone: raised \| sunk \| flat`, any HTML attribute. Use it for every block on a screen |
| `AxisBadge` | `axis: x \| y \| z \| a`, `variant: marker \| chip`. Letter in the axis color with a glowing bar |
| `Rocker` | `top`, `bottom` (the two keys), `axis` (edge tint), `height` (280). Vertical pill; direct `button` children fill their half |
| `Dial` | `up`, `down`, `left`, `right`, `center`, `size` (300). Round disc: the outer ring is four 90 degree segment keys (8 px apart, rounded corners), the round Stop key (36 % of the diameter) sits in the middle with a 14 px clear ring. `ui/dialGeometry.ts` (`dialGeometry(size)`, unit tested) gives each key its pixel box, SVG outline and label anchor. A segment key is a normal `TouchButton` / `HoldButton`; its SVG path is the only part that takes pointer events (the button box and the dial slots are `pointer-events: none`), so the hold state machine is unchanged. Each key box is at least 72 px each way and its center lies inside the segment |
| `SegmentedControl variant="chips"` | separate mono pills, the selected one is the glowing accent (step and feed presets, any preset row) |
| `NumberDisplay size="dro"` | 54 px mono readout for position-like numbers |
| `ToastHost bottomOffset` | shell only: keeps toasts clear of the landscape dock |

Existing primitives keep their props; only their look changed (TouchButton: glowing primary/danger, tinted warn; StatusPill: tinted plate
with edge and glow, caps label; Sheet: 26 px radius, blurred scrim; InlineMessage and Toast: layered surfaces).

**Shell layout** (decisions)

- A left **nav rail** (`shell/NavRail.tsx`) replaces the tab bar in both orientations: 100 px wide in landscape, 92 px in portrait, tabs 72 px high and the rail width minus 12 px wide (13 px labels; selected tab: accent-tinted tile, accent icon, pip)
  (icon above label), logo tile on top. Test ids and `role="tab"` are unchanged.
- Top bar (`StatusBar`): connection chip with a glowing dot (green when connected), the large state pill, compact meta (units, WCS, feed, spindle)
  and the menu button. Landscape: one row, 76 px. Portrait: the meta wraps to a second row.
  The WCS readout is a button (`tablet-shell-wcs`): it opens `WcsSheet` (`tablet-wcs-sheet`) with six choices G54-G59 (`tablet-wcs-G54`...), the active one
  highlighted. The X/Y/Z offsets come from `$#`, sent when the sheet opens (Idle only; the store does not keep them, so `lib/wcs.ts` parses the
  `[G54:x,y,z]` lines from `serialport:read`). A choice sends `G54`..`G59` (Idle, no program running); the active system comes back through the modal state.
- **Feed Hold / Resume and Reset** stay one tap and always visible, but sit in different places (same `ControlBar`, prop `layout`, one instance mounted):
  landscape: a docked row under the screen, two wide keys (72 px) as in the mockup; portrait: two stacked 72+ px keys pinned to the bottom of the nav rail.
  Reason: in portrait the jog dial needs the full height; the rail has free space and the keys stay in reach of the thumb at the left edge.
  Screens must not duplicate them, and the screen area is whatever is left between the status bar/alarm banner and the dock.
- Alarm / Door banner: a tinted state card with glowing edge under the top bar, Unlock / Home inside.
- Sheets (connect, menu) and the confirm dialog use `Sheet` (26 px radius, blur scrim, gradient panel).

**Guidance for screens**

1. Root element `height: 100%`, padding `var(--t-space-3) var(--t-space-5) var(--t-space-4)`, gap `var(--t-space-3)`.
2. Blocks are `Card`s. Section headings: Manrope 800, `--t-fs-md`, sentence case, no caps labels. Numbers: `NumberDisplay` or `--t-font-num`.
3. Choice rows: `SegmentedControl` (modes) or `variant="chips"` (presets). Primary action: `TouchButton variant="primary"`; destructive: `danger`; pausing: `warn`.
4. Color carries meaning only through tokens: state colors for machine state, axis colors for axes, the accent for selection/primary action.
5. Landscape budget (1280 x 800): content area about 1188 x 624 (below the 76 px bar and the 96 px dock). Portrait (800 x 1280): 736 x about 1052.
   The Jog screen is the reference for a screen that fits without scrolling.

## Safety rules for motion controls

1. **Hold-to-jog stops on any lost pointer.** Use `HoldButton`. Send the jog in `onHoldStart` and `jogCancel` (`0x85`) in
   `onHoldEnd`, nowhere else. `onHoldEnd` fires exactly once per `onHoldStart` for release, pointer cancel, lost pointer capture,
   window blur, page hidden, the button becoming disabled and unmount (state machine: `ui/holdMachine.ts`, unit tested).
   A second finger never restarts or takes over the hold.
2. **Continuous jog runs on the server's dead-man switch** (`jog:start`, `jog:heartbeat`, `jog:cancel`; `ContinuousJog` in
   `screens/Jog/continuousJog.ts`). `onHoldStart` sends `jog:start`; the server streams short `$J=` segments inside the travel (positive or negative machine
   space, `docs/protocol.md`) and returns a session id. A start while the previous jog stops is refused (`ERR_JOG_STOPPING`, toast). `onHoldRepeat` (100 ms) sends `jog:heartbeat`. The server sends `jogCancel`
   (`0x85`) when no heartbeat arrives for 300 ms, when the owning socket disconnects, or on `jog:cancel`. So a frozen tab or a
   dropped network stops the machine within about 350 ms. There is no per-hold travel cap and no "hold again" step. A local watchdog is the
   second line of defence: a tick that is more than 400 ms late ends the jog and stops the heartbeat. Never send a `$J=` line
   from the client for continuous jogging. Step jogs stay a single clamped `$J=` through `gcode`.
3. **Never queue motion while not Idle/Jog.** Check `isJogAllowed(...)` (`tablet/lib/stateTone.ts`: connected Grbl and
   `Idle` or `Jog`) before sending, not only when rendering. Unknown or empty state means not allowed.
4. **Disable motion controls** when Alarm, Hold, Door, Run, Home, Check, Sleep or not connected. Disabled `HoldButton`s end an active hold.
5. **Stopping is always one tap**: Feed Hold, Reset and jog cancel never get a confirmation dialog and are never disabled by a screen.
   Reset (`^X`) is in the shell on every screen.
6. Do not send `G91`/`G90` pairs through the feeder for jogging; use `$J=G91 ...` which leaves the modal state alone.
7. Destructive but non-emergency actions (unload file, delete macro) use `ConfirmDialog`.

## Connection

`tablet/lib/connection.ts` (`TabletConnection`) uses the one shared socket controller: lists ports, opens as Grbl, closes. It
remembers the last port, baud rate (default 115200) and an auto-reconnect flag per device (`cncjs.tablet.*`), and re-opens the last
port once after the first port list unless the person disconnected on purpose. The desktop Connection widget is not mounted in the
tablet UI, so there is no second listener.

## Verify

`yarn test` (unit: hold state machine, mode switch, color pref, state tones, token contrast, connection),
`yarn typecheck`, `yarn eslint`, `yarn stylint`, `yarn build-prod`, `yarn e2e` (the tablet specs run on all tablet projects).

## Android / Chrome specifics

- Target device: an Android tablet (about 10-11", 16:10) in Chrome. Viewports tested: 1280x800, 800x1280, 1024x600.
- Layout height is `100dvh` with `env(safe-area-inset-*)` padding; the viewport meta has `viewport-fit=cover, interactive-widget=resizes-content`, so Chrome's dynamic toolbar and the on-screen keyboard resize the layout (the Console composer stays visible; the `visualViewport` shift is only a fallback).
- `overscroll-behavior: none` on the tablet root disables pull-to-refresh; keys have `touch-action: none` (hold keys) / `manipulation`, `user-select: none`, transparent tap highlight, and the context menu is suppressed on hold keys.
- `lib/keepAwake.ts`: Screen Wake Lock while a job runs or a jog key is held (feature-detected, released when idle, re-requested when the tab becomes visible again).
- Android back gesture: the shell pushes a guard history entry; while a jog key is held or a sheet is open, back is absorbed (a sheet closes); otherwise back leaves as usual.
- Install and HTTPS: see [tablet-test-checklist.md](tablet-test-checklist.md).

## Polish pass (Wave 9)

- Tokens: one radius scale (12 / 16 / 22), `--t-disabled-bg|fg|border`, `--t-accent-soft|edge`. Disabled is defined once in `ui/TouchButton.styl`
  (`.button.button[aria-disabled]`) and reused by `SegmentedControl` and the Console input.
- Percent values use the locale form from the `100%` translation (`formatPercent`, `Percent`): "100%" in English, "100 %" in German.
- Jog: the step and feed rows carry their own label with the unit as suffix; the DRO card fills the column height, numerals are right-aligned
  in the reserved sign column so the decimal points line up; dial and Z rocker share one height (352 px landscape, 440 px portrait).
- Run: override rows use a 112 px label/value column and the same five-column chip grid for feed, spindle and rapid (25, 50, 100 under -10, -1, 100 %).
- `e2e/specs/tablet-polish-screenshots.spec.js` (on demand, `E2E_SCREENSHOTS=1 POLISH_DIR=<dir>`): de/en x dark/light screenshots of all screens and the connect sheet.

## Settings (Phase 5)

The fifth rail item (`screens/Settings`, pinned to the bottom of the rail, above Feed Hold / Reset in portrait) has two sections.

- **This tablet**: per-device preferences. `lib/prefs.ts` (pure parsing/validation, unit tested, `tabletPrefs` store) keeps one JSON object in
  `localStorage` key `cncjs.tablet.prefs`: five step and five feed presets per unit system (mm, in), default step/feed selection,
  DRO decimals (mm 3 or 2, in 4 or 3), keep-screen-awake (wake lock activity `ui` in `lib/keepAwake.ts`), ask before macros that move
  (read by the Macros screen when Run is tapped), language. Invalid or unknown stored parts fall back to the defaults one by one. The Jog screen
  subscribes to the store; its own key (`cncjs.tablet.jog`: mode, primary position, selected step/feed) is unchanged, and a stored selection
  that is no longer in the edited list falls back to the default selection. Color mode keeps `cncjs.tablet.colorMode`; the menu and
  Settings both call `changeColorPref`. Language (Auto/Deutsch/English, `lib/language.ts`) reloads with `?lang=<code>` like the desktop
  settings do; an explicit choice is enforced at startup unless the URL carries `?lang=`. "Reset tablet settings" clears prefs, jog and color keys and reloads.
- **Grbl settings ($$)**: list from `machine.settings.raw`, grouped (Steppers, General, Limits, Homing, Spindle / laser, X, Y, Z, Other),
  searchable (`$130`, `steps per`, German or English words). `screens/Settings/grblSettings.ts` holds the static `$0`-`$132` table with
  English and German names and descriptions (data, not run through i18n extraction). Refresh sends `$$` only while connected, Grbl, Idle and
  no program running.
  - **Editing**: a tap on a row (pencil icon) opens `SettingEditDialog` (a centered `Sheet`): name, `$N`, unit, current value, description and an
    input by type from the table: number and unknown settings a text field with `inputMode="decimal"` (decimal comma accepted, Grbl number format
    only, limits from `VALUE_LIMITS` such as `$0` 3-255, steps/rates/travel > 0, `$10` 0-3), switch (On/Off) for `bool`, X/Y/Z checkboxes with the
    resulting number for `mask`. Save is off while the value is invalid or unchanged. Save sends `$N=value` with `typedController.writeln` (the same
    path as the Console and MDI; the server still refuses raw writes while a program runs, D3), waits for Grbl's first `ok` / `error:N` (5 s
    timeout), then sends `$$` so the store refreshes, shows a toast and closes. An error stays in the dialog (`error:N (description)`); Cancel,
    Escape and the scrim send nothing. The logic is pure and unit tested in `screens/Settings/grblEdit.ts`, the I/O in `grblEditIo.ts`.
  - **When**: connected, Grbl, no program running or paused, machine Idle or Alarm (Grbl accepts `$N=` in Alarm). Otherwise the rows are
    `aria-disabled`, a hint names the reason (`tablet-settings-edit-disabled`), and an open dialog turns Save off with the same reason.
  - **Safety**: `DANGER_RULES` in `grblSettings.ts`. Level `confirm` (first Save shows the warning, the button becomes "Save anyway"): `$20`/`$21`/`$22`
    switched off, `$100`-`$102`, `$110`-`$112`, `$120`-`$122`, `$32`, `$10` (status report mask; values above 3 are refused because Grbl 1.1
    defines bits 0 and 1 only, and the UI reads positions from the report). Level `hint` (text always shown): `$20`/`$21` switched on,
    `$130`-`$132`, `$13`, `$3`.

Test ids: `tablet-settings-*` (`step-mm-1..5`, `feed-in-3`, `default-step`, `decimals-mm-2`, `language-de`, `keep-awake-on`, `confirm-macros-off`,
`reset`, `search`, `refresh`, `row-<n>`, `value-<n>`, `edit-<n>` row button, dialog `edit`, `edit-input`, `edit-save`, `edit-cancel`, `edit-bool-on|off`,
`edit-axis-x|y|z`, `edit-mask-value`, `edit-invalid`, `edit-error`, `edit-warning`, `edit-hint`, `edit-blocked`). e2e: `e2e/specs/tablet-settings.spec.js` and
`tablet-settings-edit.spec.js` (also on tablet-small and tablet-8in), screenshots on demand with `tablet-settings-screenshots.spec.js` and
`tablet-settings-edit-screenshots.spec.js`. The simulator answers `$N=` with error:4 (negative), error:6 (`$0` < 3), error:10 (`$20=1` without `$22`) and error:5 (unknown).

## Macros: create, edit, delete

The Macros screen (`screens/Macros`) lists the macros of the server (`api.macros`, the same records as the desktop Macro widget) and edits them.

- **Entry**: "New Macro" button at the top right of the grid (`tablet-macros-new`) and in the empty state (`tablet-macros-new-empty`); "Edit" in the footer of the macro sheet that a tile tap opens (`tablet-macros-edit`).
- **Editor** (`MacroEditor.tsx`): a full-height sheet (`Sheet placement="full"`, panel 100 % high) with name field, G-code textarea (fills the free height, at least 96 px, so it works with the Android keyboard at 962 x 578), Cancel, Save and, for an existing macro, Delete (`tablet-macro-edit`, `-name`, `-content`, `-variables`, `-save`, `-cancel`, `-delete`, `-blocked`, `-error`).
- **Validation** (`validateMacro`, unit tested): name not blank, content not blank (the server requires both). Save is off until valid; the macro is saved with the trimmed name.
- **Variables**: the button opens the desktop list (`widgets/Macro/variables.js`) in a second full-height sheet (`tablet-macro-vars`, rows `tablet-macro-var`). A tap inserts at the caret / replaces the selection (`insertAtCaret`) and returns to the editor with the caret behind the text. The editor sheet is not mounted while the list is open; its state lives in `MacroEditor`.
- **Delete**: `ConfirmDialog` (`tablet-macro-delete-confirm`). After save or delete the list reloads (`config:change` does it for other clients).
- **Rule**: saving and deleting are off while a macro runs (`isMacroRunning`: the shared store's `feeder` has queued lines or a pending line; it also covers MDI lines, which is the safe side). The editor opens anyway and says why. Editing needs no Idle state: it does not move the machine.
- **e2e**: `e2e/specs/tablet-macro-edit.spec.js` (tablet projects and tablet-8in, includes a 330 px high viewport for the keyboard case); screenshots on demand with `tablet-macro-edit-screenshots.spec.js`.

## Run: 3D toolpath view

The preview card of the Run screen (`screens/Run/PreviewPanel.tsx`) shows a 3D view by default and the 2D top view (`ToolpathPreview.tsx`) as the alternative. A 3D/2D switch sits in the top left corner of the card; the choice is stored per device in `localStorage` key `cncjs.tablet.runView` (`3d` | `2d`, default `3d`). Without WebGL (probe in `viewer3d/mode.ts`, one throw-away context that is released at once), or when the renderer fails to start or a lost context does not come back within 5 s, the 2D view stands in, the 3D segment is disabled and a small note says so; the stored choice is kept.

- **Code** (`screens/Run/viewer3d/`): pure and unit tested are `camera.ts` (Z-up orbit state, presets, exact corner-based fit, rotate/pan/zoom math), `gestures.ts` (pointer to camera, double-tap), `progress3d.ts` (finished segments to buffer ranges), `palette.ts` (Cockpit tokens to scene colors, translucent tokens blended over the card), `grid.ts` (1-2-5 grid step), `mode.ts` (stored mode, WebGL decision). `ToolpathScene.js` is the three.js scene (plain JS with a `.d.ts`, three.js ships no types); `Toolpath3D.tsx` is the component (canvas, gestures, toolbar, on-demand render loop). The scene is built from the same `ToolpathData` as the 2D view (it now also carries Z per segment), not from the desktop `GCodeVisualizer`.
- **Scene**: cuts solid in `--t-info-text`, rapids dashed and muted (`--t-text-muted`), finished moves in `--t-ok-text` (finished = segments of the sent lines, same mapping as 2D; only the changed vertex-color slice is uploaded), bounding box outline, grid on the XY plane (Z = 0) sized to the job, axis triad at the work origin with the axis colors, origin ring, tool marker (cone with glow in `--t-warn-text` plus a dashed plumb line to the XY plane, constant 30 px on screen) at the work position in mm. Colors repaint on a light/dark switch.
- **Scale numbers** (3D and 2D, `screens/Run/lib/scaleLabels.ts`, pure and unit tested): numbers in cm for metric programs and in inch for programs that end in G20 (`ToolpathData.inch`; coordinates are mm either way), with an `X [cm]` / `Y [cm]` caption once per axis. 3D: sprites along the front (X, axis red) and left (Y, axis green) edge of the job on the Z = 0 plane, 20 px high on screen, with a halo in the card color, negative values included. The step starts at the grid step (10 mm grid gives 1 cm, 5 mm gives 0.5) and grows 1-2-5 until an axis has at most 10 numbers; round numbers win over grid lines. Numbers that overlap another one, run under the key plate, the 2D/3D switch or the badge, or sit on an axis seen end-on (Front hides Y) are dropped per frame, or move to the inside of the edge or back into the card. 2D: numbers along the bottom and left edge that follow pan and zoom (step from the pixel spacing, at least 64 px), the unit is added to the last number of each axis. Decimals follow the UI language (`0,5` in German, through `Intl.NumberFormat`); whole numbers stay whole. Test hook: `data-scale-labels` (JSON `{unit, step, x[], y[]}`) on `tablet-run-preview-3d` (all numbers of the program) and `tablet-run-preview-2d` (the numbers drawn in the last frame). Textures are released with the decor group (`disposeObject`), colors repaint on a theme switch.
- **Touch**: one finger orbits around the job center, two fingers pan and pinch zoom, double tap fits; mouse: drag orbits, right/middle/Shift drag pans, wheel zooms. `touch-action: none` is set on the preview surface only, so the shell keeps scrolling and the back gesture. Keys (48 px high, bottom left of the card): Iso, Top (+Y up, like the 2D view), Front, Right, Fit (keeps the angle). Presets and Fit refit to the card, also after a rotation or resize while no gesture moved the camera.
- **Performance**: renders on demand (camera, tool, progress, size, colors), nothing while the screen is hidden (`isActive`) or the page is in the background, device pixel ratio capped at 2, buffers and the WebGL context are released when the file changes, the view is unloaded or the card switches to 2D (`dispose()` + `forceContextLoss()`), context loss shows "Restoring the 3D view..." and redraws after the restore.
- **Test hooks**: `data-testid="tablet-run-preview"` (wrapper: `data-mode`, `data-fallback`, `data-segments`), `tablet-run-preview-3d` (`data-ready`, `data-segments`, `data-view` = iso/top/front/right/custom, `data-az`, `data-el`, `data-dist`, `data-target`, `data-progress` 0..1, `data-frames`), `tablet-run-preview-2d`, `tablet-run-preview-mode-3d|2d`, `tablet-run-preview-note`, `tablet-run-preview-lost`, `tablet-run-view-iso|top|front|right|fit`. The canvas element carries `__run3d.benchmark(frames)` (mean full-frame ms) and `__run3d.loseContext()` for measurements and the context-loss test.
- **e2e**: `e2e/specs/tablet-run-3d.spec.js` (presets, gestures, toggle and reload, progress during a job, context loss, no-WebGL fallback, no console errors). On demand: `E2E_SCREENSHOTS=1 yarn e2e e2e/specs/tablet-run-3d-screenshots.spec.js` writes `e2e/artifacts/run-3d/*.png` (dark, light, German; landscape and portrait) and the 200k-line measurement.

## Run: G-code simulation

A visual dry run of the loaded program in the Run preview. The simulation never sends a command to the controller: its modules (`SimPreview.tsx` and the shared library `app/lib/gcode-sim/`) do not import the socket, and unit tests guard that.

**Shared library.** The UI-independent parts live in `apps/web/src/lib/gcode-sim/` and are also used by the desktop UI ([desktop-simulation.md](desktop-simulation.md)): `toolpath.ts` (G-code to segments), `simulation.ts` (time model), `playback.ts` (clock, speeds, speed storage by key), `rules.ts` (`canSimulate`) and `format.ts`. The tablet keeps only `SimPreview.tsx` and `lib/playback.ts` (its storage key `cncjs.tablet.runSimSpeed`). The tests moved with the code. The e2e spec `tablet-run-sim.spec.js` records every Socket.IO event during a simulation (none) and checks that the machine position stays unchanged.

**Use.** With a program loaded, a "Simulate" key sits next to the 2D/3D switch (3D and 2D views both work). It starts at once and plays at the saved speed. A "SIMULATION" badge replaces the key while it runs. A playback bar below the preview shows the current line number and G-code text, the scrubber (drag over the program time), the time as `now / total` with the label "Estimate", step back / play-pause / step forward / stop, and the speed key. The speed key opens a row of 1x, 2x, 5x, 10x, 25x, 50x, 100x. The speed is stored per device (`cncjs.tablet.runSimSpeed`, localStorage in try/catch). Stop leaves the simulation and resets the colors.

**Preview.** The simulated tool replaces the live machine marker while the simulation is active. It has its own color (the `--t-axis-a` token, purple) so it is not mistaken for the machine (amber). Finished moves turn "done" green like a real run: the simulation feeds the same `doneSegments` input that the sender progress uses, so the incremental color update (also backwards when scrubbing) is the existing mechanism. The preview card keeps rendering on demand. Only while playing, a `requestAnimationFrame` loop reads the clock.

**Rules.** The key is off while a job runs or is paused, and while the machine reports Run, Hold, Door, Jog or Home (`canSimulate` in `app/lib/gcode-sim/rules.ts`). If one of these starts during a simulation, the simulation ends at once. It also ends when another program is loaded or the program is unloaded. It pauses when the Run screen is hidden or the page goes to the background.

**Limit: no machine, no file.** A program can only be loaded through a connected port (the sender lives on the controller; `gcode:load` and `watchdir:load` need it, and a disconnect unloads it). So the simulation needs a connection to load the file, but it does not need the machine to be ready. Loading a file from the device without a controller is not implemented.

**Time model** (`app/lib/gcode-sim/simulation.ts`, pure, typed arrays). Each toolpath segment gets its duration from length and feed:
- G1/G2/G3 use the modal F of its line; G20 converts inches (lengths and F). Arcs are already linearized by the toolpath builder, so the pieces add up to the arc length. A move before any F word uses 1000 mm/min.
- G0 is limited per axis by Grbl `$110`/`$111`/`$112` (the slowest axis decides). Without them the rate is 3000 mm/min and the bar says "Estimate, rapids assumed".
- G93 (inverse time): a block takes 60 / F seconds, shared by its pieces. G95 is treated as feed per minute (noted in the tooltip of the time).
- G4 P (seconds) adds time after the last move; the tool rests there.
- Acceleration and look-ahead are ignored: the total is a lower bound of the real time.
- Time to position: binary search over the cumulative end times gives segment, fraction, interpolated XYZ and the source line. 200k segments build in a few tens of milliseconds. Step forward/back jump to the ends of lines that take time.

## Machine actions (Homing, Sleep, Unlock)

`shell/MachineActions.tsx` is a row of three keys with icon above the label: Homing (home icon, info color), Sleep (bed icon, ok color)
and Unlock (unlock icon, warn color). The labels are the desktop header labels ("Referenzfahrt", "Ruhezustand", "Freigabe" in German).
It is shown on the Jog screen (above the position card, test ids `tablet-jog-home|sleep|unlock`) and in the menu under "Machine"
(`tablet-menu-*`, the menu closes after the command). Reset stays in the ControlBar and is never confirmed. The commands are the
desktop ones: `typedController.commands.homing()`, `.sleep()`, `.unlock()`.

Rules (`lib/machineActions.ts`, unit-tested):

- All three are off when not connected, for a non-Grbl controller, while a program runs or is paused, and in every machine state except Idle and Alarm.
- Homing also needs `$22=1` (the tablet treats not-yet-known settings as enabled). It asks first: "The machine moves to its limit switches. Is the work area clear?" (`tablet-<jog|menu>-confirm-home`).
- Sleep asks first: motors and spindle switch off, a Reset is needed afterwards (`...-confirm-sleep`).
- Unlock has no dialog. While the machine is in Alarm it gets the warn look.
- The Alarm banner keeps its own Unlock and Home. The old Home icon key in the position card is gone (Homing in the row replaces it, now with a confirmation that also works in Alarm).

## Camera

Nav-rail tab "Camera" (`screens/Camera`). The picture fills the screen (`object-fit: contain`); the toolbar floats at the bottom:
rotate 90 degrees, flip H/V, crosshair, zoom 1x-4x (buttons, drag to pan when zoomed), refresh, full screen, settings.

- Source: by default the desktop Webcam widget config (`widgets["webcam"]`: mediaSource, deviceId, url, geometry.*, crosshair). "Camera settings" can switch
  to "This tablet" (own stream URL or the tablet's camera); that and the view changes (rotation, flip, crosshair) are stored per device in
  localStorage `cncjs.tablet.camera` and never written to the desktop config. Removing the override ("Desktop setting") follows the desktop again.
- Local camera needs a secure context; on plain http (LAN Pi) the screen shows a hint to use a stream URL (e.g. mjpg-streamer). `.mp4` URLs play as video, everything else as `<img>`.
- The picture is only requested while the tab is active. Failed streams show an error with Retry.
- Full screen uses the Fullscreen API on the screen root, with a fixed-overlay fallback; both show a visible "Exit full screen" button. Outside full screen the shell (status bar, Feed Hold/Reset) stays visible.
- e2e: `tablet-camera.spec.js` (stream fixture via `page.route`, no real camera), screenshots `tablet-camera-screenshots.spec.js`.

## Camera

Nav-rail tab "Camera" (`screens/Camera`). The picture fills the screen (`object-fit: contain`); the toolbar floats at the bottom:
rotate 90 degrees, flip H/V, crosshair, zoom 1x-4x (buttons, drag to pan when zoomed), refresh, full screen, settings.

- Source: by default the desktop Webcam widget config (`widgets["webcam"]`: mediaSource, deviceId, url, geometry.*, crosshair). "Camera settings" can switch
  to "This tablet" (own stream URL or the tablet's camera); that and the view changes (rotation, flip, crosshair) are stored per device in
  localStorage `cncjs.tablet.camera` and never written to the desktop config. Choosing "Desktop setting" follows the desktop again.
- Local camera needs a secure context; on plain http (LAN Pi) the screen shows a hint to use a stream URL (e.g. mjpg-streamer). `.mp4` URLs play as video, everything else as `<img>`.
- The picture is only requested while the tab is active. Failed streams show an error with Retry.
- Full screen uses the Fullscreen API on the screen root, with a fixed-overlay fallback; both show a visible "Exit full screen" button. Outside full screen the shell (status bar, Feed Hold/Reset) stays visible.
- e2e: `tablet-camera.spec.js` (stream fixture via `page.route`, no real camera), screenshots `tablet-camera-screenshots.spec.js`.
