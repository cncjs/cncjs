---
"cncjs": patch
---

Clients can pass `{ echo: false }` on an individual command. Every Console hides the marked write and its matched Grbl acknowledgment or numbered Marlin acknowledgment. Serial subscribers still receive the events, and the Console keeps errors, reports, and ambiguous acknowledgments visible. Smoothie and TinyG/g2core support write echo control.
