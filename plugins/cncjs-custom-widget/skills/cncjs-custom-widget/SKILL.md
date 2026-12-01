---
name: cncjs-custom-widget
description: Develop, mount, or troubleshoot an external CNCjs iframe widget and its host messages or layout.
---

# CNCjs custom widgets

Start in the consumer's widget project. An external widget is a static web
bundle loaded into an iframe. Do not change the CNCjs core widget registry.

This skill covers CNCjs `master` with the official widget boilerplate
`master` branch. The boilerplate's `v2` branch targets CNCjs `next` and is
not covered. Identify the exact target CNCjs version before relying on a host
message or mount behavior. Do not assume the reviewed behavior on older hosts
or on `next`.

Use a fake parent and dummy data for verification. Do not attach to a physical
port or send machine commands. Never print, store, or request real session
tokens. Never share a widget URL that contains a token. Embed only trusted
widget code.

Read only the applicable references. Combine routes when the task spans both.

| Task | Read before making changes |
| --- | --- |
| Implement the handshake, handle port and fullscreen changes, or size and theme the frame | [Widget host contract](references/widget-host.md) |
| Build and serve the bundle, configure the widget URL, or diagnose loading and message failures | [Mount and test](references/mount-and-test.md) |

Report the target version, the checked message or mount behavior, and the
fixture results. Separate offline results from behavior verified in a host.
