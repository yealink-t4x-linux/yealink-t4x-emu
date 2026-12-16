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
- **Profiles:** the picker in the header boots a profile, which is one phone: a name, a model and the image it boots, with its own data. The first start makes one T48S and one T46S. The **Profiles** card makes them; **Edit** renames one, changes its image, and has **Duplicate** (a new profile with a copy of its data), **Export** (a `.tar.gz` of its name, model, image and data), **Reset data** (start it as a new phone) and **Delete**. **Import…** makes a profile from an export; if its image isn't built here it boots the current one until you pick another.
  - T48S: 7-inch 800×480 touchscreen; no line or soft keys.
  - T46S: 4.3-inch 480×272 screen without touch; five line keys each side and four soft keys under it (`F1`–`F4`). The firmware doesn't use the line keys yet.
- **The T48S's screen is a touchscreen.** Click and drag on it.
- **The faceplate keys** work with the mouse or the keyboard. Digits, `*` and `#`; the arrows; `Enter` for OK; `Esc` for X (hold it for Home); `Space` lifts or replaces the handset; `S` speaker, `M` mute, `E` headset, `V` message, `O` hold, `R` redial, `T` transfer; `+` and `-` for volume.
- **Click the handset** to lift it (dial tone, handset route) or put it back.
- **Screenshot** in the header saves the screen as a PNG at the phone's own size (800×480 or 480×272), pixel for pixel, named after the profile and the time: the pictures CONTRIBUTING asks for.
- **From a program:** an HTTP API under `/api/` (keys, touch, the handset, boot, making and deleting profiles, the state, waiting for a screen, and screenshots as PNG) and the page's WebSocket: [docs/api.md](docs/api.md).
- **Log** in the header opens the log of the phone's programs and image builds, with **Copy** to put it all on the clipboard. It opens by itself when a build starts.

**Where things are kept:** `state/` in this folder (git ignores it). It holds the built images and each phone's data, and lasts through restarts, rebuilds and `docker compose down`. Each profile's data is `state/data/PROFILE`; the list of profiles is `state/profiles.json`. To start a phone afresh, make a new profile, or Power off and delete its folder. `T48_EMU_STATE=/some/folder` keeps them elsewhere.

Other checkouts, ports or folders: copy [.env.example](.env.example) to `.env` and change it (git ignores `.env`), or set the same names on the command line: `T48_FW=/path/to/yealink-t48s T48_APPS=/path/to/apps T48_EMU_PORT=9000 T48_EMU_WEB_PORT=9001 docker compose up`.

**Only this machine's page can drive it.** The bridge refuses WebSocket connections from other web pages (any site can otherwise reach `localhost` from a browser tab) and requests that don't name this machine as their host. To reach it under another name, list it: `T48_EMU_HOSTS=myhost.local`.

### Without the checkouts: the published container

The container on ghcr.io has the firmware's newest build compiled in, and builds others from GitHub:

```
docker run --init --tmpfs /run/t48-emu -p 127.0.0.1:8048:8048 -p 127.0.0.1:8049:80 \
    -v "$PWD/state:/var/lib/t48-emu" ghcr.io/OWNER/yealink-t48s-emu:stable
```

`:testing` follows `main`. Tags, releases and CI: [docs/releasing.md](docs/releasing.md).

## The phone's own web setup page

The firmware's web setup page (`t48-web`, [docs/web.md](../yealink-t48s/docs/web.md)) runs in the emulator as it does on the phone:

1. On the emulated phone: **Settings, Access, Web setup**, then **Turn on**.
2. The emulator page's Phone card shows **Web setup: Open**. It opens **http://localhost:8049/**, the phone's port 80 published on this machine.
3. **Show code** in that page. The six digits appear on the emulated phone's screen; type them in and the browser is paired.

The phone's own screens show its address inside the container (such as `http://172.18.0.2/`). A browser on a Mac or Windows host can't reach that address; use the 8049 link. On the phone, `t48-apply` and runit start `t48-web`. Here the bridge watches the `web=on` setting and starts it, and it stops by itself when turned off. HTTPS isn't published yet (see below).

## Calls

Each image has baresip with the firmware's own modules, started as on the phone by the firmware's `t48-sip` from the profile's SIP accounts, its call audio through the emulator's audio service, so the call is heard in the browser and the microphone is sent.

1. On the emulated phone, **Settings, Accounts**: an account with your provider or PBX (user, password, domain), as on a real phone. Or the web setup page.
2. Saving it restarts baresip with the account, as `t48-apply` does on the phone; the status bar shows it registered.
3. Lift the handset or press Speaker, dial, and **#** to send.

The container reaches the network through Docker's NAT, as a phone behind a router does. Building baresip (with OpenSSL, libre and opus, by the firmware's `sip/build.sh`) takes a few minutes the first time; it is kept in `state/cache/` by the hash of the firmware's `sip/` folder, so only a change there builds it again. An image whose source has no `sip/` boots without calls.

## Images: what the phone boots

