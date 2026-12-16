# Using the emulator

Everything the page does. The [README](../README.md) has the quick start.

## Starting it

**The published container** has the firmware's newest build (`system-latest`) compiled in and builds others from GitHub, so it needs nothing else. `:stable` is the latest release and `:testing` follows `main` ([releasing.md](releasing.md)).

**From source**, with the checkouts beside this one:

```
yealink/
  yealink-t48s/          firmware (read-only to the emulator)
  yealink-t48s-apps/     apps (read-only to the emulator)
  yealink-t48s-emu/      this
```

`docker compose up --build` in `yealink-t48s-emu`. The first start builds an image from the firmware's working copy, which takes about a minute, then boots it. Needs Docker (Docker Desktop on macOS or Windows).

## The page

- **Click Turn on sound.** Browsers play nothing until the page is clicked. Microphone then turns on your microphone. Browsers only allow it on `localhost` or HTTPS.
- **Profiles:** the picker in the header boots a profile, which is one phone: a name, a model and the image it boots, with its own data. The first start makes one T48S and one T46S. The **Profiles** card makes them; **Edit** renames one, changes its image, and has **Duplicate** (a new profile with a copy of its data), **Export** (a `.tar.gz` of its name, model, image and data), **Reset data** (start it as a new phone) and **Delete**. **Import…** makes a profile from an export; if its image isn't built here it boots the current one until you pick another.
  - T48S: 7-inch 800×480 touchscreen; no line or soft keys.
  - T46S: 4.3-inch 480×272 screen without touch; five line keys each side and four soft keys under it (`F1`–`F4`). The firmware doesn't use the line keys yet.
- **The T48S's screen is a touchscreen.** Click and drag on it.
- **The faceplate keys** work with the mouse or the keyboard. Digits, `*` and `#`; the arrows; `Enter` for OK; `Esc` for X (hold it for Home); `Space` lifts or replaces the handset; `S` speaker, `M` mute, `E` headset, `V` message, `O` hold, `R` redial, `T` transfer; `+` and `-` for volume.
- **Click the handset** to lift it (dial tone, handset route) or put it back.
- **Screenshot** in the header saves the screen as a PNG at the phone's own size (800×480 or 480×272), pixel for pixel, named after the profile and the time: the pictures CONTRIBUTING asks for.
- **From a program:** an HTTP API under `/api/` (keys, touch, the handset, boot, making and deleting profiles, the state, waiting for a screen, and screenshots as PNG) and the page's WebSocket: [api.md](api.md).
- **Log** in the header opens the log of the phone's programs and image builds, with **Copy** to put it all on the clipboard. It opens by itself when a build starts.

## Where things are kept, and settings

`state/` in the emulator's folder (git ignores it). It holds the built images and each phone's data, and lasts through restarts, rebuilds and `docker compose down`. Each profile's data is `state/data/PROFILE`; the list of profiles is `state/profiles.json`. To start a phone afresh, make a new profile, or Power off and delete its folder. `T48_EMU_STATE=/some/folder` keeps them elsewhere.

Other checkouts, ports or folders: copy [.env.example](../.env.example) to `.env` and change it (git ignores `.env`), or set the same names on the command line: `T48_FW=/path/to/yealink-t48s T48_APPS=/path/to/apps T48_EMU_PORT=9000 T48_EMU_WEB_PORT=9001 docker compose up`.

**Only this machine's page can drive it.** The bridge refuses WebSocket connections from other web pages (any site can otherwise reach `localhost` from a browser tab) and requests that don't name this machine as their host. To reach it under another name, list it: `T48_EMU_HOSTS=myhost.local`.

## The phone's own web setup page

The firmware's web setup page (`t48-web`, [its docs](https://github.com/M0LTE/yealink-t48s/blob/main/docs/web.md)) runs in the emulator as it does on the phone:

1. On the emulated phone: **Settings, Access, Web setup**, then **Turn on**.
2. The emulator page's Phone card shows **Web setup: Open**. It opens **http://localhost:8049/**, the phone's port 80 published on this machine.
3. **Show code** in that page. The six digits appear on the emulated phone's screen; type them in and the browser is paired.

The phone's own screens show its address inside the container (such as `http://172.18.0.2/`). A browser on a Mac or Windows host can't reach that address; use the 8049 link. On the phone, `t48-apply` and runit start `t48-web`. Here the bridge watches the `web=on` setting and starts it, and it stops by itself when turned off. HTTPS isn't published yet ([development.md](development.md#not-done-yet)).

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
