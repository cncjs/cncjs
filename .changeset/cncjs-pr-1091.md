---
"cncjs": patch
---

feat(connection): reattach to an open serial port after socket reconnect

Restore the connection to an open controller after a temporary server connection
loss. Show connection status while CNCjs restores the connection, without
reopening the port or replaying commands.
