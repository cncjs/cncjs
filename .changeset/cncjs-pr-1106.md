---
"cncjs": patch
---

fix: keep other commands out of a running or paused program

While a program runs or is paused, CNCjs now refuses commands from the Console, widgets, macros, pendants and scripts that would run inside the program or change the state it resumes from. Before, such a command was sent to the controller between program lines and could, for example, stop the spindle in the middle of a cut. A refused command shows a message in the Console of the client that sent it. Pause, Resume, Stop, Reset, feed hold, cycle start and status reports still work. On Grbl the override buttons still work. On Marlin, Smoothie and TinyG they send G-code lines, so they are refused while a program runs or is paused.

Applies to Grbl, Marlin, Smoothie and TinyG:

- Resume and Cycle Start continue a program at an M0 or M6 only when the machine has stopped there.
- With the Ignore M6 tool-change policy, the machine can be jogged and commands and macros can be sent once it has stopped at the M6, one request at a time. Each Axes jog is sent as one request.
- The built-in tool-change sequences start only when the machine has stopped at the M6. Resume is refused until the sequence has finished, and a failed or stopped sequence keeps the program paused.
- The start hook runs before the program, and the stop hook runs once a stopped program has finished (on Grbl, after the reset that Stop sends from a feed hold).
- A program cannot be loaded, unloaded or started while another one is active or still finishing after Stop.
- On Grbl and Smoothie, the built-in tool change uses the units, the work coordinate system and the spindle state that the program has set. Before, it could use older values, leave the spindle off after the tool change, or move to positions in the wrong units.
