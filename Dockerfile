# SPDX-License-Identifier: AGPL-3.0-or-later
# The T48S emulator: the bridge, and one image built in, downloaded from the firmware's releases
# (scripts/get-image.sh), so it boots with nothing mounted and nothing to compile. The image's
# programs are built by the firmware's CI on Debian trixie, as this is (node:22-trixie).
FROM node:22-trixie
ENV T48_EMU_HOME=/opt/t48-emu \
    T48_EMU_BUILTIN=/opt/t48-emu/images-builtin \
    PORT=8048 \
    T48_EMU_WEB_PORT=8049
WORKDIR /opt/t48-emu
COPY scripts scripts

# The built-in image: the firmware release FW_TAG (system-latest, its newest build of main, unless
# CI asks for the release in FIRMWARE_RELEASE), as BUILTIN_NAME. Empty FW_TAG leaves it out.
# T48_FW_DOWNLOAD: where the releases are, for tests (empty: GitHub). SRC_STAMP is for CI: the firmware's current
# commit, so a new build of it is downloaded afresh instead of reusing this layer from the cache.
ARG FW_TAG=system-latest
ARG BUILTIN_NAME=$FW_TAG
ARG T48_FW_DOWNLOAD=
ARG SRC_STAMP=
RUN if [ -n "$FW_TAG" ]; then \
        T48_EMU_IMAGES=$T48_EMU_BUILTIN scripts/get-image.sh "$BUILTIN_NAME" "$FW_TAG" \
        && rm -f "$T48_EMU_BUILTIN"/.lock-*; \
    fi

COPY bridge bridge
COPY web web
EXPOSE 8048 80
CMD ["node", "bridge/server.js"]
