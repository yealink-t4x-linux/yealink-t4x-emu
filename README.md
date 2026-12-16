# yealink-t48s-emu

A browser emulator for the open firmware for the Yealink SIP-T48S ([yealink-t48s](../yealink-t48s)). It shows the phone's screen, keys, lamps and handset in a web page, plays its sound and takes your microphone. It runs the firmware's real shell, apps and audio service, built for this machine, so what you see is what the phone runs. From the page you can pick which firmware build to boot, or build a new one from any branch or tag.

It does not run Yealink's own firmware, and it does not emulate the phone's ARM chip. It runs the firmware's user-facing programs with their hardware swapped for the browser.

## Start

Needs Docker (Docker Desktop on macOS or Windows). The firmware and apps checkouts sit beside this folder:

```
yealink/
  yealink-t48s/          firmware (read-only to the emulator)
  yealink-t48s-apps/     apps (read-only to the emulator)
  yealink-t48s-emu/      this
```

```
cd yealink-t48s-emu
docker compose up --build
```

Open **http://localhost:8048/**. The first start builds an image from the firmware working copy, which takes about a minute, then boots it.

- **Click Turn on sound.** Browsers play nothing until the page is clicked. Microphone then turns on your microphone. Browsers only allow it on `localhost` or HTTPS.
- **The screen is the touchscreen.** Click and drag on it.
- **The faceplate keys** work with the mouse or the keyboard. Digits, `*` and `#`; the arrows; `Enter` for OK; `Esc` for X (hold it for Home); `Space` lifts or replaces the handset; `S` speaker, `M` mute, `E` headset, `V` message, `O` hold, `R` redial, `T` transfer; `+` and `-` for volume.
- **Click the handset** to lift it (dial tone, handset route) or put it back.

Other checkouts, or another port: `T48_FW=/path/to/yealink-t48s T48_APPS=/path/to/apps T48_EMU_PORT=9000 docker compose up`.

## Images: what the phone boots

An image is one build of the firmware: `t48-shell`, `t48-audiod`, libt48, and the apps (libt48's examples and every app in the apps repo, built for this machine).

- **Images** on the page lists the builds with **Boot**, **Rebuild** and **Delete**. The picker at the top boots one, and **Power off** stops the phone.
- **Build an image** builds from the working copy (uncommitted changes included) or from any branch, tag or remote branch of the firmware checkout, read with `git archive`. Nothing is fetched from the network and the checkout is never written to. The log shows the build.
- **Each image keeps its own settings**, history and installed apps under `/var/lib/t48-emu/data/IMAGE`, so an older build never reads a newer one's files.
- **Older builds boot too.** The bridge passes only the options that build's `t48-sim --help` lists. A ref older than the simulator hooks this uses (`shell_state()`, the `be_sim` backend slot, `hw_null_new()`) will fail to build, and the log says why.
- **The cameras app is left out**, because its build downloads and compiles FFmpeg. To include it: `APPS_SKIP= scripts/build-image.sh NAME [REF]` inside the container.

From a shell: `docker compose exec emu scripts/build-image.sh NAME [REF]`.

## How it works

```
 Browser                                     container (Linux)
 ┌───────────────────────────┐  WebSocket   ┌──────────────────────────────────────────┐
 │ faceplate.svg + <canvas>  │◄────────────►│ bridge/server.js (Node, no dependencies) │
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
| [native/be_web.c](native/be_web.c) | the shell's `be_sim` backend (the original is compiled in as `be_sim_script`) | Sends changed parts of the 800×480 screen, at most 60 a second, and the lamps, backlight, call and route state from `shell_state()`. Takes keys, touches and the hook switch. With `--script` or `--shot` it hands everything to the original simulator, so the firmware's own tests still run against this build. |
| [native/hw_web.c](native/hw_web.c) | the audio service's `hw_null_new()` (the original is kept as `hw_null_new_orig`) | `--mic web:PATH` selects it. Carries 16 kHz mono 16-bit sound both ways over a socket, clocked by a 20 ms timer like the null backend, with a buffer that soaks up the browser's clock drift. |
| [native/Makefile](native/Makefile) | | Builds libt48, the shell and the audio service from any firmware tree into an output folder. |
| [scripts/build-image.sh](scripts/build-image.sh) | | Builds one image from the working copy or a git ref, apps included (using the firmware's `sdk/app.mk`). |
| [bridge/](bridge) | | HTTP and WebSocket server, process supervisor and image builds. |
| [web/](web) | | The page: [faceplate.svg](web/faceplate.svg) (an original drawing), [app.js](web/app.js), and [audio-worklet.js](web/audio-worklet.js) (jitter buffer, resampling, microphone at 16 kHz). |

Screen parts are sent raw from the shell, deflated by the bridge, and inflated by the browser (`DecompressionStream`). Sound is plain PCM. With the Demo app running full-screen animation, sound and lamps, the container uses about 30% of one core.

**Echo.** The firmware only cuts echo on the speakerphone, by voice switching. The page turns on the browser's own echo cancellation for the microphone as well, because speakers and microphone share a room. Headphones avoid the question.

## Developing

`web/`, `native/`, `scripts/` and `bridge/` are mounted into the container:

- **Page changes** (`web/`) show on reload.
- **Backend changes** (`native/`) take effect when you Rebuild an image.
- **Bridge changes** (`bridge/`) take effect after `docker compose restart`.

Changes to the firmware itself: Rebuild the working-copy image from the page.

## Not done yet

- **SIP calls.** baresip is not in the container yet, so the phone shows *No service*. The firmware's `sip/` already builds baresip with its `t48ctrl` and `t48audio` modules for a PC (`TARGET=host sip/build.sh`). The next step is to build it into each image and start it beside the shell with `--sip`. A Kamailio registrar in the compose file (`sip/test/kamailio.cfg`) would let two emulated phones call each other.
- **The T46S** (480×272, soft keys, no touch). The firmware's simulator supports it, but this backend and faceplate only do the T48S.
- **Sharing beyond localhost.** The port is bound to 127.0.0.1. Serving it to others needs HTTPS for the microphone, and some thought about who may build and boot images.

## Licence

AGPL-3.0-or-later, as the firmware it builds on. Not affiliated with or endorsed by Yealink. Yealink is a trademark of its owner.
