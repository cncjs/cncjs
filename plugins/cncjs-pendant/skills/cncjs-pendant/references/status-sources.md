# Status sources

| Source | What it tells you | What it does not tell you |
| --- | --- | --- |
| Authenticated `GET /api/controllers` | An array of `controller.status` records from the current server store. `[]` is valid. | Whether machines outside the store are idle, or whether any socket receives telemetry. |
| Persisted configuration | Configured ports, baud rates, and defaults. | Which controllers are active now. |
| Live Socket.IO events | Event data for the current connection; telemetry depends on controller attachment. | A replacement for the HTTP snapshot when no socket is attached. |

For read-only status, use the HTTP snapshot without attaching to a port.
Resolve the API under the host's configured base route. Use the consumer's
existing authorized session and keep credentials out of URLs, logs, and
persistent storage. Treat network failures as unavailable. Treat an HTTP 401
or 403 as an authentication or access failure, not a successful empty array.
Show an unknown controller type as unsupported rather than interpreting its
data using a known type's schema.

## Offline example

Feed a fixture `200` response with JSON `[]` into the status decoder. Expect
“No active controllers.” Feed a `401` response with no JSON. Expect
“Authentication required,” not “No active controllers.” A `403` response
indicates denied access; a simulated timeout indicates unavailable status.
None of these fixtures opens a port.

## Reviewed sources

- CNCjs 1.14.2 at `7a4a87b165d04f180c804acb129d09cef1875796`: [`src/server/api/api.controllers.js`](https://github.com/cncjs/cncjs/blob/7a4a87b165d04f180c804acb129d09cef1875796/src/server/api/api.controllers.js), [`src/server/app.js`](https://github.com/cncjs/cncjs/blob/7a4a87b165d04f180c804acb129d09cef1875796/src/server/app.js), and [`src/server/services/cncengine/CNCEngine.js`](https://github.com/cncjs/cncjs/blob/7a4a87b165d04f180c804acb129d09cef1875796/src/server/services/cncengine/CNCEngine.js).
