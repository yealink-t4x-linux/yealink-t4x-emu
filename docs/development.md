# Developing the emulator

How it is put together, how to change it, and what is missing. [CONTRIBUTING.md](../CONTRIBUTING.md) says what a pull request needs; [api.md](api.md) is the bridge's API; [releasing.md](releasing.md) is CI and the published container.

## How it works

```
 Browser                                     container (Linux)
 ┌───────────────────────────┐  WebSocket   ┌──────────────────────────────────────────┐
 │ models/MODEL.svg + canvas │◄────────────►│ bridge/server.js (Node, no dependencies) │
 │ keys, touch, handset      │  JSON input  │   serves web/, supervises the phone,     │
 │ lamps, backlight          │  screen parts│   builds images                          │
 │ AudioWorklet ◄── 16 kHz ──│  PCM in/out  │      │ screen.sock          │ audio.sock   │
 │ getUserMedia ─────────────│              │ t48-shell (be_web.c)    t48-audiod (hw_web.c)│
 └───────────────────────────┘              │      └── apps (socket + shared memory) ─┘  │
                                            └──────────────────────────────────────────┘
```

The firmware already hides its hardware behind two small interfaces. This project adds one backend to each, linked in at build time, and leaves the firmware's source untouched:

| File | Replaces | Does |
|---|---|---|
| [native/be_web.c](../native/be_web.c) | the shell's `be_sim` backend (the original is compiled in as `be_sim_script`) | Sends changed parts of the 800×480 screen, at most 60 a second, and the lamps, backlight, call and route state from `shell_state()`. Takes keys, touches and the hook switch. With `--script` or `--shot` it hands everything to the original simulator, so the firmware's own tests still run against this build. |
| [native/hw_web.c](../native/hw_web.c) | the audio service's `hw_null_new()` (the original is kept as `hw_null_new_orig`) | `--mic web:PATH` selects it. Carries 16 kHz mono 16-bit sound both ways over a socket, clocked by a 20 ms timer like the null backend, with a buffer that soaks up the browser's clock drift. |
| [native/Makefile](../native/Makefile) | | Builds libt48, the shell and the audio service from any firmware tree into an output folder. |
| [scripts/build-image.sh](../scripts/build-image.sh) | | Builds one image from the working copy or a git ref: the shell, audio service, `t48-web` and the apps (using the firmware's `sdk/app.mk`). |
| [scripts/apps/](../scripts/apps) | | Extra build options for an app, added to its own Makefile (UberSDR: TLS). |
| [scripts/apply.sh](../scripts/apply.sh) | the phone's `t48-apply` | Run by the shell and `t48-web` when settings change. Here there is nothing to restart, so it only logs. |
| [bridge/](../bridge) | | HTTP and WebSocket server, process supervisor and image builds. |
| [web/](../web) | | The page: [app.js](../web/app.js), and [audio-worklet.js](../web/audio-worklet.js) (jitter buffer, resampling, microphone at 16 kHz). |
| [web/models/](../web/models) | | One drawing for each model, with named layers for the screen, keys, lamps and handset. [Its README](../web/models/README.md) says how to redraw one. |
| [tools/layer-faceplate.py](../tools/layer-faceplate.py) | | Adds those layers to a drawing. |

Screen parts are sent raw from the shell, deflated by the bridge, and inflated by the browser (`DecompressionStream`). Sound is plain PCM. With the Demo app running full-screen animation, sound and lamps, the container uses about 30% of one core.

**Echo.** The firmware only cuts echo on the speakerphone, by voice switching. The page turns on the browser's own echo cancellation for the microphone as well, because speakers and microphone share a room. Headphones avoid the question.

## Developing

`web/`, `native/`, `scripts/` and `bridge/` are mounted into the container:

- **Page changes** (`web/`) show on reload.
- **Backend changes** (`native/`) take effect when you Rebuild an image.
- **Bridge changes** (`bridge/`) take effect after `docker compose restart`.

Changes to the firmware itself: Rebuild the working-copy image from the page.

The test: with the emulator running, `EMU_CONTAINER=yealink-t48s-emu-emu-1 node tests/e2e.mjs` ([tests/e2e.mjs](../tests/e2e.mjs)).

## Not done yet

- **Two phones at once**, with a registrar in the compose file so they can call each other (held: [NOTES.md](../NOTES.md)).
- **Calls in from outside** need the SIP and RTP ports reachable; only outgoing calls, and incoming ones through the registration, work from behind Docker's NAT.
- **HTTPS for the web setup page.** Port 443 isn't published, and the page's redirect to HTTPS would go to port 443 on this machine rather than a published port. Plain HTTP works.
- **SSH** (Settings, Access, SSH): `dropbear` and `t48-access` aren't in the container.
- **Sharing beyond localhost.** The port is bound to 127.0.0.1. Serving it to others needs HTTPS for the microphone, and some thought about who may build and boot images.
