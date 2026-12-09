# Frontend style brief: calm, one bright thing

Replaces the old "minimal navy and white, outlined cards" brief. The goal is a screen that is easy to scan and does not look
generated: few things on screen, one bright thing, plain words. Navy and white, Zilla Slab for headlines, Hanken Grotesk for
everything else.

## 1. Principles

1. **Cut first, then style.** One idea per screen, roughly 12 things at most. The pledge home shows the next interview and three
   brothers to book next; counts and the full list live in the Progress tab, a brother's free time in the Free time tab. Navigation:
   pledge = Home, Progress, Messages; brother = Home, Progress, Free time, Messages (plus Profile). If a screen feels crowded, move things to a tab.
2. **One bright thing per screen.** Pledge home: the navy next-interview block. Brother home: the next-interview block, with the requests to answer beside it.
3. **Rank by position and weight, not boxes.** Rows are separated by a 1px line. No cards inside cards, no shadows, no gradients.
4. **Status is always a word, and its color is printed on the thing it colors.** Done, Confirmed, Waiting for a reply, To book, Exempt. In the
   progress numbers each count carries its own colored rule and label, so nobody decodes a legend. A dot or bar may repeat the word, never replace it.
5. **Buttons name their target.** "Book Noah", "Confirm Maya", "Send request to Noah". Never "OK", "Submit" or a bare "Book".
6. **Each fact has one home, each action one path.** No second "Book an interview" button next to a list that books.
7. **Quiet feedback.** The result of an action shows in a small pill at the bottom left and fades after 5 seconds. Errors stay until clicked.
8. **Phone first for pledges.** Every screen works at 390px: one column, 44px tap targets, a bottom tab bar (the same tabs plus Profile).

## 2. Tokens (`client/src/index.css`)

| Token | Hex | Use |
|---|---|---|
| `--navy` | `#13294B` | the next-interview block, primary buttons, selected underline, confirmed dot |
| `--text` | `#0E1726` | body and names |
| `--muted` | `#4D586B` | secondary text (7.2:1) |
| `--ring` | `#6B7587` | to-book dots and field borders (4.65:1) |
| `--line` | `#D9DDE5` | row hairlines |
| `--green` | `#1E6B45` | done, and free time (6.4:1 on white). Always next to its word |
| `--tint` | `#DFE7F6` | spare tint, currently unused by the app screens |
| `--booked` | `#7C8CA8` | unused by the app screens since the progress redesign |
| `--amber` | `#8A5300` | "Waiting for you", requests in the free-time views, and the flag "Outside your free time" |
| `--ink` | `#8F2D2D` | unused. "Done" is green now |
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
- **Free-time editor**: free time is set per date. Desktop drags a rectangle across days and times (one range per day); a phone taps a half hour. Edits show at once and save in the background, in order; a failed save is undone on screen and reported in the status bar.
- **Dialogs** are for short confirmations and the brother details only.

## 5. Copy

Plain, like an upperclassman. One word per thing: interview, request, confirm, decline, cancel, reschedule, free time. No
exclamation marks, emoji or apologies. Say the 0 and 1 case ("1 request to answer", "No requests to answer"). An error is a fact plus what to do next.

## 6. Known gaps (read before you change the pledge flow)

- **The server does not enforce the interview order.** `client/src/screens/order.ts` hides older classes and locks the second class
  until the first is done or exempt, but `POST /bookings` still accepts any brother and `GET /profiles/:id/progress` returns every
  class. Add the rule to the database and the progress endpoint.
- **"Free Tue 8 PM" costs one request per brother.** `nextFree.ts` calls `userAvailability` for each brother not yet booked. The
  server should return `next_free` on each progress item.
- **Times show in the browser's time zone**, which is Eastern for the chapter. The booking page says which zone it is in.
- **Declined requests** turn back into "To book" for the pledge with no note. A note and an email to the pledge need server work.
- **Demo times** are generated relative to now but kept between 10 AM and 8 PM, so the demo never shows 1 AM interviews at night.
- **There is no router.** The tab is state in `Home.tsx` (`Tab` = home, progress, free), so there are no deep links and the browser Back
  button leaves the app.
- **A brother's Progress is built on the client.** It lists pledges with `GET /profiles?role=pledge&class_id=` for the class directly below
  the brother (`seq + 1`), plus any pledge who has booked them. Pledges two classes below only appear once they book. A server
  endpoint that returns who owes the brother an interview would be more exact.
- **Free time has two views** (list of day bars, drag grid) in `FreeTime.tsx`. A phone gets the list only. "Add free time" is a
  form (day, from, to) so it also works with a keyboard.
- `docs/01-main.png`, `02-day-panel-tooltip.png`, `03-settings-dialog.png` are from an earlier project and no longer match the app.
