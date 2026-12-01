# Read-only pendant templates

If the user has not chosen a form factor, offer these starting points. These
are design templates, not installed clients. Use a read-only HTTP snapshot
unless the user already has an authorized source of passive telemetry.

| Template | Choose it for | Start with |
| --- | --- | --- |
| Terminal monitor | A headless host or terminal status check | Text output with a controller summary and separate empty, denied, and unavailable states. The official pendant boilerplate illustrates an interactive CLI structure. |
| Small-screen display | A dedicated LCD or kiosk with limited space | One controller at a time, with connection and data freshness visible. Tinyweb illustrates a compact 320×240 layout. |
| Browser dashboard | Several controller summaries on one screen | A list of status records with a last successful refresh time. No external starter is required. |

The upstream examples include machine controls. Use their structure or layout
as a reference only. Do not run them as read-only templates or copy port and
machine controls into the display.

## Offline example

For a 320×240 display, select the small-screen template. Feed it a `200`
response with `[]`: show “No active controllers” without movement controls.
Replace the response with `401`: show “Authentication required” instead. If
the user already requested a terminal monitor, skip the template choice and
use the same fixture responses to check terminal output.

## Reviewed sources

- [CNCjs pendant boilerplate](https://github.com/cncjs/cncjs-pendant-boilerplate): [`README.md`](https://github.com/cncjs/cncjs-pendant-boilerplate/blob/c5cc35416ef3c7a514677d00ac2674032bafe160/README.md) on `master` at `c5cc35416ef3c7a514677d00ac2674032bafe160`.
- [CNCjs Tinyweb](https://github.com/cncjs/cncjs-pendant-tinyweb): [`README.md`](https://github.com/cncjs/cncjs-pendant-tinyweb/blob/2ca0f613edf1654653e92383d74ce1fb55dc4525/README.md) at `2ca0f613edf1654653e92383d74ce1fb55dc4525`.
