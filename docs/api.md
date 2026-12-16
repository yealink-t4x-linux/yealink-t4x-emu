# Driving the emulator from a program

Two ways in, both on the emulator's port (8048):

- **HTTP**, under `/api/`: simplest for scripts, tests and AI agents. Below.
- **The WebSocket** at `/ws` that the page uses: everything the page can do, with the screen as it changes and the sound. [Below](#the-websocket); [tests/e2e.mjs](../tests/e2e.mjs) uses it with Node alone.

Only this machine may connect: requests must name `localhost`, `127.0.0.1` or `[::1]` as their host (or one listed in `T48_EMU_HOSTS`). A POST must send JSON (`Content-Type: application/json`), and a browser page may only send one from the emulator's own page, so another site can't drive it.

## HTTP

| Request | Does | Answer |
|---|---|---|
| `GET /api/status` | | `status`, `profile`, `image`, `model`, `getting`, `screen` (`w`, `h`, `touch`), `state` (below) |
| `GET /api/screenshot.png` | | the screen as a PNG at its own size, 800x480 or 480x272, as the phone drew it |
| `GET /api/wait?KEY=VALUE&timeout=MS` | waits until every `KEY` of the state has that value (at most 60 s; default 10 s) | 200 `{"matched": true, "state"}`, or 408 when it timed out |
| `POST /api/key {"name", "action", "ms"}` | a key: `action` `press` (default; held `ms`, default 100), `down` or `up` | `{"ok": true}` |
| `POST /api/touch {"x", "y", "action", "ms"}` | the touchscreen (T48S): `tap` (default), `down`, `move` or `up`, at a point in screen pixels | `{"ok": true}` |
| `POST /api/hook {"off"}` | lifts (`true`) or replaces the handset | `{"ok": true}` |
| `POST /api/boot {"profile", "timeout"}` | boots a profile (default: the current one) and waits for its first screen | the status, 200, or 504 if it was not up in time |
| `POST /api/power-off` | | the status |
| `GET /api/profiles` | | `profiles` (`id`, `name`, `model`, `image`), `current` |
| `POST /api/profiles {"name", "model", "image", "boot"}` | makes a profile: a new phone with no data. `model` is `t48s` or `t46s`; `image` defaults to the running one (else the default); `boot: true` boots it | 201 `{"profile"}`, with its `id` |
| `GET /api/profiles/ID` | | `profile`, and `running` |
| `POST /api/profiles/ID {"name", "image"}` | renames it or moves it to another image (either may be left out); a running phone reboots on the new image | `{"profile"}` |
| `POST /api/profiles/ID/copy` | a copy, data and all, named "NAME copy" | 201 `{"profile"}` |
| `POST /api/profiles/ID/reset` | wipes its data (settings, history, apps), so it starts as a new phone | `{"profile"}`, or 409 while it runs |
| `DELETE /api/profiles/ID` | deletes it and its data | `{"profile"}`, or 409 while it runs: power it off first |
| `GET /api/images` | | `images` (below), `current` |
| `GET /api/releases` | | `releases` (`tag`, `label`, `date`): the firmware's releases with an emulator image for this machine, newest first |
| `POST /api/images {"tag", "name"}` | downloads the firmware release `tag` as the image `name` (default: the tag), checks it and waits | `{"image"}`, 409 while another download runs, or 502 with the reason in the log |
| `POST /api/apps {"id"}` | installs the app `id` from the running phone's feeds, compiled for the PC from the official apps repository, and waits | `{"ok", "id", "line"}` (`line`: the installer's last line), or 502 with the reason in `error`; 409 with the phone off |
| `DELETE /api/apps/ID` | removes the app from the running phone | `{"ok", "id"}`, 404 if it isn't installed, 409 with the phone off |
| `GET /api/log?n=100` | | the last `n` log lines (`src`, `line`) |
| `GET /profiles/ID/export` | | the profile as a `.tar.gz`: `profile.json` (name, model, image) and `data/` |
| `POST /profiles/import` | makes a new profile from an export (the body is the `.tar.gz`, any content type) | `{"ok": true, "id", "note"}`; `note` says when its image isn't here, or doesn't boot here, and another was given |

**An image** is the firmware's `info.json` (`version`, `commit`, `built`, `arch`, `base`, `emu`: its emulator level, `api`: its app API level) and the emulator's view of it: `name`, `tag` (the release it was downloaded from; empty when built here), `builtin`, `local` (built in a firmware checkout), `ok` (it boots here), `why` (if not, why not), `desc` and `size`.

With the phone off, the requests that need it answer 409. A profile that isn't there answers 404; a bad request answers 400 with `error` saying why. `DELETE` has the same checks as a POST except that it needs no body.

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

A phone of its own for a test, thrown away afterwards:

```sh
id=$(post /api/profiles '{"name":"Test","model":"t46s"}' | python3 -c 'import json,sys; print(json.load(sys.stdin)["profile"]["id"])')
post /api/boot "{\"profile\":\"$id\"}"
# ... the test ...
post /api/power-off '{}'
curl -s -X DELETE "$E/api/profiles/$id"
```

The T46S has no touchscreen: use its soft keys, `post /api/key '{"name":"soft1"}'` for Apps.

## The WebSocket

