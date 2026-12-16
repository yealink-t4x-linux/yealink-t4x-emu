#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# The emulator's stand-in for the phone's t48-apply, which the shell and the web
# setup page run with the name of a settings file that has changed. On the phone it
# restarts the phone service, brings the network up again, turns SSH and the web
# page on or off. Here there is nothing to restart: the bridge watches the access
# settings itself and starts t48-web when the page is turned on.
echo "t48-apply (emulator): $*" >&2
exit 0
