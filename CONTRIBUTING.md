# Contributing

Pull requests are welcome, small or large, written by hand or with an AI tool. This emulator follows the firmware's rules, in [the firmware's CONTRIBUTING.md](https://github.com/yealink-t4x-linux/yealink-t4x-linux/blob/main/CONTRIBUTING.md); this page is what differs here. Changes to the firmware or the apps go to [yealink-t4x-linux](https://github.com/yealink-t4x-linux/yealink-t4x-linux) and [yealink-t4x-apps](https://github.com/yealink-t4x-linux/yealink-t4x-apps), not here.

## Before you start

- **Small fixes:** open a pull request.
- **Anything bigger** (a new backend, a change to the bridge's messages, a new phone model, a change to how images or phone data are stored): open an issue first and say what you plan. [docs/development.md](docs/development.md#how-it-works) says how the parts fit.
- One change per pull request. Name the issue it closes.
- **The firmware does its own emulation.** Its emulator backends and the images it publishes are the firmware's ([docs/emu-protocol.md](https://github.com/yealink-t4x-linux/yealink-t4x-linux/blob/main/docs/emu-protocol.md)); this repository only downloads and boots them. If the firmware needs a change to be emulated, send that change to the firmware.

## Licence

- AGPL-3.0-or-later ([LICENSE](LICENSE)). By sending a pull request you license it under these terms.
- Every new source file starts with an `SPDX-License-Identifier` line.
- No code under a licence that cannot be combined with this. Third-party code says where it came from, keeps its own licence file, and gets a row in [NOTICE.md](NOTICE.md).
- **Never Yealink's files**: no firmware, no code, no artwork or logos, no keys. Faceplate drawings are our own.

## What a pull request needs

1. **The test passes.** With the emulator running (`docker compose up --build`): `EMU_CONTAINER=yealink-t4x-emu-emu-1 node tests/e2e.mjs`. It boots both models, drives keys, touch, the handset and the API, makes a SIP call, and saves each screen in `tests/out/`. CI runs it on every pull request. New behaviour gets a check there.
2. **It runs.** Boot the T48S and the T46S from the page and use the part you changed. Say what you tried.
3. **Images still boot.** If you change how the bridge starts the firmware's programs, check it against the firmware's [docs/emu-protocol.md](https://github.com/yealink-t4x-linux/yealink-t4x-linux/blob/main/docs/emu-protocol.md) and the levels in `scripts/emu-levels`. The emulator's own code is the bridge and the page; anything the firmware's programs need belongs in the firmware.
4. **Pictures for anything on the page**, before and after, for both models if the change touches the faceplate or the layout.
5. **Docs updated** in the same pull request: [docs/usage.md](docs/usage.md) for what people see, [docs/development.md](docs/development.md) for how it works, and [web/models/README.md](web/models/README.md) for the faceplates, [docs/api.md](docs/api.md) for the API and the WebSocket. **Screenshot** in the page's header saves the pictures.

## Faceplates

A model's faceplate is a drawing plus the emulator's layers ([web/models/README.md](web/models/README.md)). Change the drawing (`web/models/MODEL.drawing.svg`), then run `tools/layer-faceplate.py MODEL web/models/MODEL.drawing.svg web/models/MODEL.svg`; never edit the generated `MODEL.svg` by hand. The drawn screen has the shape of the display: 5:3 for the T48S (800x480), 480:272 for the T46S.

## Code, words and commits

As the firmware's CONTRIBUTING.md: a comment at the top of each file saying what it is for, shell scripts in POSIX `sh`; no em or en dashes; Markdown not hard-wrapped; the commit message form `Area: what changed`, with areas such as `Bridge`, `Page`, `Images`, `Faceplates`, `Docker`, `Docs`.

The bridge is Node with no dependencies beyond Node itself; keep it that way, or say what a new one costs.

## AI-assisted contributions

Welcome, on the firmware's two conditions: you have read, checked and tested what you send, and each commit has a trailer naming the tool and model, such as `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
