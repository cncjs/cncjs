---
"cncjs": patch
---

fix(marlin): parse probe, board and SoC temperatures

Marlin prints probe (P), board (M) and SoC (S) temperatures without a
target value. The temperature parser required a target for every field,
so those three readings were always dropped.
