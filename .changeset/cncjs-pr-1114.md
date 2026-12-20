---
"cncjs": patch
---

fix(controller): show the failing line in error reports

Error reports printed the previous line's text next to the failing line
number (and a blank line when the first line failed). The Grbl, Marlin,
Smoothie, and TinyG handlers now show the line that actually failed.
