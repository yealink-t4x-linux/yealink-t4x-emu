#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Download one emulator image that the firmware's CI published (docs/usage.md, Images):
#
#   get-image.sh NAME TAG      the release TAG of the firmware (v0.3.0, or system-latest for its
#                              newest build of main), as images/NAME
#
# The image is the release's t48s-emu-linux-ARCH.tar.gz for this machine. It is checked against
# the release's own checksum (its .sha256, or SHA256SUMS on a v* release), unpacked, and its
# emulator level checked against those this emulator boots (scripts/emu-levels). Only then does
# it replace any image of that name.
#   T48_EMU_IMAGES     where images go (default /var/lib/t48-emu/images)
#   T48_FW_DOWNLOAD    where releases are (default the firmware's on GitHub); tests point it elsewhere
set -eu
NAME=${1:?usage: get-image.sh NAME TAG}
TAG=${2:?usage: get-image.sh NAME TAG}
IMAGES=${T48_EMU_IMAGES:-/var/lib/t48-emu/images}
DL=${T48_FW_DOWNLOAD:-https://github.com/yealink-t4x-linux/yealink-t4x-linux/releases/download}
HERE=$(cd "$(dirname "$0")" && pwd)
read -r MIN MAX < "$HERE/emu-levels"

case "$NAME" in *[!A-Za-z0-9._-]*|''|.*) echo "bad image name: $NAME" >&2; exit 2;; esac
case "$TAG" in *[!A-Za-z0-9._-]*|''|.*) echo "bad release: $TAG" >&2; exit 2;; esac
case "$(uname -m)" in x86_64) ARCH=amd64;; aarch64|arm64) ARCH=arm64;; *) echo "no emulator images for $(uname -m)" >&2; exit 2;; esac
ASSET=t48s-emu-linux-$ARCH.tar.gz

mkdir -p "$IMAGES"
# one download of an image at a time: a second would pull the first's folder from under it
exec 9>"$IMAGES/.lock-$NAME"
flock -n 9 || { echo "already getting $NAME" >&2; exit 3; }
W=$IMAGES/.get-$NAME
rm -rf "$W" && mkdir -p "$W"
trap 'rm -rf "$W"' EXIT

get() { curl -fsSL --retry 3 --connect-timeout 20 -o "$2" "$DL/$TAG/$1"; }
echo "== $TAG: $ASSET"
get "$ASSET" "$W/$ASSET" || { echo "$TAG has no emulator image for $ARCH (firmware from before emulator images, or not built yet)" >&2; exit 1; }
if get "$ASSET.sha256" "$W/sum" 2>/dev/null; then :
elif get SHA256SUMS "$W/sums" 2>/dev/null && grep " \*\?$ASSET\$" "$W/sums" > "$W/sum"; then :
else echo "$TAG has no checksum for $ASSET: not used" >&2; exit 1
fi
(cd "$W" && sha256sum -c --status sum) || { echo "$ASSET does not match its checksum: not used" >&2; exit 1; }
echo "   checksum matches"

mkdir "$W/x"
tar -xzf "$W/$ASSET" -C "$W/x" --no-same-owner --warning=no-unknown-keyword
[ -f "$W/x/t48s-emu/info.json" ] || { echo "$ASSET holds no t48s-emu/info.json" >&2; exit 1; }
LEVEL=$(sed -n 's/.*"emu": *\([0-9][0-9]*\).*/\1/p' "$W/x/t48s-emu/info.json")
VERSION=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$W/x/t48s-emu/info.json")
[ -n "$LEVEL" ] || { echo "$TAG's image states no emulator level" >&2; exit 1; }
[ "$LEVEL" -ge "$MIN" ] || { echo "$TAG's image is at emulator level $LEVEL: too old for this emulator ($MIN to $MAX)" >&2; exit 1; }
[ "$LEVEL" -le "$MAX" ] || { echo "$TAG's image is at emulator level $LEVEL: it needs a newer emulator ($MIN to $MAX)" >&2; exit 1; }
# where it came from, beside what the firmware wrote: what Get again fetches
printf '{"tag":"%s"}\n' "$TAG" > "$W/x/t48s-emu/source.json"

rm -rf "$IMAGES/$NAME.old"
[ -d "$IMAGES/$NAME" ] && mv "$IMAGES/$NAME" "$IMAGES/$NAME.old"
mv "$W/x/t48s-emu" "$IMAGES/$NAME"
rm -rf "$IMAGES/$NAME.old"
echo "== got $NAME: $VERSION, emulator level $LEVEL"
