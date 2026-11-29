---
"cncjs": patch
---

Clients can pass `{ echo: false }` on an individual command to hide it in every Console. Grbl, Marlin, Smoothie and TinyG/g2core also hide a success acknowledgment when they can reliably match it to that command. Diagnostics and uncertain replies keep their existing visibility.
