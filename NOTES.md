# Notes

Things decided, held or waiting on someone else. Not a plan; [docs/development.md](docs/development.md#not-done-yet) says what is missing.

## Upstream

- **UberSDR's PC build could use TLS.** The apps repo builds UberSDR for a PC without `https://` and `wss://`, so its receiver list (an `https://` address) can't load in the simulator. The emulator works round it with [scripts/apps/ubersdr.mk](scripts/apps/ubersdr.mk), which adds `-DUBER_TLS` and Mbed TLS to the PC build. If the app's Makefile turned TLS on for the PC build whenever Mbed TLS is installed, that file could go.
- **Emulator images from the firmware's CI.** Today the emulator compiles the firmware for itself, from a checkout or GitHub's source archive; the container carries one build compiled in. The plan is for the firmware's CI to produce emulator images itself, so releases come ready to boot. When it does, the emulator should download those rather than compile, and keep compiling for branches and working copies.

## Held

- **Two phones at once**, with a SIP registrar in the compose file so they can call each other.

## Out of scope for now

- The T46S line keys: the faceplate has them and their LEDs, but they are the firmware's to use.
- HTTPS for the phone's web setup page, and SSH.
- Turning off idle dimming in new profiles: they follow the firmware's defaults.
