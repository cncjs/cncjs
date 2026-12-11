---
"cncjs": minor
---

fix: refuse commands that would be inserted into a running or paused program

While a program is running or paused, commands from clients (Console, macros, Spindle and other widget buttons, pendants) are now refused with a message explaining why. Previously they were inserted into the program at an unpredictable point: while running, a typed line could corrupt the program lines streamed after it, and while paused, a command ran inside the program after resuming, for example turning the spindle off while the program kept cutting.

Job controls, feed/spindle/rapid overrides and status queries keep working. At an M6 tool change pause, jogging and other commands are allowed once the controller is idle; at other pauses, read-only queries such as `$$` and `$G` are allowed. With Grbl, the Spindle widget's M5 button stops the spindle immediately during a hold using Grbl's spindle stop toggle, and M3/M4 restore it. A spindle command typed during a hold is refused with a hint to use those buttons.

With Grbl, resuming a paused program now restores the spindle and coolant if they were changed during the pause (for example stopped for a tool change) and waits for the spindle to spin up before the program continues. The program's spindle speed wins over a speed set during the pause. The wait is set in `.cncrc` with `state.controller.spindleSpinUpDelay` (seconds, default 5).