---
"cncjs": patch
---

fix(autolevel): track units and distance mode on lines that are not compensated

Autolevel now applies the units and distance mode set on lines that also contain codes such as G40, G49 or G54.
