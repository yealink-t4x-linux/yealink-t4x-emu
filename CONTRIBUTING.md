# Contributing

Pull requests are welcome, small or large, written by hand or with an AI tool. This emulator follows the firmware's rules, in [yealink-t48s's CONTRIBUTING.md](https://github.com/M0LTE/yealink-t48s/blob/main/CONTRIBUTING.md); this page is what differs here. Changes to the firmware or the apps go to [yealink-t48s](https://github.com/M0LTE/yealink-t48s) and [yealink-t48s-apps](https://github.com/M0LTE/yealink-t48s-apps), not here.

## Before you start

- **Small fixes:** open a pull request.
- **Anything bigger** (a new backend, a change to the bridge's messages, a new phone model, a change to how images or phone data are stored): open an issue first and say what you plan. [docs/development.md](docs/development.md#how-it-works) says how the parts fit.
- One change per pull request. Name the issue it closes.
- **The firmware is only read.** The emulator stands in for hardware by adding its own backends beside the firmware's (`native/`), never by changing the firmware's files. If the firmware needs a change to be emulated, send that change to the firmware.

## Licence

- AGPL-3.0-or-later ([LICENSE](LICENSE)). By sending a pull request you license it under these terms.
- Every new source file starts with an `SPDX-License-Identifier` line.
- No code under a licence that cannot be combined with this. Third-party code says where it came from, keeps its own licence file, and gets a row in [NOTICE.md](NOTICE.md).
- **Never Yealink's files**: no firmware, no code, no artwork or logos, no keys. Faceplate drawings are our own.

## What a pull request needs

1. **The test passes.** With the emulator running (`docker compose up --build`): `EMU_CONTAINER=yealink-t48s-emu-emu-1 node tests/e2e.mjs`. It boots both models, drives keys, touch, the handset and the API, makes a SIP call, and saves each screen in `tests/out/`. CI runs it on every pull request. New behaviour gets a check there.
2. **It runs.** Boot the T48S and the T46S from the page and use the part you changed. Say what you tried.
3. **Images still build.** If you change `native/` or `scripts/`, rebuild an image from the page (or `docker compose exec emu scripts/build-image.sh NAME`) and boot it.
4. **Pictures for anything on the page**, before and after, for both models if the change touches the faceplate or the layout.
5. **Docs updated** in the same pull request: [docs/usage.md](docs/usage.md) for what people see, [docs/development.md](docs/development.md) for how it works, and [web/models/README.md](web/models/README.md) for the faceplates, [docs/api.md](docs/api.md) for the API and the WebSocket. **Screenshot** in the page's header saves the pictures.

## Faceplates

A model's faceplate is a drawing plus the emulator's layers ([web/models/README.md](web/models/README.md)). Change the drawing (`web/models/MODEL.drawing.svg`), then run `tools/layer-faceplate.py MODEL web/models/MODEL.drawing.svg web/models/MODEL.svg`; never edit the generated `MODEL.svg` by hand. The drawn screen has the shape of the display: 5:3 for the T48S (800x480), 480:272 for the T46S.

## Code, words and commits

As the firmware's CONTRIBUTING.md: C in `-std=gnu99` that builds clean with `-Wall -Wextra`, indented as the firmware part it plugs into (four spaces in `be_web.c`, beside the shell; tabs in `hw_web.c`, beside the audio service), a comment at the top of each file saying what it is for; no em or en dashes; Markdown not hard-wrapped; the commit message form `Area: what changed`, with areas such as `Bridge`, `Page`, `Backends`, `Images`, `Faceplates`, `Docker`, `Docs`.

The bridge is Node with no dependencies beyond Node itself; keep it that way, or say what a new one costs.

## AI-assisted contributions

Welcome, on the firmware's two conditions: you have read, checked and tested what you send, and each commit has a trailer naming the tool and model, such as `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
