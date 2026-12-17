# Using the emulator

Everything the page does. The [README](../README.md) has the quick start.

## Starting it

**The published container** has one firmware image built in, so it needs nothing else: `:testing` has the firmware's newest build of `main` (`system-latest`), and `:stable` the firmware release it was made with ([releasing.md](releasing.md)). Others are downloaded from the page.

**From source:** `docker compose up --build` in this folder. The container is made with the firmware's `system-latest` built in, downloaded once. Needs Docker (Docker Desktop on macOS or Windows).

## The page

- **Click Turn on sound.** Browsers play nothing until the page is clicked. Microphone then turns on your microphone. Browsers only allow it on `localhost` or HTTPS.
- **Profiles:** the picker in the header boots a profile, which is one phone: a name, a model and the image it boots, with its own data. The first start makes one T48S and one T46S. The **Profiles** card makes them; **Edit** renames one, changes its image, and has **Duplicate** (a new profile with a copy of its data), **Export** (a `.tar.gz` of its name, model, image and data), **Reset data** (start it as a new phone) and **Delete**. **Import…** makes a profile from an export; if its image isn't here it boots the current one until you pick another.
  - T48S: 7-inch 800×480 touchscreen; no line or soft keys.
  - T46S: 4.3-inch 480×272 screen without touch; five line keys each side and four soft keys under it (`F1`–`F4`). The firmware doesn't use the line keys yet.
- **The T48S's screen is a touchscreen.** Click and drag on it.
- **The faceplate keys** work with the mouse or the keyboard. Digits, `*` and `#`; the arrows; `Enter` for OK; `Esc` for X (hold it for Home); `Space` lifts or replaces the handset; `S` speaker, `M` mute, `E` headset, `V` message, `O` hold, `R` redial, `T` transfer; `+` and `-` for volume.
- **Click the handset** to lift it (dial tone, handset route) or put it back.
- **Screenshot** in the header saves the screen as a PNG at the phone's own size (800×480 or 480×272), pixel for pixel, named after the profile and the time: the pictures CONTRIBUTING asks for.
- **From a program:** an HTTP API under `/api/` (keys, touch, the handset, boot, making and deleting profiles, the state, waiting for a screen, and screenshots as PNG) and the page's WebSocket: [api.md](api.md).
- **Log** in the header opens the log of the phone's programs and image downloads, with **Copy** to put it all on the clipboard. It opens by itself when a download starts.

## Where things are kept, and settings

`state/` in the emulator's folder (git ignores it). It holds the downloaded images and each phone's data, and lasts through restarts, rebuilds and `docker compose down`. Each profile's data is `state/data/PROFILE`; the list of profiles is `state/profiles.json`. To start a phone afresh, make a new profile, or Power off and delete its folder. `T48_EMU_STATE=/some/folder` keeps them elsewhere.

Other ports or folders: copy [.env.example](../.env.example) to `.env` and change it (git ignores `.env`), or set the same names on the command line: `T48_EMU_PORT=9000 T48_EMU_WEB_PORT=9001 docker compose up`.

**Only this machine's page can drive it.** The bridge refuses WebSocket connections from other web pages (any site can otherwise reach `localhost` from a browser tab) and requests that don't name this machine as their host. To reach it under another name, list it: `T48_EMU_HOSTS=myhost.local`.

## The phone's own web setup page

The firmware's web setup page (`t48-web`, [its docs](https://github.com/yealink-t4x-linux/yealink-t4x-linux/blob/main/docs/web.md)) runs in the emulator as it does on the phone:

1. On the emulated phone: **Settings, Access, Web setup**, then **Turn on**.
2. The emulator page's Phone card shows **Web setup: Open**. It opens **http://localhost:8049/**, the phone's port 80 published on this machine.
3. **Show code** in that page. The six digits appear on the emulated phone's screen; type them in and the browser is paired.

The phone's own screens show its address inside the container (such as `http://172.18.0.2/`). A browser on a Mac or Windows host can't reach that address; use the 8049 link. On the phone, `t48-apply` and runit start `t48-web`. Here the bridge watches the `web=on` setting and starts it, and it stops by itself when turned off. HTTPS isn't published yet ([development.md](development.md#not-done-yet)).

