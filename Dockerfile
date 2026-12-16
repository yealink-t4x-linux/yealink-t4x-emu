# SPDX-License-Identifier: AGPL-3.0-or-later
# The T48S emulator: the bridge, a toolchain to build firmware images in place, and one image
# built in (the firmware's newest build), so it boots with nothing mounted and nothing to compile.
# trixie: OpenSSL 3.5, which the phone's web setup page needs for ML-KEM and ML-DSA.
# clang, lld, llvm, cmake: the firmware's sip/build.sh, which builds baresip for calls.
FROM node:22-trixie
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        build-essential git pkg-config zlib1g-dev libopus-dev libssl-dev libmbedtls-dev python3 xz-utils \
        clang lld llvm cmake perl patch bzip2 file \
    && rm -rf /var/lib/apt/lists/* \
    && git config --system --add safe.directory '*'
# a mounted firmware checkout is read-only: git must not try to refresh its index
ENV GIT_OPTIONAL_LOCKS=0 \
    T48_EMU_HOME=/opt/t48-emu \
    T48_EMU_BUILTIN=/opt/t48-emu/images-builtin \
    T48_FW_SRC=/src/yealink-t48s \
    T48_APPS_SRC=/src/yealink-t48s-apps \
    PORT=8048 \
    T48_EMU_WEB_PORT=8049
WORKDIR /opt/t48-emu
COPY native native
COPY scripts scripts

# The built-in image: BUILTIN_REF from GitHub (github:REF), built as BUILTIN_NAME. Empty
# BUILTIN_REF leaves it out. SRC_STAMP is for CI: the sources' current commits, so a new
# commit builds afresh instead of reusing this layer from the cache.
ARG BUILTIN_REF=github:system-latest
ARG BUILTIN_NAME=system-latest
ARG SRC_STAMP=
RUN if [ -n "$BUILTIN_REF" ]; then \
        T48_EMU_IMAGES=$T48_EMU_BUILTIN T48_EMU_CACHE=/tmp/emu-cache T48_FW_SRC=/nonexistent T48_APPS_SRC=/nonexistent \
            scripts/build-image.sh "$BUILTIN_NAME" "$BUILTIN_REF" \
        && rm -rf "$T48_EMU_BUILTIN"/.lock-* /tmp/emu-cache; \
    fi

COPY bridge bridge
COPY web web
EXPOSE 8048 80
CMD ["node", "bridge/server.js"]
