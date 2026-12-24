---
"cncjs": patch
---

fix(Grbl): report the A limit pin from bit 3 of Lim

Grbl status reports now show the A limit pin when bit 3 of the `Lim` field
is set, instead of dropping it.
