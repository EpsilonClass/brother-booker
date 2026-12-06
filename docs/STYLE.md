# Frontend style brief: grayscale Win9x look

Use this as the visual spec for the new app's frontend. It describes the look of
an existing desktop app (mat-track). Reference screenshots are in this folder:

- `01-main.png`: the main window (header strip, Timer, Overview, History heatmap, status bar)
- `02-day-panel-tooltip.png`: list view, row buttons, checkboxes, tooltip, selected cell
- `03-settings-dialog.png`: a modal dialog with group boxes, number fields, checkboxes, OK/Cancel

**In one line:** Windows 95/98 chrome, strictly grayscale, with a monospace
font, black LCD-style "display wells" for the main data, and a minimal,
uncluttered layout.

---

## 1. Principles

1. **Grayscale only.** No hues anywhere: no blue title bars, no colored accents, no
   colored charts. Show emphasis with contrast (black on silver, white on black).
2. **Everything is beveled.** Raised (buttons, toolbars) or sunken (inputs, lists,
   wells). No rounded corners, gradients, blur or soft shadows. Lines are hard 1px lines.
3. **Minimal.** Show the fewest numbers and labels that do the job. No hint text, no
   decorative icons, no extra stats "just in case". Put details in a secondary
   panel or tooltip, not in the main view.
4. **Fixed, calm layout.** Panels sit in a fixed grid at the default window size and
   never move or reflow when the window is resized. A bigger window just leaves empty
   space (content stays left/top aligned). The minimum window size equals the default size.
5. **Crisp pixels.** Bevel lines snap to whole pixels at any DPI scale, while
   padding and sizes scale exactly.

## 2. Color palette

Light theme (default): the classic Win9x system grays.

| Token           | Hex       | Use |
|-----------------|-----------|-----|
| `face`          | `#C0C0C0` | window and panel background |
| `button`        | `#D4D4D4` | button face (slightly lighter than `face`) |
| `button-hot`    | `#DCDCDC` | button face on hover |
| `highlight`     | `#FFFFFF` | outer top-left edge of a raised bevel |
| `light`         | `#DFDFDF` | inner top-left edge; also the active-toggle face |
| `shadow`        | `#808080` | inner bottom-right edge; borders, separators |
| `dark-shadow`   | `#0A0A0A` | outer bottom-right edge; default-button outline |
| `text`          | `#000000` | text |
| `text-disabled` | `#808080` | disabled text (embossed: see §5) |
| `field`         | `#FFFFFF` | inside of inputs, lists, combos, tooltips |
| `well`          | `#000000` | "display wells" (big readouts, charts), dialog title bar |
| `well-text`     | `#FFFFFF` | text on wells |
| `label-muted`   | `#808080`-ish | secondary labels in key/value pairs (e.g. "Total") |

Inside a black well, use this ramp for data intensity (heatmap levels):

| Level | Hex       | Meaning |
|-------|-----------|---------|
| 0     | `#111111` + `#2E2E2E` 1px outline | empty / nothing |
| 1     | `#3A3A3A` | low |
| 2     | `#6E6E6E` | medium |
| 3     | `#B0B0B0` | high |
| 4     | `#FFFFFF` | goal met / max |

Well labels: `#9A9A9A` normal, `#555555` dimmed (future/inactive), `#FFFFFF` highlighted (today/selected).

Optional dark ("inverted") variant, same bevel logic: face `#333333`, button `#424242`,
hot `#4D4D4D`, highlight `#8C8C8C`, light `#545454`, shadow `#1A1A1A`, dark-shadow `#000`,
text `#FFF`, field `#000`.

Modal backdrop: black at 35% opacity over the whole window.

## 3. Typography

- **Font:** IBM Plex Mono (Regular) everywhere. It is monospace, so labels, numbers
  and columns line up.
- **Sizes:** 16px base, 13px small (legend, fine print), 96px for the hero LCD readout (e.g. `50:00`).
- Sentence case for labels ("Daily goal", "Add session..."). Buttons that open a
  dialog end in `...` (Win9x convention). Status words in caps are fine for state
  (`READY`, `LVL 16`, `NEW RECORD: ...`).
- Numbers are compact: `4h 3m`, `224h 53m`, `13,493 / 14,450 XP`, `5h 11m on Oct 26, 2026`.

## 4. Bevels (the core of the look)

Every bevel is two 1px rings drawn as filled strips (top/left in one color,
bottom/right in another):

| Style   | Outer ring (TL / BR)        | Inner ring (TL / BR)       | Used for |
|---------|-----------------------------|----------------------------|----------|
| Raised  | highlight / dark-shadow     | light / shadow             | buttons, toolbars, dialogs, list headers |
| Pressed | dark-shadow / highlight     | shadow / light             | button held down, active toggle |
| Sunken  | shadow / highlight          | dark-shadow / light        | inputs, combos, lists, wells, checkboxes |
| Status  | shadow / highlight (1 ring) | none                       | status bar cells (shallow) |
| Etched  | shadow / highlight          | highlight / shadow         | group box outline |

CSS equivalents (good enough for a web frontend):

```css
.raised  { box-shadow: inset -1px -1px #0a0a0a, inset 1px 1px #fff,
                       inset -2px -2px #808080, inset 2px 2px #dfdfdf; }
.pressed { box-shadow: inset -1px -1px #fff, inset 1px 1px #0a0a0a,
                       inset -2px -2px #dfdfdf, inset 2px 2px #808080; }
.sunken  { box-shadow: inset -1px -1px #fff, inset 1px 1px #808080,
                       inset -2px -2px #dfdfdf, inset 2px 2px #0a0a0a; }
.status  { box-shadow: inset -1px -1px #fff, inset 1px 1px #808080; }
.etched  { border: 1px solid #808080; box-shadow: 1px 1px 0 #fff, inset 1px 1px 0 #fff; }
```