## Calls

Each image has baresip, built for a PC with the firmware's own modules, started as on the phone by the firmware's `t48-sip` from the profile's SIP accounts, its call audio through the emulator's audio service, so the call is heard in the browser and the microphone is sent.

1. On the emulated phone, **Settings, Accounts**: an account with your provider or PBX (user, password, domain), as on a real phone. Or the web setup page.
2. Saving it restarts baresip with the account, as `t48-apply` does on the phone; the status bar shows it registered.
3. Lift the handset or press Speaker, dial, and **#** to send.

An app with SIP accounts of its own (the `sip` permission) gets baresip on a profile with no account, too, as on the phone: while the app holds one, baresip starts for it. This needs an image from the firmware's `system-latest` or a release after v0.3.0; with v0.3.0 itself, give the profile an account of its own.

The container reaches the network through Docker's NAT, as a phone behind a router does.

## Images: what the phone boots

An image is the firmware built for a PC: its shell, audio service, web setup page, baresip and built-in apps. The firmware's CI builds one with each build of `main` (its `system-latest`, the testing channel) and each release, and the emulator downloads them. What is in one, and how the emulator talks to it: the firmware's [docs/emu-protocol.md](https://github.com/yealink-t4x-linux/yealink-t4x-linux/blob/main/docs/emu-protocol.md).

- **Images** on the page lists them with their version, size (the total is beside the heading) and which profiles use each, with **Get again** (a newer copy of the same release: `system-latest` moves on; a phone running it restarts) and **Delete** (only for an image no profile uses). **Delete unused** clears every image no profile boots. A profile picks its image when you make or edit it. **Power off** stops the phone.
- **Get an image** lists the firmware's releases that have an emulator image for this machine, and downloads one. It is checked against the release's own checksum before it is used. **Boot it on this profile when downloaded** points the running profile at it and boots it.
- **One image is built in**, so the container boots at once. It can't be deleted; Get again makes your own copy of it, which takes its place.
- **Your own firmware changes:** in the firmware checkout, `emu/build.sh ../yealink-t4x-emu/state/images/NAME` builds an image of the working copy straight into the emulator's images folder, uncommitted changes included. It appears as NAME, marked built here, with no restart; after building it again, **Reboot** boots the new one. The first build compiles baresip, which takes a few minutes; later ones take seconds.
- **Emulator levels.** Each image states the emulator level it speaks, and this emulator boots a range of them (`scripts/emu-levels`). One outside the range is listed with the reason, as needing a newer emulator or too old for this one, and isn't booted. Firmware from before emulator images (v0.2.0 and older) has none.
- **Each profile keeps its own data**: settings, history, installed apps and app files. As on a real phone, changing a profile's image keeps its data. To try an image on clean data, make a new profile for it. A new profile starts at brightness 10. A profile keeps its model; make another for the other model.

From a shell: `docker compose exec emu scripts/get-image.sh NAME TAG`, or `POST /api/images` ([api.md](api.md)).

## Apps

The phone's own **Apps** screen installs from the app feeds, as on a phone. The feeds carry apps built for the phones' ARM processor, so the emulator compiles each one for the PC instead: it fetches the app's source from the [apps repository](https://github.com/yealink-t4x-linux/yealink-t4x-apps) at the head of the feed's branch (`main` for the stable feed, `testing` for the testing one) and builds it against the image's own SDK. The Apps screen shows **Building** meanwhile; the first build of an app takes a few seconds, and later installs of the same commit on the same image come from a cache.

- Only the official feeds work. A feed of your own, or an install from a file, is refused, because the emulator has no source to compile.
- From a shell or a test: `POST /api/apps {"id": "hello"}` installs an app on the running phone, and `DELETE /api/apps/hello` removes it ([api.md](api.md)).
- To try an app you are writing, run it with `t48-sim` from the app SDK on your own machine, or build an image with the app in it.
