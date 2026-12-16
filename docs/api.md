# Driving the emulator from a program

Two ways in, both on the emulator's port (8048):

- **HTTP**, under `/api/`: simplest for scripts, tests and AI agents. Below.
- **The WebSocket** at `/ws` that the page uses: everything the page can do, with the screen as it changes and the sound. Its messages are listed at the top of [bridge/server.js](../bridge/server.js); [tests/e2e.mjs](../tests/e2e.mjs) uses it with Node alone.

Only this machine may connect: requests must name `localhost`, `127.0.0.1` or `[::1]` as their host (or one listed in `T48_EMU_HOSTS`). A POST must send JSON (`Content-Type: application/json`), and a browser page may only send one from the emulator's own page, so another site can't drive it.

## HTTP

| Request | Does | Answer |
|---|---|---|
| `GET /api/status` | | `status`, `profile`, `image`, `model`, `building`, `screen` (`w`, `h`, `touch`), `state` (below) |
| `GET /api/screenshot.png` | | the screen as a PNG at its own size, 800x480 or 480x272, as the phone drew it |
| `GET /api/wait?KEY=VALUE&timeout=MS` | waits until every `KEY` of the state has that value (at most 60 s; default 10 s) | 200 `{"matched": true, "state"}`, or 408 when it timed out |
| `POST /api/key {"name", "action", "ms"}` | a key: `action` `press` (default; held `ms`, default 100), `down` or `up` | `{"ok": true}` |
| `POST /api/touch {"x", "y", "action", "ms"}` | the touchscreen (T48S): `tap` (default), `down`, `move` or `up`, at a point in screen pixels | `{"ok": true}` |
| `POST /api/hook {"off"}` | lifts (`true`) or replaces the handset | `{"ok": true}` |
| `POST /api/boot {"profile", "timeout"}` | boots a profile (default: the current one) and waits for its first screen | the status, 200, or 504 if it was not up in time |
| `POST /api/power-off` | | the status |
| `GET /api/profiles` | | `profiles` (`id`, `name`, `model`, `image`), `current` |
| `GET /api/images` | | `images` (`name`, `ref`, `desc`, `built`, `size`, `builtin`), `current` |
| `GET /api/log?n=100` | | the last `n` log lines (`src`, `line`) |

With the phone off, the requests that need it answer 409.

**Keys**, as the firmware names them: `0`-`9`, `star`, `hash`, `up`, `down`, `left`, `right`, `ok`, `x`, `volup`, `voldown`, `speaker`, `mute`, `headset`, `message`, `hold`, `redial`, `transfer`, and on the T46S `soft1`-`soft4`. Hold `x` (`"ms": 1500`) for Home.

**The state** is what the shell reports: `screen` (`idle`, `launcher`, `app`, `call`, `message`, `history`, `settings`, `contacts`, `keys`), `phone` (`idle`, `dial`, `outgoing`, `incoming`, `incall`, `ended`), `peer` and `name` (the other party), `hook` (`on`, `off`), `audio_route`, `mute`, `app`, `sip` and `reg`, `backlight` and `backlight_level`, `theme`, and the lamps (`lamp_message`, `lamp_speaker`, `lamp_headset`, `lamp_mute`). `GET /api/status` shows the full set for the running firmware.

## Examples

```sh
E=http://localhost:8048
post() { curl -s -X POST -H 'Content-Type: application/json' -d "$2" "$E$1"; }

post /api/boot '{"profile":"t48s"}'
post /api/touch '{"x":115,"y":428}'                # Apps, on the T48S's idle screen
curl -s "$E/api/wait?screen=launcher&timeout=5000"
curl -s "$E/api/screenshot.png" -o launcher.png
post /api/key '{"name":"x"}'                        # back
post /api/hook '{"off":true}'                       # lift the handset: dial tone
curl -s "$E/api/status" | python3 -m json.tool
```

The T46S has no touchscreen: use its soft keys, `post /api/key '{"name":"soft1"}'` for Apps.
