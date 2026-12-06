---
"cncjs": minor
---

fix: refuse commands that would run inside a paused program

While a program is paused and the controller still holds part of it, commands from clients (Spindle and Coolant buttons, Console, macros, pendants) are now refused with a message instead of being queued. Previously they ran inside the program after resuming, for example turning the spindle off while the program kept cutting.

With Grbl, the Spindle widget's M5 button now stops the spindle immediately during a hold, using Grbl's spindle stop toggle, and M3/M4 restore it. Resuming the program also restores it automatically.
