# yealink-t4x-emu

A browser emulator for the [open firmware for the Yealink T48S and T46S](https://github.com/M0LTE/yealink-t48s). It runs the firmware's real shell, apps and audio service, with the screen, keys, lamps, handset and sound in a web page. You can boot any firmware release or branch, and make SIP calls.

> [!WARNING]
> **For local development only.** The emulator has no login: anyone who can reach its port can drive the phone, build and boot images, and read or delete profiles. The commands below publish it on `127.0.0.1` only; keep it that way, and don't expose it to a network or the internet.

<a href="docs/images/emulator.png"><img src="docs/images/emulator.png" alt="The emulator in a browser: a T48S at its idle screen, with the Phone and Profiles panel beside it" width="480"></a>

## Run it

With Docker, from the published container (the newest firmware is built in):

```
docker run --init --tmpfs /run/t48-emu -p 127.0.0.1:8048:8048 -p 127.0.0.1:8049:80 \
    -v "$PWD/state:/var/lib/t48-emu" ghcr.io/yealink-t4x-linux/yealink-t4x-emu:stable
```

Or from source, with the [firmware](https://github.com/M0LTE/yealink-t48s) and [apps](https://github.com/M0LTE/yealink-t48s-apps) checked out beside this folder, so the emulator can build your working copy:

```
docker compose up --build
```

Open **http://localhost:8048/** and click **Turn on sound**. Keyboard: digits, arrows, `Enter` for OK, `Esc` for X, `Space` for the handset.

## More

- [Using it](docs/usage.md): profiles, images, calls, the phone's web setup page, settings
- [The API](docs/api.md): drive it from a script or test, with screenshots
- [Developing](docs/development.md): how it works, and what isn't done yet
- [Releases and CI](docs/releasing.md)

## Licence

AGPL-3.0-or-later ([LICENSE](LICENSE)). Not affiliated with or endorsed by Yealink ([NOTICE.md](NOTICE.md)). Contributions welcome: [CONTRIBUTING.md](CONTRIBUTING.md).
