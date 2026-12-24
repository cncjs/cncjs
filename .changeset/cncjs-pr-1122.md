---
"cncjs": patch
---

feat(widgets/Probe): add a wizard for sides, corners and bores

The Probe widget has a new Wizard tab. It finds a surface, a side, a corner or the center of a bore, and uses probe profiles saved on the server. A dialog shows the steps before the run, the progress with a Stop button, and the result. The previous settings are in the Manual tab, which has a new switch for the probe direction.

Probing now stops when the controller rejects a line, and no longer sets the work offset after a failed probe move. Macros can use the last probe result as
`probedx`, `probedy` and `probedz`.