An image is one build of the firmware: `t48-shell`, `t48-audiod`, libt48, and the apps (libt48's examples and every app in the apps repo, built for this machine).

- **Images** on the page lists the builds with their size (the total is beside the heading) and which profiles use each, with **Rebuild** (a phone running that image restarts on the new build) and **Delete** (only for an image no profile uses). **Delete unused** clears every image no profile boots. A profile picks its image when you make or edit it. **Power off** stops the phone.
- **Build an image** builds from:
  - the firmware's **releases and branches on GitHub**, downloaded as GitHub's source archive (`github:REF`), with the apps' `main` when no apps checkout is mounted;
  - with a checkout mounted, its **working copy** (uncommitted changes included) or any of its branches and tags, read with `git archive` (no network; the checkout is never written to).

  A build takes about half a minute on a recent machine. The log shows it.
- **One image is built in**: the container is made with the firmware's newest build (`system-latest`, its testing channel) already compiled, so it boots at once with nothing mounted. It can't be deleted; Rebuild makes your own copy of it, which takes its place.
- **Each profile keeps its own data**: settings, history, installed apps and app files. As on a real phone, changing a profile's image keeps its data. To try an image on clean data, make a new profile for it. A new profile starts at brightness 10. A profile keeps its model; make another for the other model.
- **Boot it on this profile when built**, under Build an image, points the running profile at the new image and boots it.
- **Older builds boot too.** The bridge passes only the options that build's `t48-sim --help` lists. A ref older than the simulator hooks this uses (`shell_state()`, the `be_sim` backend slot, `hw_null_new()`) will fail to build, and the log says why.
- **Some apps are built with extra options** from `scripts/apps/APP.mk`, added to the app's own Makefile. UberSDR's PC build leaves out TLS, so `scripts/apps/ubersdr.mk` builds it with mbedTLS, as on the phone: it can then read the public receiver list (`https://`) and reach receivers over `wss://`.
- **The cameras app is left out**, because its build downloads and compiles FFmpeg. To include it: `APPS_SKIP= scripts/build-image.sh NAME [REF]` inside the container.

From a shell: `docker compose exec emu scripts/build-image.sh NAME [REF | github:REF]`.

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
| [native/be_web.c](native/be_web.c) | the shell's `be_sim` backend (the original is compiled in as `be_sim_script`) | Sends changed parts of the 800×480 screen, at most 60 a second, and the lamps, backlight, call and route state from `shell_state()`. Takes keys, touches and the hook switch. With `--script` or `--shot` it hands everything to the original simulator, so the firmware's own tests still run against this build. |
| [native/hw_web.c](native/hw_web.c) | the audio service's `hw_null_new()` (the original is kept as `hw_null_new_orig`) | `--mic web:PATH` selects it. Carries 16 kHz mono 16-bit sound both ways over a socket, clocked by a 20 ms timer like the null backend, with a buffer that soaks up the browser's clock drift. |
| [native/Makefile](native/Makefile) | | Builds libt48, the shell and the audio service from any firmware tree into an output folder. |
| [scripts/build-image.sh](scripts/build-image.sh) | | Builds one image from the working copy or a git ref: the shell, audio service, `t48-web` and the apps (using the firmware's `sdk/app.mk`). |
| [scripts/apps/](scripts/apps) | | Extra build options for an app, added to its own Makefile (UberSDR: TLS). |
| [scripts/apply.sh](scripts/apply.sh) | the phone's `t48-apply` | Run by the shell and `t48-web` when settings change. Here there is nothing to restart, so it only logs. |
| [bridge/](bridge) | | HTTP and WebSocket server, process supervisor and image builds. |
| [web/](web) | | The page: [app.js](web/app.js), and [audio-worklet.js](web/audio-worklet.js) (jitter buffer, resampling, microphone at 16 kHz). |
| [web/models/](web/models) | | One drawing for each model, with named layers for the screen, keys, lamps and handset. [Its README](web/models/README.md) says how to redraw one. |
| [tools/layer-faceplate.py](tools/layer-faceplate.py) | | Adds those layers to a drawing. |

Screen parts are sent raw from the shell, deflated by the bridge, and inflated by the browser (`DecompressionStream`). Sound is plain PCM. With the Demo app running full-screen animation, sound and lamps, the container uses about 30% of one core.

**Echo.** The firmware only cuts echo on the speakerphone, by voice switching. The page turns on the browser's own echo cancellation for the microphone as well, because speakers and microphone share a room. Headphones avoid the question.

## Developing

`web/`, `native/`, `scripts/` and `bridge/` are mounted into the container:

- **Page changes** (`web/`) show on reload.
- **Backend changes** (`native/`) take effect when you Rebuild an image.
- **Bridge changes** (`bridge/`) take effect after `docker compose restart`.

Changes to the firmware itself: Rebuild the working-copy image from the page.

## Not done yet

- **Two phones at once**, with a registrar in the compose file so they can call each other (held: [NOTES.md](NOTES.md)).
- **Calls in from outside** need the SIP and RTP ports reachable; only outgoing calls, and incoming ones through the registration, work from behind Docker's NAT.
- **HTTPS for the web setup page.** Port 443 isn't published, and the page's redirect to HTTPS would go to port 443 on this machine rather than a published port. Plain HTTP works.
- **SSH** (Settings, Access, SSH): `dropbear` and `t48-access` aren't in the container.
- **Sharing beyond localhost.** The port is bound to 127.0.0.1. Serving it to others needs HTTPS for the microphone, and some thought about who may build and boot images.

## Licence

AGPL-3.0-or-later ([LICENSE](LICENSE)), as the firmware it builds on. Not affiliated with or endorsed by Yealink; see [NOTICE.md](NOTICE.md). Contributions: [CONTRIBUTING.md](CONTRIBUTING.md).
