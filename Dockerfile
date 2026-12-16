# SPDX-License-Identifier: AGPL-3.0-or-later
# The T48S emulator: the bridge, and a toolchain to build firmware images in place.
# trixie: OpenSSL 3.5, which the phone's web setup page needs for ML-KEM and ML-DSA
FROM node:22-trixie
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        build-essential git pkg-config zlib1g-dev libopus-dev libssl-dev libmbedtls-dev python3 xz-utils \
    && rm -rf /var/lib/apt/lists/* \
    && git config --system --add safe.directory '*'
# the firmware checkout is mounted read-only: git must not try to refresh its index
ENV GIT_OPTIONAL_LOCKS=0 \
    T48_EMU_HOME=/opt/t48-emu \
    T48_FW_SRC=/src/yealink-t48s \
    T48_APPS_SRC=/src/yealink-t48s-apps \
    PORT=8048 \
    T48_EMU_WEB_PORT=8049
COPY native /opt/t48-emu/native
COPY scripts /opt/t48-emu/scripts
COPY bridge /opt/t48-emu/bridge
COPY web /opt/t48-emu/web
WORKDIR /opt/t48-emu
EXPOSE 8048 80
CMD ["node", "bridge/server.js"]
