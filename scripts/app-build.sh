#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Puts a PC program in an app as it is installed. The firmware's t48-app runs this
# (T48_HOST_BUILD, its docs/emu-protocol.md) after checking the package and before the app goes in:
#
#   app-build.sh DIR ID EXEC FEED_URL PACKAGE_URL
#
# A package holds a program for the phone. This compiles the app's source for this PC, against
# the running image's own libt48 and API level (its sdk/), and puts it in DIR/EXEC. The source is
# the newest commit of the feed's branch in the apps repository: only the official feeds, whose
# source is known. Builds are kept by app, apps commit and image, so a reinstall, or the same app
# on another profile, takes no time. If it fails, t48-app installs nothing and shows our last line.
#   T48_EMU_IMAGE   the running image's folder (the bridge sets it)
#   T48_EMU_CACHE   where builds are kept (default /var/lib/t48-emu/cache)
set -eu
DIR=$1 ID=$2 EXEC=$3 FEED=${4:-} PKG=${5:-}
IMG=${T48_EMU_IMAGE:?T48_EMU_IMAGE is not set}
CACHE=${T48_EMU_CACHE:-/var/lib/t48-emu/cache}/apps
REPO=yealink-t4x-linux/yealink-t4x-apps

say() { echo "app-build: $*"; }
fail() { echo "$*"; exit 1; }
case "$ID" in *[!a-z0-9._-]*|'') fail "bad app id";; esac
case "$EXEC" in */*|..*|'') fail "bad program name";; esac

# The official feeds, by address, old and new: the branch their apps are built from
case "$FEED" in
    https://yealink-t4x-linux.github.io/yealink-t4x-apps/main/index.json|https://yealink-t4x-linux.github.io/yealink-t4x-apps/index.json|\
    https://m0lte.github.io/yealink-t48s-apps/main/index.json|https://m0lte.github.io/yealink-t48s-apps/index.json) BRANCH=main;;
    https://yealink-t4x-linux.github.io/yealink-t4x-apps/testing/index.json|https://m0lte.github.io/yealink-t48s-apps/testing/index.json) BRANCH=testing;;
    '') fail "The emulator installs apps from the official feeds only, not from a file";;
    *) fail "The emulator installs apps from the official feeds only";;
esac

COMMIT=$(git ls-remote "https://github.com/$REPO" "refs/heads/$BRANCH" | cut -f1)
[ -n "$COMMIT" ] || fail "Cannot reach the apps repository on GitHub"
SHORT=$(printf %.7s "$COMMIT")
IMGID=$(sha256sum "$IMG/info.json" | cut -c1-12)
KEEP=$CACHE/$ID-$SHORT-$IMGID
if [ -x "$KEEP/$EXEC" ]; then
    say "$ID: $BRANCH at $SHORT, already built for this image"
else
    say "$ID: building $BRANCH at $SHORT for this PC (an app that builds a library, such as Cameras' FFmpeg, takes minutes)"
    mkdir -p "$CACHE"
    W=$(mktemp -d "$CACHE/.build-XXXXXX")
    trap 'rm -rf "$W"' EXIT
    curl -fsSL --retry 3 -o "$W/src.tgz" "https://codeload.github.com/$REPO/tar.gz/$COMMIT" || fail "Cannot download the apps' source"
    mkdir "$W/src"
    tar -xzf "$W/src.tgz" -C "$W/src" --strip-components=1 --wildcards "*/apps/$ID/" 2>/dev/null || fail "$ID is not in the apps repository's $BRANCH"
    S=$W/src/apps/$ID
    grep -q "\"id\": *\"$ID\"" "$S/manifest.json" 2>/dev/null || fail "$ID's source in $BRANCH is not that app"
    if ! make -C "$S" T48_SDK="$IMG/sdk" O="$W/build" "$W/build/host/$ID/$ID" 2>&1 | sed 's/^/  /'; then :; fi
    [ -x "$W/build/host/$ID/$ID" ] || fail "$ID did not compile for this PC: the log has why"
    mkdir -p "$W/keep"
    cp "$W/build/host/$ID/$ID" "$W/keep/$EXEC"
    rm -rf "$KEEP" && mv "$W/keep" "$KEEP"
    say "$ID: built"
fi
cp "$KEEP/$EXEC" "$DIR/$EXEC.pc"
chmod 755 "$DIR/$EXEC.pc"
mv "$DIR/$EXEC.pc" "$DIR/$EXEC"
