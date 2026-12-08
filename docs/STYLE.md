# Frontend style brief: calm, one bright thing

Replaces the old "minimal navy and white, outlined cards" brief. The goal is a screen that is easy to scan and does not look
generated: few things on screen, one bright thing, plain words. Navy and white, Zilla Slab for headlines, Hanken Grotesk for
everything else.

## 1. Principles

1. **Cut first, then style.** One idea per screen, roughly 12 things at most. The pledge home shows the next interview and three
   brothers to book next; the full class list is one tap away. If a screen feels crowded, remove things.
2. **One bright thing per screen.** Pledge home: the navy next-interview block. Brother home: the request list.
3. **Rank by position and weight, not boxes.** Rows are separated by a 1px line. No cards inside cards, no shadows, no gradients.
4. **Status is always a word.** Done, Confirmed, Waiting for a reply, To book, Exempt. A dot or bar may repeat it, never replace it.
5. **Buttons name their target.** "Book Noah", "Confirm Maya", "Send request to Noah". Never "OK", "Submit" or a bare "Book".
6. **Each fact has one home, each action one path.** No second "Book an interview" button next to a list that books.
7. **Quiet feedback.** The result of an action shows in a small pill at the bottom left and fades after 5 seconds. Errors stay until clicked.
8. **Phone first for pledges.** Every screen works at 390px: one column, 44px tap targets, a bottom tab bar (Home, Messages, Profile).

## 2. Tokens (`client/src/index.css`)

| Token | Hex | Use |
|---|---|---|
| `--navy` | `#13294B` | the next-interview block, primary buttons, selected underline, confirmed dot |
| `--text` | `#0E1726` | body and names |
| `--muted` | `#4D586B` | secondary text (7.2:1) |
| `--ring` | `#6B7587` | to-book dots and field borders (4.65:1) |
| `--line` | `#D9DDE5` | row hairlines |
| `--tint` | `#DFE7F6` | free-time blocks |
| `--booked` | `#7C8CA8` | booked segments in the progress bar, requests in the free-time grid |
| `--amber` | `#8A5300` | only the flag "Outside your free time" |
| `--ink` | `#8F2D2D` | only the word "Done" in the full class list |
| `--error` | `#B42318` | errors only. Red never means done |

## 3. Type

- Zilla Slab 600/700 (italic 600): headlines and section titles. Headline 88px (48px on a phone) with one italic turn:
  "7 interviews *to go.*". Zilla's numerals are old-style, so times and counts are set in Hanken (`font-variant-numeric` is
  tabular on the page, plain on `h1`).
- Hanken Grotesk: body 17px, small 15px, the next-interview time 56px bold. Both fonts are self-hosted with Fontsource.
- Four sizes in normal use: display, 24px section title, 17px body, 15px caption.

## 4. Components

- **Buttons** are pills, 44px high (40px `sm` on desktop, 44px on a phone). Filled navy only for the main action of a screen; outlined for the rest.
- **Rows** (`.item`): name, a muted second line, one action at the right. Roster rows have fixed columns: name, status, when, action.
- **Tabs** underline the selected class; the underline's space is reserved so nothing shifts. A locked class is a disabled tab.
- **Booking** is a full-page sheet (`ScheduleDialog.tsx`): length, a day, a time chip, where (prefilled with the last place used), then "Send request to Noah".
- **Free-time editor**: free time is set per date. Desktop drags down a day; a phone taps a half hour.
- **Dialogs** are for short confirmations and the brother details only.

## 5. Copy

Plain, like an upperclassman. One word per thing: interview, request, confirm, decline, cancel, reschedule, free time. No
exclamation marks, emoji or apologies. Say the 0 and 1 case ("1 request to answer", "No requests to answer"). An error is a fact plus what to do next.

## 6. Known gaps (read before you change the pledge flow)

- **The server does not enforce the interview order.** `client/src/screens/order.ts` hides older classes and locks the second class
  until the first is done or exempt, but `POST /bookings` still accepts any brother and `GET /profiles/:id/progress` returns every
  class. Add the rule to the database and the progress endpoint, then mirror it in `demo.ts`.
- **"Free Tue 8 PM" costs one request per brother.** `nextFree.ts` calls `userAvailability` for each brother not yet booked. The
  server should return `next_free` on each progress item.
- **Times show in the browser's time zone**, which is Eastern for the chapter. The booking page says which zone it is in.
- **Declined requests** turn back into "To book" for the pledge with no note. A note and an email to the pledge need server work.
- **Demo times** are generated relative to now but kept between 10 AM and 8 PM, so the demo never shows 1 AM interviews at night.
- **There is no router.** Home, the full class list, messages and the free-time editor are state inside `Home.tsx`, `PledgeHome.tsx`
  and `BrotherHome.tsx`, so there are no deep links and the browser Back button leaves the app.
- `docs/01-main.png`, `02-day-panel-tooltip.png`, `03-settings-dialog.png` are from an earlier project and no longer match the app.
