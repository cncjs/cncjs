# Wireless keypad

The server can read a USB keypad (or the USB dongle of a 2.4 GHz wireless keypad) directly. The keypad is plugged into the
computer that runs the server, for example a Raspberry Pi, not into the tablet. No native module is used. The keys work with
every screen and with no browser open.

Code: `apps/server/src/services/keypad/` (service), `apps/server/src/api/api.keypad.ts` (REST),
`packages/shared/src/keypad/` (key names, config rules, types), `apps/web/src/lib/keypad/` (client store),
Settings > Keypad (tablet: `tablet/screens/Settings/KeypadSettings.tsx`, desktop: `containers/Settings/Keypad/`).

## Features

- Reads Linux evdev (`/dev/input/event*`) with a plain file stream. Linux only; on other systems the service stays off and logs once.
- Finds the device by itself (first `/dev/input/by-id/*-event-kbd`) or uses `keypad.device`.
- Hot-plug: when the dongle is pulled or the device is missing, the service tries again every 3 s and reconnects. A running jog stops at once.
- Two modes, switchable with a key: **step** (one key press = one jog of the current step size) and **continuous** (hold the key to move, release to stop).
- Continuous jog uses the server dead-man switch (`jog:start`, `jog:heartbeat`, `jog:cancel`, see `docs/protocol.md`). The service sends a heartbeat every 100 ms while the key is held. Panic stop: any key press while a key is held stops the jog and does nothing else. A hold lasts 20 s at most, and none starts while the machine reports `Jog` or the previous jog is still stopping. Start and stop (with the reason) are logged at info level.
  The jog also stops when: the device is lost, the learn mode starts, the keypad is switched off, a device that sends autorepeat stops sending it for 1 s, or the key was held for 60 s.
- Status for all clients: the `keypad:status` event. The tablet top bar shows a "Keypad" readout (mode and step) while the keypad is connected.
- Learn: in Settings > Keypad, "Learn" waits for the next key and assigns it. While waiting, keys trigger nothing.

The keypad has its own step size. It does not change the step on the Jog screen, and the Jog screen does not change the keypad step.

## Default mapping

A numeric keypad. The names are Linux key names. NumLock does not matter, evdev always reports `KEY_KP*`.

| Key | Action |
|---|---|
| KP8 / KP2 | Y+ / Y- |
| KP4 / KP6 | X- / X+ |
| KP9 / KP3 | Z+ / Z- |
| KP5 | step / continuous |
| KP+ / KP- | next / previous step size |
| KP7 | go to work zero XY |
| KP1 | zero X, Y and Z (work offset of the active WCS) |
| KP0 | feed hold |
| KP Enter | cycle start / resume |
| KP . | stop program (forced) |
| KP * | unlock |

Not mapped by default: `program:start`, `reset`, `homing`, `zero:x`, `zero:y`, `zero:z`, `zero:xy`, macros.

All actions: `jog:x+ jog:x- jog:y+ jog:y- jog:z+ jog:z-`, `step:next step:prev mode:toggle`,
`cycle:start feed:hold program:start program:stop homing unlock reset`, `zero:x zero:y zero:z zero:xy zero:all goto:xy`,
and `macro:<id>` (the id of a macro, see `GET /api/macros`).

## Safety rules

Every action goes through the controller command layer, the same one the UIs use. Nothing bypasses it.

- While a program runs: only `feed:hold` (pauses the program), `program:stop` and `reset` work. Everything else is refused, including jogging, zeroing, go to zero, homing, unlock and macros.
- While a program is paused: jogging, zeroing, go to zero, homing and macros are refused. `cycle:start` resumes. A pause for a tool change (M6) cannot be resumed from the keypad.
- Jog, zero and go to zero need the machine in `Idle` (a jog may also follow a `Jog`). Homing is also allowed in `Alarm`.
- `program:start` needs a loaded program and an idle machine.
- Jogging from the keypad needs a Grbl controller.
- A refused key is shown in Settings > Keypad (last refusal) and logged.

## Config (`.cncrc`)

