#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Add the emulator's layers to a phone drawing, leaving the drawing itself as it is.

    tools/layer-faceplate.py MODEL IN.svg OUT.svg      MODEL: t48s or t46s

The drawing (an 800x500 T4xS front, as in web/models/README.md) gets:
  id="screen"   on its screen rectangle, where the page lays the live screen
  layer-lamps   lamps the page lights by name (data-lamp, data-colour); the drawing's
                own backlight-headset and backlight-mute are marked as lamps too
  layer-keys    a transparent shape over every key (data-key, as the firmware names keys):
                the page takes clicks there and shades a pressed key
  layer-handset marked data-hook: a click lifts or replaces the handset
Run again on a new drawing after it changes; the geometry below is the drawing's.
"""
import math, re, sys

model, src, dst = sys.argv[1:4]
svg = open(src).read()

def need(pattern):
    if not re.search(pattern, svg):
        sys.exit(f'{src}: not found: {pattern}')

# the screen, shaped as the display (T48S 800x480, T46S 480x272): T48S 365,18 334x200; T46S 424,46 220x125
screen = {'t48s': '<rect x="365" y="18" width="334" height="200"', 't46s': '<rect x="424" y="46" width="220" height="125"'}[model]
need(re.escape(screen))
svg = svg.replace(screen, screen.replace('<rect ', '<rect id="screen" '), 1)

# no maker's logo on the faceplate
svg = re.sub(r'\s*<text [^>]*>Yealink</text>', '', svg)

# fit the art: drop the fixed size, crop the empty margin
svg = re.sub(r'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 500" width="800" height="500">',
             f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="156 0 600 494" class="faceplate" data-model="{model}">', svg, 1)

# the drawing's own key backlights are lamps
svg = svg.replace('<circle id="backlight-headset"', '<circle id="backlight-headset" data-lamp="headset" data-colour="green"')
svg = svg.replace('<circle id="backlight-mute"', '<circle id="backlight-mute" data-lamp="mute" data-colour="red"')

# lamps the drawing has no element for: the message lamp in the tab at the top right, the speaker key's
msg_x = {'t48s': 688, 't46s': 684}[model]
msg_h = {'t48s': 12, 't46s': 24}[model]
lamps = f'''
  <!-- emulator: lamps, lit by the page (data-lamp: message, speaker, headset, mute) -->
  <g id="layer-lamps">
    <rect id="lamp-message" data-lamp="message" data-colour="red" x="{msg_x}" y="2" width="7" height="{msg_h}" rx="2" fill="transparent" />
    <circle id="lamp-speaker" data-lamp="speaker" data-colour="green" cx="652" cy="403" r="2.6" fill="#000000" />
  </g>
'''

def rect(name, x, y, w, h, rx, title):
    return f'    <rect class="key" data-key="{name}" x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}"><title>{title}</title></rect>\n'

def circle(name, cx, cy, r, title):
    return f'    <circle class="key" data-key="{name}" cx="{cx}" cy="{cy}" r="{r}"><title>{title}</title></circle>\n'

def sector(name, cx, cy, ro, ri, a0, a1, title):
    p = lambda r, a: f'{cx + r * math.cos(math.radians(a)):.2f},{cy + r * math.sin(math.radians(a)):.2f}'
    d = f'M{p(ro, a0)} A{ro},{ro} 0 0 1 {p(ro, a1)} L{p(ri, a1)} A{ri},{ri} 0 0 0 {p(ri, a0)} Z'
    return f'    <path class="key" data-key="{name}" d="{d}"><title>{title}</title></path>\n'

keys = ''
pad = [['1', '2', '3'], ['4', '5', '6'], ['7', '8', '9'], ['star', '0', 'hash']]
for r, row in enumerate(pad):
    for c, k in enumerate(row):
        keys += rect(k, 348 + 53 * c, 266 + 42 * r, 36, 24, 5, {'star': '*', 'hash': '#'}.get(k, k))
for name, a0, a1, title in [('up', -135, -45, 'Up'), ('right', -45, 45, 'Right'), ('down', 45, 135, 'Down'), ('left', 135, 225, 'Left')]:
    keys += sector(name, 568, 300, 41, 15, a0, a1, title + ' (arrow key)')
keys += circle('ok', 568, 300, 14, 'OK (Enter)')
keys += circle('x', 568, 365, 12, 'X: back; hold for Home (Esc)')
keys += rect('voldown', 528, 396, 41, 22, 4, 'Volume down (-)')
keys += rect('volup', 569, 396, 41, 22, 4, 'Volume up (+)')
keys += circle('headset', 656, 277, 13, 'Headset (E)')
keys += circle('mute', 698, 277, 13, 'Mute (M)')
keys += rect('message', 642, 308, 32, 22, 4, 'Message (V)')
keys += rect('hold', 682, 308, 32, 22, 4, 'Hold (O)')
keys += rect('redial', 642, 350, 32, 22, 4, 'Redial (R)')
keys += rect('transfer', 682, 350, 32, 22, 4, 'Transfer (T)')
keys += rect('speaker', 642, 392, 72, 22, 4, 'Speakerphone (S)')
if model == 't46s':
    for i in range(4):
        keys += rect(f'soft{i + 1}', 429 + 58 * i, 188, 36, 12, 6, f'Soft key {i + 1} (F{i + 1})')
    for i in range(5):
        keys += rect(f'line{i + 1}', 369, 55 + 22 * i, 34, 12, 6, f'Line key {i + 1} (the firmware does not use line keys yet)')
        keys += rect(f'line{i + 6}', 665, 55 + 22 * i, 34, 12, 6, f'Line key {i + 6} (the firmware does not use line keys yet)')
    # the line keys' own lamps, for when the firmware drives them
    for side, n0 in (('left', 1), ('right', 6)):
        for i in range(1, 6):
            svg = svg.replace(f'<rect id="led-line-{side}-{i}"', f'<rect id="led-line-{side}-{i}" data-lamp="line{n0 + i - 1}" data-colour="green"')

layer_keys = f'''
  <!-- emulator: a transparent shape over every key (data-key, as the firmware names keys) -->
  <g id="layer-keys">
{keys}  </g>
'''
need(r'<g id="layer-handset"')
svg = svg.replace('<g id="layer-handset"', lamps + layer_keys + '\n  <g id="layer-handset" data-hook="1"', 1)
svg = svg.replace('<g id="layer-handset" data-hook="1" filter="url(#handsetShadow)">',
                  '<g id="layer-handset" data-hook="1" filter="url(#handsetShadow)">\n    <title>Handset: click to lift or put down (Space)</title>', 1)
open(dst, 'w').write(svg)
print(f'{dst}: {keys.count("data-key")} keys')
