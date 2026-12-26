---
"cncjs": patch
---

fix(visualizer): release cutting tool assets when the preview closes during loading

Closing the Visualizer while the tool model loads now releases its geometry and texture when they arrive. The closed preview no longer receives a new mesh or redraw request.
