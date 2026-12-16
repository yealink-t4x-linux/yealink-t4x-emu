# SPDX-License-Identifier: AGPL-3.0-or-later
# UberSDR in the emulator: build the PC version with the phone's https:// and
# wss:// (mbedTLS), so it can read the public receiver list and use receivers
# over TLS. The app's own PC build leaves TLS out. Read by build-image.sh.
$(O)/host/$(APP)/$(APP): CFLAGS += -DUBER_TLS
$(O)/host/$(APP)/$(APP): LDLIBS += -lmbedtls -lmbedx509 -lmbedcrypto
