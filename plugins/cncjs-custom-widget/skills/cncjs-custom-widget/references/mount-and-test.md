# Mount and test a custom widget

Build the consumer project and serve the output directory with `index.html`
and its JavaScript, CSS, and assets. Check that asset URLs resolve at the
chosen subpath and that the response allows framing by the CNCjs origin.

- **Separate static host:** Serve the bundle at a trusted URL. No CNCjs mount
  is necessary. Use HTTPS for a widget embedded by an HTTPS CNCjs host.
- **CNCjs mount:** `--mount` maps a route on CNCjs to a target.
  `--mount /widget:/absolute/path/to/dist` exposes a local static directory at
  `/widget/`. An HTTP(S) target uses a proxy instead. Use `mountPoints` for a
  persistent route in CNCjs configuration. A proxy does not make untrusted
  widget code safe.

In the CNCjs workspace, use **Manage Widgets** to add a custom widget. Enter
its trusted bundle URL without a token. The inspected host adds session data
to the iframe URL on load and includes it in message replies. Anyone who can
serve or replace the widget content can receive sensitive session data. Do not
share the loaded frame URL or copy it into logs, screenshots, or reports.

If the frame is blank, check the entry page, asset URLs, and framing policy.
If messages fail, check the expected parent and origin, the action shape, and
the host version with dummy data. If height is wrong, check that the outgoing
`resize` payload uses `scrollHeight` and that the height is positive.

## Offline example

Load the bundle in a local fake parent with no CNCjs server, no CDN, and no
hardware. Supply only `token: 'fixture'`. Expect one `connect` action when the
widget starts. Change the fixture content height from 240 to 360 pixels and
expect a `resize` action with `payload: {scrollHeight: 360}`. Send a fullscreen
reply from a different frame and expect no layout change. For a mount-path
check, serve the same fixture bundle under `/widget/` and verify that its
relative `./app.js` loads as `/widget/app.js`. This does not exercise a CNCjs
mount or Manage Widgets.

## Upstream example

- [Official widget boilerplate](https://github.com/cncjs/cncjs-widget-boilerplate/tree/v2). Use your project's build procedure rather than assuming the example's build script applies.
