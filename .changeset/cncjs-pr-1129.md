---
"cncjs": patch
---

feat(server): support serving from a base path

CNCjs can now be served from a subpath behind a reverse proxy, for example `https://example.com/cnc/`. Set the path with `--base-path /cnc/` or with `basePath` in `.cncrc`. The default is `/`.

Mount points move with the base path. Pendants and widgets that request `/socket.io/` or `/api/` from the root need relative URLs, or the optional proxy rule described in the README.
