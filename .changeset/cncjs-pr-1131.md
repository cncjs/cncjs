---
"cncjs": patch
---

fix(Marlin): do not print the S_XYZ state line of every position query

On Marlin builds that report the machine state to the host, the Console no longer shows an `S_XYZ:0` line every few seconds. The line is still shown in answer to an `M114` typed in the Console.
