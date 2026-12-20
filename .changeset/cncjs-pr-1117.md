---
"cncjs": patch
---

fix(Grbl): feed hold when pausing on error

When a running job hit a Grbl error, cncjs paused the workflow, which only
holds the sender, so lines already buffered in Grbl kept executing. It now
sends a feed hold (`!`) when pausing on an error; resume already sends
cycle start (`~`).
