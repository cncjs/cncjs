---
"cncjs": patch
---

fix(sender): filter a held-over line only once

In character-counting mode, a line held over because it did not fit the
buffer was passed through the data filter again on the next pass, repeating
the M0/M1 pause side effect. Each line is now filtered only once.
