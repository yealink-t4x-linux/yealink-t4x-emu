# Notices

## Not Yealink's

This project is not affiliated with, endorsed by or supported by Yealink. "Yealink" and the model names are trademarks of their owner, used here only to say which phones the emulator stands in for. No Yealink firmware, code, key or artwork is in this repository. The faceplate drawings in `web/models/` are our own and carry no maker's logo.

There is no warranty: see sections 15 and 16 of [LICENSE](LICENSE).

## Our own code

Copyright the yealink-t48s authors.

- AGPL-3.0-or-later ([LICENSE](LICENSE)): everything in this repository.

Each file says so in its `SPDX-License-Identifier` line. Pictures and data files without a line are under the licence of the folder's code.

## What the emulator downloads and runs

None of this is kept here. Images are downloaded from the firmware's releases, and the container is built from Debian packages.

| What | Where it comes from | Licence |
|---|---|---|
| The open firmware's emulator images: the shell, libt48, the audio service, the web setup page, baresip and the app SDK, with the third-party code listed in its own NOTICE.md | [yealink-t4x-linux](https://github.com/yealink-t4x-linux/yealink-t4x-linux), its releases | AGPL-3.0-or-later, and as its NOTICE.md says |
| The apps | [yealink-t4x-apps](https://github.com/yealink-t4x-linux/yealink-t4x-apps) | as each app says |
| Node.js, the bridge's runtime | the `node:22-trixie` image | MIT, with others in its LICENSE |
| Debian's build tools and libraries: GCC, zlib, libopus, OpenSSL, Mbed TLS and others | Debian trixie | as each package's `/usr/share/doc/*/copyright` says |
