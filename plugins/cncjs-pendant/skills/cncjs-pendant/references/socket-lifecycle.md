# Socket.IO lifecycle

The inspected CNCjs 1.14.2 tree uses Socket.IO 2.x. Match the client to the
target server. A new transport connection is not application readiness.
Register listeners before connecting so they can receive the first `startup`.

| Signal | Meaning |
| --- | --- |
| Transport `connect` | Transport connected. Wait for `startup` on this connection. |
| `startup` | Application readiness. Includes loaded controller types and configured baud rates and ports. |
| `list` request → `serialport:list` reply | Detected and configured port inventory. Each record includes `port`, `manufacturer`, and `inuse`. An empty list is valid. |
| `controller:state(type, state)` | Controller-specific telemetry sent to attached sockets. Validate the type and payload before display. |
| `disconnect` | Mark prior readings stale immediately. After reconnect, wait for new `startup` and fresh data. |

An inventory entry, including one with `inuse: true`, does not prove a
telemetry subscription or machine idleness. If telemetry is not available
without attachment, stay with the HTTP snapshot. Do not emit `open` or
`close`: `open` can create a controller and open hardware. Keep authorization
errors separate from transport disconnections and empty inventory. Show
unknown controller types as unknown; never infer machine state from them.

## Offline example

Feed the following synthetic inputs in order. Do not connect a socket.

| Input | Expected display state |
| --- | --- |
| `connect` | Not ready; no current positions. |
| `startup({loadedControllers: ['Grbl'], baudrates: [], ports: []})` | Ready, waiting for data. |
| `serialport:list([{port: 'DEMO-PORT', manufacturer: 'Fixture', inuse: true}])` | Inventory only; no current positions. |
| `controller:state('Grbl', {status: {mpos: {x: '12.5', y: '0', z: '0'}}})` | Fixture position is current. This event is synthetic, not proof that the client can receive it. |
| `disconnect` | Fixture position is stale. |
| New `connect`, then new `startup`, but no fresh telemetry | Never show the old position as current. |

## Reviewed sources

- CNCjs 1.14.2 at `7a4a87b165d04f180c804acb129d09cef1875796`: [`src/server/services/cncengine/CNCEngine.js`](https://github.com/cncjs/cncjs/blob/7a4a87b165d04f180c804acb129d09cef1875796/src/server/services/cncengine/CNCEngine.js), [`src/app/lib/controller/Controller.js`](https://github.com/cncjs/cncjs/blob/7a4a87b165d04f180c804acb129d09cef1875796/src/app/lib/controller/Controller.js), and `package.json`.
- [Pendant boilerplate](https://github.com/cncjs/cncjs-pendant-boilerplate): [`README.md`](https://github.com/cncjs/cncjs-pendant-boilerplate/blob/c5cc35416ef3c7a514677d00ac2674032bafe160/README.md) at `c5cc35416ef3c7a514677d00ac2674032bafe160`.
- [Tinyweb](https://github.com/cncjs/cncjs-pendant-tinyweb): [`src/controller.js`](https://github.com/cncjs/cncjs-pendant-tinyweb/blob/2ca0f613edf1654653e92383d74ce1fb55dc4525/src/controller.js) at `2ca0f613edf1654653e92383d74ce1fb55dc4525`. Its `Grbl:state` and `Grbl:settings` listeners are historical version-specific examples, not the generic events of the inspected CNCjs tree. Do not run example clients as read-only defaults.
