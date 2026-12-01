# Widget host contract

The two message directions are separate. Use `postMessage` with the expected
parent origin in a new widget. Before handling a reply, check that its source
is the expected parent, its origin matches the configured parent origin, and
its data has the expected shape. The inspected CNCjs host compares the session
token on inbound messages but does not authenticate the sending origin. It
sends replies with a wildcard target origin.

| Direction | Action | Data |
| --- | --- | --- |
| Widget → host | `connect` | `{token, action: {type: 'connect'}}`; register the reply listener first |
| Widget → host | `resize` | `{token, action: {type: 'resize', payload: {scrollHeight}}}`; send a positive measured content height in pixels when it changes |
| Host → widget | `change` | `{token, version, action: {type: 'change', payload: {port, controller}}}` |
| Host → widget | `widget:state` | `{token, version, action: {type: 'widget:state', payload: {fullscreen}}}` |

Treat session data as sensitive and transient. Do not log the envelope or
copy the example's automatic port opening. The inspected host sends initial
`change` and `widget:state` replies to `connect`. It sends later notifications
independently as the selected port or fullscreen state changes. Handle either
order. Treat an empty or missing port in `change` as no selection. Do not infer
fullscreen from `change`. Accept only boolean `fullscreen` values. Ignore
unknown actions. If an older host does not send `widget:state`, keep a layout
that adapts to the available frame size without waiting for that message.
Use CSS `prefers-color-scheme` for light and dark styling.

## Offline example

Use envelopes with `token: 'fixture'`, `version: '1.14.2'` and an `action`.
Start with no selected port and `fullscreen: false`. Send these actions:

1. `{type: 'widget:state', payload: {fullscreen: true}}`
2. `{type: 'change', payload: {port: 'DEMO-PORT', controller: 'Grbl'}}`

Expect `DEMO-PORT`, `Grbl`, and `fullscreen: true`. Reset and reverse the two
actions; expect the same result. Send `{type: 'other', payload: {}}` and then
`{type: 'widget:state', payload: {fullscreen: 'false'}}`. Neither action changes
the selection or fullscreen state. Send `change` with an empty payload to
clear the selection without changing fullscreen.

## Reviewed sources

- CNCjs `master` (1.14.2) at `7a4a87b165d04f180c804acb129d09cef1875796`: [`src/app/widgets/Custom/Custom.jsx`](https://github.com/cncjs/cncjs/blob/7a4a87b165d04f180c804acb129d09cef1875796/src/app/widgets/Custom/Custom.jsx) and [`src/app/index.jsx`](https://github.com/cncjs/cncjs/blob/7a4a87b165d04f180c804acb129d09cef1875796/src/app/index.jsx).
- [Official widget boilerplate `master`](https://github.com/cncjs/cncjs-widget-boilerplate/tree/master): [`src/main.js`](https://github.com/cncjs/cncjs-widget-boilerplate/blob/ea161df834cbd001d0745c7cc3b97ffb487c608a/src/main.js) at `ea161df834cbd001d0745c7cc3b97ffb487c608a`. Its wrapper and lifecycle are example code, not additional host APIs.
