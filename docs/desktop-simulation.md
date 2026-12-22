# Desktop: G-code simulation

A visual dry run of the loaded program in the 3D Visualizer widget. It never sends a command to the controller. The tablet Run screen has the same feature ([tablet-ui.md](tablet-ui.md), "Run: G-code simulation"); both use `apps/web/src/lib/gcode-sim/`.

## Use

With a program loaded, the 3D view on and the machine idle, the "Simulate" key in the workflow bar (next to Run, Pause, Stop, Close) is enabled. It starts the simulation at the saved speed. While it runs:

- A "SIMULATION" badge sits on the playback bar, and the file name overlay is hidden.
- The bar shows previous line, play/pause, next line, stop, the scrubber, time `now / total` with the label "Estimate", a speed list (1x to 100x) and the current line number with its G-code text.
- A purple ghost pointer shows the simulated tool. The live machine pointer (red) and the cutting tool stay where the machine is.
- The toolpath turns "done" (gray) up to the simulated position, also inside a line. Scrubbing back restores the colors.

Stop removes the badge and bar, hides the ghost pointer and restores the sender progress coloring. The speed is stored per browser under `cncjs.desktop.simSpeed` (localStorage in try/catch); the tablet uses its own key.

## Rules

`canSimulate` (shared with the tablet) needs a loaded program, no load in flight, workflow `idle` and no machine motion (`Run`, `Hold`, `Door`, `Jog`, `Home`; the state is known for Grbl and Smoothie). The key is also off when the 3D view is off. The simulation ends at once when a job starts, the program is changed or unloaded, the port closes, or the 3D view is switched off. It pauses when the page goes to the background.

## Design

- `Visualizer/SimulationBar.tsx` owns the clock (`PlaybackClock`) and a `requestAnimationFrame` loop that runs only while playing. Per frame it calls `Visualizer.setSimulation({ x, y, z, line, fraction })` directly, so the widget does not re-render 60 times per second.
- The time model needs a `ToolpathData`. The desktop builds it from the loaded G-code text with the shared `buildToolpath` (`Visualizer/simulationView.ts` caches the last result). The 3D visualizer tessellates with its own parser, so segment counts differ. The common key is the source line: both parsers report one callback per line. `GCodeVisualizer.setLineProgress(line, fraction)` colors the vertices of the lines before `line` and the matching share of `line`.
- `GCodeVisualizer` keeps one `doneVertex` for both the sender progress (`setFrameIndex`) and the simulation. `resetProgress()` clears it when the simulation ends, then the sender's frame index is applied again.
- `$110..$112` for the rapid time come from the machine store (`rapidX/Y/Z` in `machineView.js`); without them the bar says "Estimate, rapids assumed".
- The 3D simulation module files do not import the socket or the controller (unit test in `lib/gcode-sim/__tests__`). The e2e spec `desktop-sim.spec.js` records all Socket.IO events during a simulation (none).
