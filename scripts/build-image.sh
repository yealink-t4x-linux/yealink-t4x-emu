#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Build one bootable emulator image from the firmware source.
#
#   build-image.sh NAME              the firmware checkout as it is now (uncommitted changes included)
#   build-image.sh NAME REF          a branch, tag or commit of it, via git archive (no network)
#   build-image.sh NAME github:REF   a release, tag, branch or commit of the firmware on GitHub,
#                                    downloaded as GitHub's source archive (no checkout needed)
#
# The apps come from the apps checkout when there is one, otherwise from GitHub's source
# archive of $T48_APPS_REF (default main). $T48_FW_GITHUB and $T48_APPS_GITHUB name the
# repositories (default M0LTE/yealink-t48s and M0LTE/yealink-t48s-apps).
#
# The image lands in $T48_EMU_IMAGES/NAME: bin/ (t48-shell with the web
# backends, t48-audiod, t48-web, and sip/: baresip with the firmware's modules and its
# t48-sip starter), apps/ (libt48's examples and the apps repo's apps,
# built for this machine) and info.json. The sources are only read.
# APPS_SKIP: apps not to build (default: cameras, which downloads and builds FFmpeg).
set -eu
NAME=${1:?usage: build-image.sh NAME [REF]}
REF=${2:-}
FW_SRC=${T48_FW_SRC:-/src/yealink-t48s}
APPS_SRC=${T48_APPS_SRC:-/src/yealink-t48s-apps}
IMAGES=${T48_EMU_IMAGES:-/var/lib/t48-emu/images}
EMU=${T48_EMU_HOME:-/opt/t48-emu}
APPS_SKIP=${APPS_SKIP-cameras}
FW_GITHUB=${T48_FW_GITHUB:-M0LTE/yealink-t48s}
APPS_GITHUB=${T48_APPS_GITHUB:-M0LTE/yealink-t48s-apps}
APPS_REF=${T48_APPS_REF:-main}
# downloads and builds kept between images: baresip, by the hash of the firmware's sip/ folder
CACHE=${T48_EMU_CACHE:-$(dirname "$IMAGES")/cache}
JOBS=$(nproc 2>/dev/null || echo 4)

case "$NAME" in *[!A-Za-z0-9._-]*|''|.*) echo "bad image name: $NAME" >&2; exit 2;; esac

mkdir -p "$IMAGES"
# one build of an image at a time: a second would pull the first's folder from under it
exec 9>"$IMAGES/.lock-$NAME"
flock -n 9 || { echo "already building $NAME" >&2; exit 3; }
W=$IMAGES/.build-$NAME
rm -rf "$W" && mkdir -p "$W/src" "$W/apps" "$W/appsrc"
trap 'rm -rf "$W"' EXIT

# GitHub's source archive of REPO at REF into DIR; prints the commit (git keeps it in the archive)
fetch_github() {
    repo=$1 ref=$2 dir=$3
    curl -fsSL --retry 3 "https://codeload.github.com/$repo/tar.gz/$ref" -o "$W/src.tgz" \
        || { echo "cannot download $repo at $ref from GitHub" >&2; exit 2; }
    gzip -dc "$W/src.tgz" | git get-tar-commit-id
    mkdir -p "$dir"
    tar -xzf "$W/src.tgz" -C "$dir" --strip-components=1
    rm -f "$W/src.tgz"
}

