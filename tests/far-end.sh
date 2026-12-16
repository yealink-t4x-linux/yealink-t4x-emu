#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# A far end for a test call, run inside the emulator's container by tests/e2e.mjs:
#
#   docker exec -i CONTAINER sh -s start IMAGE_DIR PROFILE_DATA < tests/far-end.sh
#   docker exec -i CONTAINER sh -s stop < tests/far-end.sh
#
# start: a second baresip (the image's own) at this container's address, port 5072, user 1002,
# answering every call at once and playing a 440 Hz tone; then gives the profile an account
# that calls it directly (no registrar) and has baresip read it, as the phone's Settings would.
set -e
F=/tmp/t48-far-end
case "$1" in
stop)
    pkill -f "[b]aresip -f $F" || true
    rm -rf "$F"
    ;;
start)
    B=$2/bin/sip
    [ -x "$B/baresip" ] || { echo "far-end: $2 has no baresip" >&2; exit 2; }
    pkill -f "[b]aresip -f $F" || true
    IP=$(hostname -i | cut -d' ' -f1)
    rm -rf "$F" && mkdir -p "$F"
    # the image's config, with a tone for the microphone and a file for the loudspeaker
    sed -e "s|^sip_listen.*|sip_listen\t\t$IP:5072|" -e "s|^rtp_ports.*|rtp_ports\t\t21000-21099|" \
        -e "s|^audio_source.*|audio_source\t\tausine,440|" -e "s|^audio_player.*|audio_player\t\taufile,$F/heard.wav|" \
        -e "s|^audio_alert.*|audio_alert\t\taufile,/dev/null|" \
        -e '/^module_app[[:space:]]*t48/d' "$B/config" > "$F/config"
    printf '"Far end" <sip:1002@%s:5072>;regint=0;answermode=auto\n' "$IP" > "$F/accounts"
    setsid "$B/baresip" -f "$F" > "$F/log" 2>&1 < /dev/null &
    for i in 1 2 3 4 5 6 7 8 9 10; do grep -q 'baresip is ready' "$F/log" && break; sleep 0.5; done
    grep -q 'baresip is ready' "$F/log" || { cat "$F/log" >&2; exit 1; }
    printf 'user=1001\ndomain=%s:5072\nregister_seconds=0\ndisplay_name=Emulated\n' "$IP" > "$3/config/sip"
    "${T48_EMU_HOME:-/opt/t48-emu}/scripts/apply.sh" sip
    echo "far end at $IP:5072"
    ;;
*)
    echo "usage: far-end.sh start IMAGE_DIR PROFILE_DATA | stop" >&2; exit 2 ;;
esac