(The open-source `98.css` library is close in spirit. If you use it, strip its
blue title bars and any color, and switch the font to IBM Plex Mono.)

## 5. Components

**Push button:** `button` face, Raised bevel, min width 75px, padding 10px/5px.
- Hover: face becomes `button-hot`, and a 1px **dotted focus rectangle** (alternating
  1px on/off, text color) appears 4px inside the edge.
- Pressed: Pressed bevel, label shifts 1px down-right.
- Disabled: embossed text: gray `#808080` text with a white copy offset +1px/+1px behind it.
- Default/primary action (e.g. `Start`, `OK`): an extra 1px black outline around the button.

**Toggle / segmented buttons** (e.g. `Year | Month | Week`): buttons touch with no gap.
The active one stays Pressed with a `light` face.

**Pager arrows:** small square `<` and `>` buttons beside a plain text label ("Past 12 months").

**Group box:** Etched 2-line frame. The caption sits *on* the top edge, 8px from the left,
on a patch of `face` color so it interrupts the line. Content is inset 16px horizontally and
14px vertically. Every panel is a group box ("Timer", "Overview", "Day", "History", and in
dialogs "Goals", "Timer", "Alerts").

**Text / number input:** white `field`, Sunken bevel, no border radius. Unit text
sits to the right in plain text ("minutes", "sessions").

**Combo box:** white sunken field plus a Raised square arrow button (▼) flush inside the right end.
The dropdown list is a white field.

**Checkbox:** white sunken square with a thick 2-stroke black check mark.

**List view / table:** Raised header cells (face color, left-aligned text) over a white
sunken scrolling field. Rows are plain text. Row actions are small `Edit...` buttons in the
last column. Selection is a mid-gray band (`light` or `shadow`). No zebra striping.

**Progress bar:** white sunken field filled with **separate black blocks** (2px gaps),
not a smooth fill. Used for the XP bar.

**Toolbar / header strip:** a full-width Raised strip with items in one row, split by
**etched vertical separators** (1px shadow + 1px highlight). The primary settings button
sits at the far right.

**Display well / LCD readout:** a black Sunken box with large white monospace text centered,
for the main number (timer). Charts and heatmaps also sit in a black well, with gray labels.

**Banner / notice:** one line of white text on a black sunken strip, e.g. `NEW RECORD: ...`.
Click to dismiss.

**Modal dialog:** Raised frame on `face`. Title bar is a **black** strip (not Win9x blue)
with white text, inset 3px, with no close/minimize buttons. Body is group boxes stacked vertically,
then `OK` (default) and `Cancel` bottom-left. Centered, not draggable, dims the window behind.

**Tooltip:** white box, 1px near-black border, padding 8px/6px, plain text, minimal
content (e.g. "3 sessions on Nov 2, 2026").

**Status bar:** pinned to the bottom of the window. A row of shallow Status-bevel cells
with a 3px gap. The first cells fit their text ("Ready"); the last one stretches.

**Key/value readouts** (Overview panel): two columns per block, a muted gray label on the
left and a black value on the right, a bold-ish heading line above ("This week, Nov 30 - Dec 6",
"Records"). No borders between rows.

**Data cells / heatmap:** square cells with a small gap, shaded by the 5-level ramp. "Today"
gets a thin ring. The selected cell gets a thicker ring (with an inner black edge so it still reads on
white). Legend at bottom-right: `Less ■■■■■ More` in small text. Totals footer at bottom-left
(`Total 224h 53m   Daily avg 36m`): gray label, white value.

## 6. Spacing and layout

- Window padding 16 x 14px; frame padding 10 x 5px; item spacing 8px; inner spacing 6px.
- Scrollbars 16px, square, Win9x-style (light track, face-colored thumb).
- All corner radii are **0**.
- Main window: 1100 x 700 default (= minimum). Layout used in the reference:
  - Top: full-width header toolbar (level + XP bar | streak | grade | ... | `Settings...`).
  - Middle row: fixed-width left panel (Timer), and a right panel of the same height (Overview/Day detail).
  - Below: full-width panel (History), with its own toolbar row (view toggles, pager, filter
    combo at the far right) above a black well.
  - Bottom: status bar.
- Panels have fixed sizes. Don't stretch them to fill a larger window.
- Support HiDPI: scale padding and sizes by the display scale, but round bevel line widths
  to whole pixels.

## 7. Interaction conventions

- Keyboard shortcuts for primary actions (e.g. Space start/pause, Esc stop, F2/F3 dialogs,
  Ctrl+Q quit). Ignore them while a text field has focus or a dialog is open.
- Ask for confirmation before destructive actions or closing during active work.
- Feedback goes in the status bar or a banner, not in toasts or pop-up animations.
- No animations or transitions. State changes are instant, like a 90s desktop app.

## 8. Don'ts

- No color, gradients, rounded corners, drop shadows, glassmorphism, or icons-as-decoration.
- No hint/help text under fields, no empty-state illustrations.
- Don't add extra charts or stats beyond what's asked. Prefer plain shaded cells and
  a couple of totals.
- No responsive reflow that moves panels around.