`ws://localhost:8048/ws`, the connection the page itself uses. Text frames are JSON objects with a `t` saying what they are; binary frames carry the screen and the sound. On connecting, the bridge sends `status`, `profiles`, `images`, `logs` and `web`, and, when the phone is running, `hello` and `state` followed by the whole screen.

### From the bridge

| `t` | Fields | When |
|---|---|---|
| `status` | `status` (`running`, `stopping`, `stopped`), `detail`, `profile`, `image`, `model`, `getting` (an image name or null) | on connecting, and whenever any of it changes |
| `hello` | `w`, `h`, `touch`, `softkeys`, `model`, `emu` | when a phone has booted: the screen's size and what the model has |
| `state` | `state`: the phone's state, as in [HTTP](#http) | when it changes (the shell is asked every 50 ms) |
| `profiles` | `profiles` (`id`, `name`, `model`, `image`), `current` | on connecting, and when they change |
| `images` | `images` (as in [HTTP](#http)), `current` | on connecting, after downloads and deletes, and when asked |
| `releases` | `releases` (`tag`, `label`, `date`) | when asked: what can be downloaded |
| `web` | `running`, `port`, `phoneUrl`, `available` | the phone's web setup page, when it changes |
| `log` | `src` (`shell`, `audiod`, `sip`, `web`, `get`, `emu`), `line` | each line from the phone's programs, downloads and the bridge |
| `logs` | `lines`: the last 400 `log`s | on connecting |
| `error` | `text` | something asked for could not be done |

| Binary, first byte | Then | |
|---|---|---|
| `1` | `x`, `y`, `w`, `h` (u16 little-endian), then raw DEFLATE of `w*h` pixels, each u32 little-endian `0x00RRGGBB` | a changed part of the screen, in the order the phone drew them. Apply them to a `w*h` buffer from `hello` to have the screen. |
| `2` | 16 kHz mono signed 16-bit little-endian samples | the loudspeaker, only after `{"t":"audio","on":true}`, about every 20 ms |

### To the bridge

| `t` | Fields | Does |
|---|---|---|
| `key` | `name`, `down` (true or false) | a key down or up; names as in [HTTP](#http). Send both. |
| `touch` | `s` (1 down, 2 move, 0 up), `x`, `y` | the touchscreen, in screen pixels (T48S) |
| `hook` | `off` | lifts (`true`) or replaces the handset |
| `refresh` | | sends the whole screen again |
| `audio` | `on` | starts or stops the loudspeaker's binary frames to this connection |
| `boot` | `profile` | boots a profile |
| `stop` | | powers the phone off |
| `profiles`, `images`, `releases` | | asks for that message |
| `profile` | `name`, `image`, and `model` and `boot` for a new one, or `id` to change one | makes or changes a profile |
| `profile-copy`, `profile-reset`, `profile-delete` | `id` | Duplicate, Reset data, Delete |
| `get` | `tag`, `name` (default: the tag), `boot` (a profile id to boot on it after, or null) | downloads an image; progress comes as `log` lines with `src` `get` |
| `reboot` | | boots the running profile again: after rebuilding a local image |
| `delete` | `name` | deletes an image no profile uses |
| `delete-unused` | | deletes every image no profile uses |

| Binary, first byte | Then | |
|---|---|---|
| `3` | 16 kHz mono signed 16-bit little-endian samples | the microphone, in 20 ms frames (320 samples) |

### Example

Node 22 or later, nothing to install: boots the T46S, opens the launcher with its first soft key and saves the screen.

```js
// node example.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';
import png from './bridge/png.js';   // in this repository

const ws = new WebSocket('ws://localhost:8048/ws');
ws.binaryType = 'arraybuffer';
let hello, screen, state = {};
const send = (o) => ws.send(JSON.stringify(o));
const until = (test) => new Promise((r) => { const t = setInterval(() => test() && (clearInterval(t), r()), 50); });

ws.onmessage = (e) => {
  if (typeof e.data === 'string') {
    const m = JSON.parse(e.data);
    if (m.t === 'hello') { hello = m; screen = Buffer.alloc(m.w * m.h * 4); }
    if (m.t === 'state') state = m.state;
    return;
  }
  const b = Buffer.from(e.data);
  if (b[0] !== 1 || !screen) return;
  const x = b.readUInt16LE(1), y = b.readUInt16LE(3), w = b.readUInt16LE(5), h = b.readUInt16LE(7);
  const px = zlib.inflateRawSync(b.subarray(9));
  for (let r = 0; r < h; r++) px.copy(screen, ((y + r) * hello.w + x) * 4, r * w * 4, (r + 1) * w * 4);
};
await new Promise((r) => (ws.onopen = r));

send({ t: 'boot', profile: 't46s' });
await until(() => hello?.model === 't46s' && state.screen === 'idle');
send({ t: 'key', name: 'soft1', down: true });
send({ t: 'key', name: 'soft1', down: false });
await until(() => state.screen === 'launcher');
await new Promise((r) => setTimeout(r, 300));   // the last parts of the screen
fs.writeFileSync('launcher.png', png.screenPNG(screen, hello.w, hello.h));
process.exit(0);
```

For a picture alone, `GET /api/screenshot.png` is simpler; the WebSocket is for following the screen as it changes, the sound, or the microphone.

