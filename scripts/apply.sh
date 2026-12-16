#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# The emulator's stand-in for the phone's t48-apply, which the shell and the web
# setup page run with the name of a settings file that has changed. On the phone it
# restarts the phone service, brings the network up again, turns SSH and the web
# page on or off. Here:
#   sip   baresip stops; the bridge starts t48-sip again, which reads the accounts afresh
#   web   nothing: the bridge watches the access settings itself and starts t48-web
#   else  nothing to restart
echo "t48-apply (emulator): $*" >&2
case "$1" in
    sip*) pkill -f -- "-f ${T48_EMU_RUN:-/run/t48-emu}/sip" 2>/dev/null || true ;;
esac
exit 0
