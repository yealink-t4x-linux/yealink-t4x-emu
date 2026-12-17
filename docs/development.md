# Developing the emulator

How it is put together, how to change it, and what is missing. [CONTRIBUTING.md](../CONTRIBUTING.md) says what a pull request needs; [api.md](api.md) is the bridge's API; [releasing.md](releasing.md) is CI and the published container.

## How it works

```
 Browser                                     container (Linux)
 ┌───────────────────────────┐  WebSocket   ┌──────────────────────────────────────────┐
 │ models/MODEL.svg + canvas │◄────────────►│ bridge/server.js (Node, no dependencies) │
 │ keys, touch, handset      │  JSON input  │   serves web/, supervises the phone,     │
 │ lamps, backlight          │  screen parts│   downloads images                       │
 │ AudioWorklet ◄── 16 kHz ──│  PCM in/out  │      │ screen.sock          │ audio.sock   │
 │ getUserMedia ─────────────│              │ t48-shell (be_web.c)    t48-audiod (hw_web.c)│
 └───────────────────────────┘              │      └── apps (socket + shared memory) ─┘  │
                                            └──────────────────────────────────────────┘
```

The emulator runs the firmware's own programs, built for a PC by the firmware itself: an **emulator image** ([its docs/emu-protocol.md](https://github.com/yealink-t4x-linux/yealink-t4x-linux/blob/main/docs/emu-protocol.md)). The firmware's shell and audio service each have a backend for the emulator (`t48-sim --emu`, `t48-audiod --backend web:`), and the bridge talks to them over two Unix sockets. Nothing here is compiled.

| File | Does |
|---|---|
| [scripts/get-image.sh](../scripts/get-image.sh) | Downloads one image from the firmware's releases, checks it against the release's checksum and its emulator level, and puts it in place. The Dockerfile uses it for the built-in image. |
| [scripts/app-build.sh](../scripts/app-build.sh) | The firmware's install hook (`T48_HOST_BUILD`): maps an official feed to its branch of the apps repository, fetches the app's source at the branch's head and compiles it against the image's `sdk/`, caching the result by app, commit and image. |
| [scripts/emu-levels](../scripts/emu-levels) | The range of emulator levels this emulator boots. Raise the top when the bridge learns what a new level added. |
| [scripts/apply.sh](../scripts/apply.sh) | Stands in for the phone's `t48-apply`, run by the shell and `t48-web` when settings change. Here there is nothing to restart, so it only logs. |
| [bridge/](../bridge) | HTTP and WebSocket server, process supervisor and image downloads. It starts each program as the protocol says. |
| [web/](../web) | The page: [app.js](../web/app.js), and [audio-worklet.js](../web/audio-worklet.js) (jitter buffer, resampling, microphone at 16 kHz). |
| [web/models/](../web/models) | One drawing for each model, with named layers for the screen, keys, lamps and handset. [Its README](../web/models/README.md) says how to redraw one. |
| [tools/layer-faceplate.py](../tools/layer-faceplate.py) | Adds those layers to a drawing. |

Screen parts are sent raw from the shell, deflated by the bridge, and inflated by the browser (`DecompressionStream`). Sound is plain PCM. With the Demo app running full-screen animation, sound and lamps, the container uses about 30% of one core.

**Echo.** The firmware only cuts echo on the speakerphone, by voice switching. The page turns on the browser's own echo cancellation for the microphone as well, because speakers and microphone share a room. Headphones avoid the question.

## Developing

`web/`, `scripts/` and `bridge/` are mounted into the container:

- **Page changes** (`web/`) show on reload.
- **Bridge changes** (`bridge/`) take effect after `docker compose restart`.

Changes to the firmware itself: in the firmware checkout, `emu/build.sh ../yealink-t4x-emu/state/images/NAME`, then boot NAME (or **Reboot** if it is running). A change the emulator needs to see, such as a new key or a new field of the phone's state, goes in the firmware's `be_web.c`; if it changes the protocol, with a new emulator level there and here in `scripts/emu-levels`.

The test: with the emulator running, `EMU_CONTAINER=yealink-t4x-emu-emu-1 node tests/e2e.mjs` ([tests/e2e.mjs](../tests/e2e.mjs)). To try a firmware image before its release is published, serve it as a release from a folder (`TAG/t48s-emu-linux-ARCH.tar.gz` and its `.sha256`) and point `T48_FW_DOWNLOAD` at it, as a build argument for the built-in image or in the container's environment for **Get**.

## Not done yet

- **Two phones at once**, with a registrar in the compose file so they can call each other (held: [NOTES.md](../NOTES.md)).
- **Calls in from outside** need the SIP and RTP ports reachable; only outgoing calls, and incoming ones through the registration, work from behind Docker's NAT.
- **HTTPS for the web setup page.** Port 443 isn't published, and the page's redirect to HTTPS would go to port 443 on this machine rather than a published port. Plain HTTP works.
- **SSH** (Settings, Access, SSH): `dropbear` and `t48-access` aren't in the container.
- **Sharing beyond localhost.** The port is bound to 127.0.0.1. Serving it to others needs HTTPS for the microphone, and some thought about who may download and boot images.
