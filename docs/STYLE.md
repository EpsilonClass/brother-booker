# Frontend style brief: minimal navy and white

The client follows the team's Figma mockups (Log In, Brother Dashboard, Set
Availability, Pledge Dashboard, Book a Brother): white pages, thin light-gray
outlines, rounded cards, bold headings, and a single navy accent.

**In one line:** white background, navy for anything you act on or that matters
most, light gray for structure, muted gray for secondary text.

## 1. Principles

1. **One accent color.** Navy is the only hue. Use it for primary buttons, badges,
   selected or booked time slots, and key numbers. Everything else is white or gray.
2. **Minimal.** Show the fewest numbers and labels that do the job. Details go in a
   dialog opened from a card, not on the main view.
3. **Cards in panels.** Each section is a bold heading above an outlined panel holding
   outlined cards.
4. **Quiet feedback.** The result of an action shows in a small navy pill at the
   bottom left (click to dismiss), not in modal alerts.

## 2. Color tokens (`client/src/index.css`)

| Token            | Hex       | Use |
|------------------|-----------|-----|
| `--navy`         | `#13294B` | primary buttons, badges, booked/selected slots, stat values, brand |
| `--navy-hover`   | `#1D3A66` | primary button hover |
| `--navy-300`     | `#9FB1D1` | requested slots, focus ring, card hover border |
| `--navy-100`     | `#DBE4F3` | free / available slots, tags |
| `--navy-50`      | `#F2F5FB` | hover fill for outline and ghost buttons and cards |
| `--text`         | `#111827` | body text |
| `--muted`        | `#8A93A3` | secondary text (locations, dates, hints) |
| `--border`       | `#DDE1E8` | panel, card and input outlines |
| `--border-strong`| `#B9C0CC` | grid outer edge and hour lines |
| `--line`         | `#E7EAF0` | dividers, half-hour lines |
| `--past`         | `#F5F6F8` | completed cards, past time slots |
| `--error`        | `#B42318` | error text (on `#FEF3F2`), the only non-navy hue |

## 3. Typography

- **Font:** Inter (variable), sans-serif.
- Page headings 30px bold ("Dashboard", "Upcoming"), section headings 24px bold
  ("Pending Requests", "My Availability"), sub-headings 17px semibold.
- Body 15px; small/meta 13px.
- Dates in cards are compact: `10/25 at 6:00 PM`.

## 4. Components

- **Panel:** 1px `--border`, 12px radius, 20px padding.
- **Person card:** outline person icon + name, then a muted line with location on
  the left and time on the right. Completed cards use the `--past` fill with no border.
  Clickable cards get a navy-50 fill on hover.
- **Buttons:** 8px radius, 38px tall. *Primary* is filled navy with white text;
  *default* is navy outline on white; *ghost* is text only. Accept/decline on requests
  are square icon buttons (check filled, X outlined).
- **Badge:** navy circle with a white count, next to a heading ("Pending Requests 2").
- **Stat card:** small muted label, big navy number (`15/34`), muted sub-line.
- **Inputs and selects:** 1px `--border`, 8px radius, navy border plus a soft navy ring on focus.
- **Week grid:** days across, half-hour rows down, hour labels on the left. Free is
  `--navy-100`, requested `--navy-300`, booked or selected `--navy`. Brothers drag down
  a day to add or remove free time; pledges click a shaded slot to choose a start time.
- **Dialog:** white, 16px radius, soft shadow over a navy scrim. Title is the heading;
  actions sit bottom-right with the primary action last.
- **Tooltip:** small navy box with white text.
- **Messages:** conversation list on the left (unread shown bold with a navy dot),
  chat on the right. Your messages are navy bubbles on the right; theirs are light gray
  on the left. Enter sends, Shift+Enter adds a line.

## 5. Don'ts

- No extra hues, gradients, or decorative icons beyond the person/check/X/chevron set.
- No dense tables on the main view. The meeting log table sits behind a toggle.
- No animations beyond simple hover color changes.
