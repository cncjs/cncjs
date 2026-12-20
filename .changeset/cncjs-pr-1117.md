---
"cncjs": patch
---

fix(Grbl/Smoothie): feed hold when pausing on error

When a running job hit an error, cncjs paused the workflow, which only
holds the sender, so lines already buffered in the controller kept
executing. Grbl now gets a feed hold (`!`) and Smoothie a `suspend`
when pausing on an error; resume already sends cycle start (`~`) /
`resume`.
