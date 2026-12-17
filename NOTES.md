# Notes

Things decided, held or waiting on someone else. Not a plan; [docs/development.md](docs/development.md#not-done-yet) says what is missing.

## Upstream

- **UberSDR's PC build could use TLS** ([yealink-t4x-apps#51](https://github.com/yealink-t4x-linux/yealink-t4x-apps/issues/51)). Its PC build leaves out `https://` and `wss://`, so its receiver list (an `https://` address) can't load in the emulator.

## Held

- **Two phones at once**, with a SIP registrar in the compose file so they can call each other.

## Out of scope for now

- The T46S line keys: the faceplate has them and their LEDs, but they are the firmware's to use.
- HTTPS for the phone's web setup page, and SSH.
- Turning off idle dimming in new profiles: they follow the firmware's defaults.