```json
{
  "keypad": {
    "enabled": true,
    "device": "/dev/input/by-id/usb-MOSART_Semi._2.4G_Keyboard_Mouse-event-kbd",
    "port": "/dev/ttyUSB0",
    "mode": "step",
    "steps": [0.01, 0.1, 1, 10],
    "feedrate": 1000,
    "mapping": { "KEY_KP6": "jog:x+", "KEY_F1": "macro:<id>" }
  }
}
```

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Switch the service on. |
| `device` | `""` | evdev path. Empty = first `/dev/input/by-id/*-event-kbd`. |
| `port` | `""` | Serial port to drive. Empty = the only open port. With several open ports and no `port`, keys are refused. |
| `mode` | `"step"` | Mode when the keypad is switched on or the server starts. |
| `steps` | `[0.01, 0.1, 1, 10]` | Step sizes in mm (1 to 12 values, 0 to 1000). The start step is 1 when in the list. |
| `feedrate` | `1000` | mm/min for steps and continuous jog (1 to 20000). |
| `mapping` | default mapping | Key name to action. A missing `mapping` means the default. `{}` means no key. |

Bad entries in the file are dropped, never fatal. Changes made in the UI are saved here and apply at once; a hand edit applies within seconds.

## REST and socket

| What | Where |
|---|---|
| Config + status | `GET /api/keypad` |
| Change fields (validated, answers 400 with `details`) | `PUT /api/keypad` |
| Candidate devices | `GET /api/keypad/devices` |
| Status event (server to client, on connect and on change) | `keypad:status` |
| Learn (client to server, `ack(err, {code, name})`, 15 s time-out) | `keypad:learn`, cancel with `keypad:learn:cancel` |

All need a login when users are configured. Types: `@cncjs-next/shared/keypad` and `@cncjs-next/shared/protocol`.

## Raspberry Pi setup

1. The user that runs the server must be in the group `input`: `sudo usermod -aG input pi`, then log in again (with pm2: `pm2 kill`, start again from the new session, `pm2 save`).
2. Plug in the dongle. Find the stable path: `ls -l /dev/input/by-id/`. A keypad with a dongle often shows several nodes
   (`...-event-kbd`, `...-event-mouse`, consumer control, system control). Use the `-event-kbd` one. Auto mode picks it.
3. Open Settings > Keypad, switch the keypad on, check "Connected". Use "Learn" for keys that are different on your model.
4. Keys of the other nodes (volume, media keys on the consumer control node) are not read. Only one device is used.

The service does not grab the device (no `EVIOCGRAB`, it needs an ioctl and no native code). The keys therefore also reach the Linux console
of the Pi. On a headless Pi with no keyboard attached this does nothing. If a screen and a login prompt are attached, the keys are typed into
the console, so disable the getty on that tty (`sudo systemctl disable --now getty@tty1`) or use the Pi without a monitor.

## Troubleshooting

- "Not connected", error `EACCES`: the user is not in the group `input`. Check with `id`.
- "No keypad found": `cat /proc/bus/input/devices` shows the devices (name, `Handlers=... event2`). `ls -l /dev/input/by-id/`. Set `keypad.device` when there is no `-event-kbd` link.
- A key does nothing: Settings > Keypad shows the last key and the last refusal. `evtest /dev/input/event2` (package `evtest`) shows the raw events. Use Learn to read the real key name.
- The jog stops after a moment: the key was released, or the dongle sent no repeat events (out of range). Check the batteries and the distance.
- Diagnose the service: start the server with `-vv` and look for `service:keypad` lines.

## Open points

Not tested on real hardware by the author of this change: the real device read (blocking `fs.createReadStream` on the evdev node), autorepeat behaviour of the MOSART dongle, and unplug while a key is held.
An abandoned read stays blocked in the thread pool until the next key event, so avoid changing `keypad.device` back and forth many times without a restart.

## Tests

- Unit: `apps/server/src/services/keypad/__tests__` (decoder with 24 and 16 byte records, devices, service with a fake device and fake timers, service against the Grbl controller, socket events with the virtual keypad), `api.keypad.test.js`, `packages/shared/src/keypad/__tests__`, `apps/web/src/lib/keypad/__tests__`.
- e2e: `e2e/specs/tablet-keypad.spec.js`. The e2e stack sets `CNCJS_KEYPAD_FAKE=1`: the server then reads a virtual keypad and accepts the socket event `keypad:fake {key, value}`. Never set this in production.
