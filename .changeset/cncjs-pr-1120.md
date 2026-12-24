---
"cncjs": patch
---

fix: correct probing and offsets in the manual tool change sequence

Fixes the built-in tool change (M6) sequences, which could move the head past its target, move it across the machine at the height of the tool setter, or set a wrong Z for the new tool.

After probing, the head returns to the tool change position. On TinyG, g2core and Marlin it moved past it, and on Grbl the Z retract could get lost.
Grbl: in a program in inches (G20), the head returns to the program position and the TLO policy sets the correct offset. Both used the position in mm as if it were in inches.
Grbl, Smoothie and TinyG: the TLO policy sets the correct tool length offset for every tool, not only for the first one.
Marlin: the sequence now probes the tool, moves to the configured machine positions also when a work zero is set, sets the correct work Z, and returns to the program position. A workspace (G54 by default) stays selected after the tool change. The sequence needs a Marlin build with CNC_COORDINATE_SYSTEMS and G38_PROBE_TARGET.
The Tool widget no longer erases the custom tool probe commands, or replaces the text while it is being edited.

Check your settings after the update:

The probe now moves down by the tool probe distance only. It could move further before. If it no longer reaches the tool setter, increase the distance.
If your custom tool probe commands use G43.1, add a G49 line after the probe line, and a second %wait after %wait 1.