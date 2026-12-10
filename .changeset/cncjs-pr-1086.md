---
"cncjs": patch
---

feat(connection): notify the operator when a serial port is lost

Show a banner when the serial port closes on its own, for example after a controller power loss or an unplugged cable. The banner asks the operator to check the machine and offers a Reconnect button. CNCjs does not reopen the port on its own.
