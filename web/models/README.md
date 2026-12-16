# Faceplates

One drawing for each phone the emulator can be:

| Model | Drawing | Screen | Touch | Extra keys |
|---|---|---|---|---|
| T48S | `t48s.svg` | 800×480 | yes | none |
| T46S | `t46s.svg` | 480×272 | no | 5 line keys each side of the screen, 4 soft keys under it |

`MODEL.drawing.svg` is the artwork as drawn. `MODEL.svg` is the same artwork with the emulator's layers added by `tools/layer-faceplate.py`. The page loads `MODEL.svg`.

## Redrawing a phone

1. Save the new artwork over `MODEL.drawing.svg`.
2. If keys, the screen or the tab at the top right have moved, change their positions in `tools/layer-faceplate.py`. Each key's shape there is the key's place in the drawing.
3. `tools/layer-faceplate.py MODEL web/models/MODEL.drawing.svg web/models/MODEL.svg`
4. Reload the page.

Or add the layers by hand in an editor; the page only looks for the names below.

## What the page looks for

| Name | What it is | What the page does |
|---|---|---|
| `id="screen"` | the screen's rectangle | Lays the live screen over it, fitted to the screen's shape, and makes the rest black. |
| `data-key="NAME"` | any shape over a key | Clicks press and release the key. The `.key` class shades it while it's held (`fill: transparent`, darker when down). |
| `data-lamp="NAME"` with `data-colour="green"` or `"red"` | any shape that is a lamp | Adds `lit` while the phone has the lamp on, and `blink` or `slow` while it flashes. A lamp an app dims gets an opacity. Draw it dark; the page fills it with the colour when lit. |
| `data-hook` | the handset | A click lifts or replaces it. The `lifted` class on the `<svg>` moves it off the cradle. |

The page also loads the drawing inline, so its own `<defs>` (gradients, filters) work as usual.

### Key names

As the firmware's simulator names them: `0`–`9`, `star`, `hash`, `up`, `down`, `left`, `right`, `ok`, `x`, `volup`, `voldown`, `headset`, `mute`, `message`, `hold`, `redial`, `transfer`, `speaker`. The T46S also has `soft1`–`soft4` and `line1`–`line10` (left side 1–5 from the top, right side 6–10). The firmware doesn't use line keys yet, so pressing them does nothing.

### Lamp names

`message` (the red lamp at the top right), `speaker`, `headset` and `mute`. The T46S's line-key lamps are marked `line1`–`line10` for when the firmware drives them.

### Layers in the drawings here

`layer-phone-base` (the artwork, including `layer-key-backlights` and `layer-line-key-leds`), then `layer-lamps`, `layer-keys` and `layer-handset`. Keys sit above the artwork so they take the clicks; the handset sits on top so it can be lifted over everything.
