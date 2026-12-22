---
"cncjs": major
---

feat: add a touch-first tablet UI for Grbl

Open CNCjs with `?ui=tablet` to use the new tablet UI on that device. It has Jog, Run, Console, Macros, Camera and Settings screens. The desktop UI stays the default, and the tablet UI supports Grbl only.

This release also needs some changes when you upgrade:

- Node.js `^24.22.1` is required.
- Pendants served from another origin must be listed in `allowedOrigins` in `~/.cncrc`.
- Password hashes written by this version cannot be read by older releases.
- REST errors have the shape `{ code, message, details?, msg }`, and `POST /api/watch/files` uploads a file instead of listing files.