case "$REF" in *[!A-Za-z0-9._/:-]*) echo "bad ref: $REF" >&2; exit 2;; esac
if [ "${REF#github:}" != "$REF" ]; then
    GREF=${REF#github:}
    echo "== source: $FW_GITHUB at $GREF, from GitHub"
    COMMIT=$(fetch_github "$FW_GITHUB" "$GREF" "$W/src")
    DESC="$GREF, $(printf %.7s "$COMMIT")"
    echo "   $DESC"
elif [ ! -d "$FW_SRC/shell" ]; then
    echo "no firmware checkout at $FW_SRC: build a github: ref instead" >&2; exit 2
elif [ -n "$REF" ]; then
    COMMIT=$(git -C "$FW_SRC" rev-parse --verify --quiet "$REF^{commit}") || { echo "no such ref: $REF" >&2; exit 2; }
    DESC=$(git -C "$FW_SRC" describe --always --tags "$COMMIT" 2>/dev/null || echo "$COMMIT")
    echo "== source: $REF ($DESC)"
    git -C "$FW_SRC" archive --format=tar "$COMMIT" | tar -x -C "$W/src"
else
    DESC="working copy, $(git -C "$FW_SRC" describe --always --tags --dirty 2>/dev/null || echo 'not a git checkout')"
    COMMIT=$(git -C "$FW_SRC" rev-parse HEAD 2>/dev/null || echo "")
    echo "== source: $DESC"
    tar -C "$FW_SRC" --exclude=.git --exclude='build' --exclude='build-*' -cf - . | tar -x -C "$W/src"
fi

echo "== shell, audio service, libt48"
make -s -j"$JOBS" -C "$EMU/native" FW="$W/src" OUT="$W/bin" T48_VERSION="emu $DESC"

# SIP: baresip with the firmware's own modules (t48ctrl, t48audio...), built for this machine
# by the firmware's sip/build.sh. That builds OpenSSL, libre and opus too, so it takes some
# minutes: the result is kept in $CACHE by the hash of sip/, and only a change there builds again.
echo "== SIP (baresip)"
if [ ! -f "$W/src/sip/build.sh" ] || [ ! -f "$W/src/sip/t48-sip" ]; then
    echo "   this source has none"
else
    H=$(cd "$W/src/sip" && find . -type f ! -path './test/*' | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -c1-16)
    S=$CACHE/sip-$H
    if [ -x "$S/bin/baresip" ]; then
        echo "   baresip from the cache (sip/ $H)"
    else
        echo "   building baresip for sip/ $H: a few minutes, once"
        mkdir -p "$CACHE/dl"
        rm -rf "$S.tmp"
        # Sources before the firmware's 33b5746 always build OpenSSL for x86-64 on a PC: on an
        # arm64 machine (Apple Silicon, Graviton) pick its aarch64 target instead, in this copy
        if [ "$(uname -m)" = aarch64 ] && grep -q 'else OSSLT=linux-x86_64; fi' "$W/src/sip/build.sh"; then
            sed -i 's/else OSSLT=linux-x86_64; fi/else OSSLT=linux-aarch64; fi/' "$W/src/sip/build.sh"
            echo "   (an older sip/build.sh: OpenSSL set to aarch64 for this machine)"
        fi
        if TARGET=host T="$CACHE" DL="$CACHE/dl" OUT="$S.tmp" sh "$W/src/sip/build.sh" >"$W/sip.log" 2>&1 \
                && [ -x "$S.tmp/bin/baresip" ]; then
            rm -rf "$S.tmp/src" "$S.tmp/build-re" "$S.tmp/build-baresip" "$S.tmp/prefix"
            rm -rf "$S" && mv "$S.tmp" "$S"
            echo "   baresip built"
        else
            echo "   baresip: FAILED to build (last lines below), left out: no calls in this image"
            tail -n 8 "$W/sip.log" | sed 's/^/      /'
            rm -rf "$S.tmp"
        fi
    fi
    if [ -x "$S/bin/baresip" ]; then
        mkdir -p "$W/bin/sip"
        cp "$S/bin/baresip" "$W/src/sip/t48-sip" "$W/src/sip/config/config" "$W/bin/sip/"
        cp -r "$S/share/licences" "$W/bin/sip/licences" 2>/dev/null || true
    fi
fi

echo "== web setup page"
if [ ! -f "$W/src/webconfig/Makefile" ]; then
    echo "   this source has none"
elif make -s -j"$JOBS" -C "$EMU/native" FW="$W/src" OUT="$W/bin" T48_VERSION="emu $DESC" web >"$W/web.log" 2>&1; then
    echo "   t48-web"
else
    echo "   t48-web: FAILED to build (last lines below), left out"
    tail -n 8 "$W/web.log" | sed 's/^/      /'
fi

echo "== apps"
for a in clock tones lamps mic fliptest; do
    [ -d "$W/bin/libt48/examples/$a" ] && cp -r "$W/bin/libt48/examples/$a" "$W/apps/$a"
done
# the apps: the checkout if there is one, otherwise GitHub's
if [ ! -d "$APPS_SRC/apps" ] && [ -f "$W/src/sdk/app.mk" ]; then
    echo "   apps from $APPS_GITHUB at $APPS_REF, from GitHub"
    if c=$(fetch_github "$APPS_GITHUB" "$APPS_REF" "$W/appsrc-gh"); then
        APPS_SRC=$W/appsrc-gh
        echo "   apps at $(printf %.7s "$c")"
    fi
fi
# a stand-in SDK: the firmware's own app.mk, with libt48's source beside it
if [ -f "$W/src/sdk/app.mk" ] && [ -d "$APPS_SRC/apps" ]; then
    mkdir -p "$W/sdk/share/t48" "$W/sdk/bin"
    cp "$W/src/sdk/app.mk" "$W/sdk/share/t48/app.mk"
    ln -s "$W/src/libt48" "$W/sdk/share/t48/libt48"
    for d in "$APPS_SRC"/apps/*/; do
        a=$(basename "$d")
        case " $APPS_SKIP " in *" $a "*) echo "   $a: skipped"; continue;; esac
        cp -r "$d" "$W/appsrc/$a"
        rm -rf "$W/appsrc/$a/build"
        # scripts/apps/NAME.mk, when there is one, adds to the app's own Makefile
        extra=; [ -f "$EMU/scripts/apps/$a.mk" ] && extra="-f Makefile -f $EMU/scripts/apps/$a.mk"
        if make -s -C "$W/appsrc/$a" $extra T48_SDK="$W/sdk" O="$W/appsrc/$a/build" HOST_CC=cc \
                "$W/appsrc/$a/build/host/$a/$a" >"$W/appsrc/$a.log" 2>&1; then
            cp -r "$W/appsrc/$a/build/host/$a" "$W/apps/$a"
            echo "   $a"
        else
            echo "   $a: FAILED to build (last lines below), left out"
            tail -n 5 "$W/appsrc/$a.log" | sed 's/^/      /'
        fi
    done
else
    echo "   this source has no sdk/app.mk, or no apps repo is mounted: libt48's examples only"
fi

# what the page shows; then swap it in
NOW=$(date -u +%Y-%m-%dT%H:%M:%SZ)
printf '{"name":"%s","ref":"%s","commit":"%s","desc":"%s","built":"%s"}\n' \
    "$NAME" "$(printf %s "${REF:-working copy}" | tr -d '"\\')" "$COMMIT" "$(printf %s "$DESC" | tr -d '"\\')" "$NOW" > "$W/info.json"
mkdir -p "$W/image"
mv "$W/bin" "$W/apps" "$W/info.json" "$W/image/"
rm -rf "$W/image/bin/libt48" "$W/image/bin/shell" "$W/image/bin/audiod" "$W/image/bin/web"
rm -rf "$IMAGES/$NAME.old"
[ -d "$IMAGES/$NAME" ] && mv "$IMAGES/$NAME" "$IMAGES/$NAME.old"
mv "$W/image" "$IMAGES/$NAME"
rm -rf "$IMAGES/$NAME.old"
echo "== built image $NAME"
