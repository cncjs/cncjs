---
name: cncjs-pendant
description: Develop an external read-only CNCjs pendant display, dashboard, or status monitor.
---

# CNCjs read-only pendants

Start in the consumer's project. Use this skill for status display, not CNCjs
core controller implementation, widget iframe lifecycle, or machine operation.
This skill covers the reviewed CNCjs `master` revision. Identify the target
CNCjs and Socket.IO versions before relying on an API or event. The references
pin the reviewed sources, including the pendant boilerplate. Do not assume
that the boilerplate uses the same protocol as the target server.

Prefer the HTTP snapshot when the client only needs controller status. Do not
automatically open or close ports. `open` is not a passive subscription. Do not
send controller writes or generate G-code. Never request a user's secret or
log or persist tokens. Use local fixture data and synthetic events only for
verification; do not use hardware or a live connection.

Read only the applicable references. Combine routes if the client uses both
sources.
If the user has not chosen a form factor, offer the template types before
implementing. Skip this choice if the request already identifies the type.

| Task | Read before making changes |
| --- | --- |
| Choose a terminal monitor, small-screen display, or browser dashboard | [Pendant templates](references/pendant-templates.md) |
| Select a read-only status source or handle empty and unauthorized responses | [Status sources](references/status-sources.md) |
| Handle readiness, inventory, telemetry, or reconnect in a socket consumer | [Socket lifecycle](references/socket-lifecycle.md) |

Report the inspected versions, the status source, and fixture results. Keep
unavailable, unauthorized, unknown, empty, and stale data distinct. State what
was not verified against a live host.
