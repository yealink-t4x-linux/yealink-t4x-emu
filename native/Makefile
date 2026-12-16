# SPDX-License-Identifier: AGPL-3.0-or-later
# Builds one emulator image from a firmware source tree, without changing it:
# libt48, t48-shell with the web screen backend (be_web.c in place of be_sim.c)
# and t48-audiod with the web sound backend (hw_web.c beside hw_null.c).
#
#   make FW=/path/to/yealink-t48s OUT=/path/to/image/bin
#
# Everything is built in OUT; nothing is written into FW.
FW ?= ../../yealink-t48s
OUT ?= build
CC ?= cc
AR ?= ar
HERE := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
FW := $(abspath $(FW))
OUT := $(abspath $(OUT))
CFLAGS ?= -O2

# ---- libt48: its own Makefile, its output in OUT
LIBT48 := $(OUT)/libt48/libt48.a

$(LIBT48):
	$(MAKE) -C $(FW)/libt48 CC="$(CC)" O=$(OUT)/libt48 $(OUT)/libt48/libt48.a \
		$(OUT)/libt48/examples/clock/clock $(OUT)/libt48/examples/tones/tones \
		$(OUT)/libt48/examples/lamps/lamps $(OUT)/libt48/examples/mic/mic $(OUT)/libt48/examples/fliptest/fliptest

# ---- the shell: every source but be_sim.c as it is; be_sim.c with its backend renamed
SHELL_FLAGS = $(CFLAGS) -std=gnu99 -Wall -Wextra -Wno-format-truncation -D_GNU_SOURCE -ffunction-sections -fdata-sections \
	-I$(FW)/shell -I$(FW)/libt48/include -I$(FW)/audiod/include -DT48_VERSION='"$(T48_VERSION)"'
SHELL_SRC := $(filter-out $(FW)/shell/be_sim.c,$(wildcard $(FW)/shell/*.c))

$(OUT)/shell/be_sim_script.o: $(FW)/shell/be_sim.c
	@mkdir -p $(@D)
	$(CC) $(SHELL_FLAGS) -Dbe_sim=be_sim_script -c -o $@ $<

$(OUT)/shell/be_web.o: $(HERE)/be_web.c
	@mkdir -p $(@D)
	$(CC) $(SHELL_FLAGS) -c -o $@ $<

$(OUT)/t48-shell: $(SHELL_SRC) $(OUT)/shell/be_sim_script.o $(OUT)/shell/be_web.o $(LIBT48)
	$(CC) $(SHELL_FLAGS) -Wl,--gc-sections -o $@ $(SHELL_SRC) $(OUT)/shell/be_sim_script.o $(OUT)/shell/be_web.o $(LIBT48)
	ln -sf t48-shell $(OUT)/t48-sim
	ln -sf t48-shell $(OUT)/t48-app
	ln -sf t48-shell $(OUT)/t48-config

# ---- the audio service: hw_null.c with its constructor renamed, and hw_web.c
AD := $(FW)/audiod
SPX := $(AD)/third_party/speexdsp
AUDIOD_FLAGS = $(CFLAGS) -Wall -Wextra -std=gnu99 -D_GNU_SOURCE -I$(AD) -I$(FW)/sip/modules/t48audio -I$(FW)/libt48/include -I$(SPX)
SPX_FLAGS = -O2 -fno-tree-vectorize -ffunction-sections -w -I$(SPX) -DFIXED_POINT -DUSE_KISS_FFT -DEXPORT=
SPX_OBJS := $(addprefix $(OUT)/audiod/spx/,mdf.o kiss_fft.o kiss_fftr.o fftwrap.o)
AUDIOD_SRC := $(filter-out $(AD)/hw_null.c $(AD)/audioctl.c,$(wildcard $(AD)/*.c))

$(OUT)/audiod/spx/%.o: $(SPX)/%.c
	@mkdir -p $(@D)
	$(CC) $(SPX_FLAGS) -c -o $@ $<

$(OUT)/audiod/hw_null_orig.o: $(AD)/hw_null.c
	@mkdir -p $(@D)
	$(CC) $(AUDIOD_FLAGS) -Dhw_null_new=hw_null_new_orig -c -o $@ $<

$(OUT)/audiod/hw_web.o: $(HERE)/hw_web.c
	@mkdir -p $(@D)
	$(CC) $(AUDIOD_FLAGS) -c -o $@ $<

$(OUT)/t48-audiod: $(AUDIOD_SRC) $(OUT)/audiod/hw_null_orig.o $(OUT)/audiod/hw_web.o $(SPX_OBJS)
	$(CC) $(AUDIOD_FLAGS) -Wl,--gc-sections -o $@ $(AUDIOD_SRC) $(OUT)/audiod/hw_null_orig.o $(OUT)/audiod/hw_web.o $(SPX_OBJS) -lm

$(OUT)/t48-audioctl: $(AD)/audioctl.c $(AD)/msg.c
	$(CC) $(AUDIOD_FLAGS) -o $@ $^

# ---- the web setup page, t48-web: its own Makefile, its output in OUT/web (a firmware without one: nothing)
$(OUT)/t48-web: $(LIBT48)
	$(MAKE) -C $(FW)/webconfig CC="$(CC)" O=$(OUT)/web LIB=$(LIBT48) T48_VERSION='$(T48_VERSION)' $(OUT)/web/t48-web
	cp $(OUT)/web/t48-web $@

web: $(if $(wildcard $(FW)/webconfig/Makefile),$(OUT)/t48-web)

all: $(OUT)/t48-shell $(OUT)/t48-audiod $(OUT)/t48-audioctl

.PHONY: all web
.DEFAULT_GOAL := all
