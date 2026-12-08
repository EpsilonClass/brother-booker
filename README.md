# Brother Booker

Interview scheduling for Kappa Theta Pi at Northeastern. Pledges book interviews with
brothers; brothers set their free time and confirm or decline requests.

| Folder | What | More |
|---|---|---|
| `client/` | React + TypeScript + Vite frontend | [client/README.md](client/README.md) |
| `server/` | Hono API on Node (port 3000) | [server/README.md](server/README.md) |
| `supabase/` | Database: migrations, security rules, tests | [supabase/README.md](supabase/README.md) |
| `docs/` | Frontend style guide, known gaps and reference screenshots | [docs/STYLE.md](docs/STYLE.md) |

There are two ways to run it:

1. **Frontend only, with fake data.** Needs Node only. Use this to work on the UI.
2. **Full stack locally.** Needs Docker. Use this to test the real backend, logins and database rules.

---

## 1. Frontend only (demo mode)

Needs Node 22+.

```bash
cd client
npm install
npm run dev
```

Open http://localhost:5173 and click **Pledge view** or **Brother view**. That's it: no
backend, no accounts, no `.env`.

### How demo mode works

When `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` aren't set, the app uses
`client/src/lib/demo.ts` instead of the real API. It implements the same interface as the
real client (`client/src/lib/api.ts`), so every screen works the same way. The
difference is that the data lives in memory.

- **Nothing is saved.** Refreshing the page resets all data. Your chosen view (pledge or
  brother) is remembered for the browser tab. **Sign out** takes you back to the chooser.
- **The data is the same every time.** It's generated from a fixed seed, and times are
  relative to now, so there's always an interview a few hours away to count down to.
- **It follows the server's rules.** You can only book inside a brother's availability,
  you can't double-book, you get one interview per brother, and only pledges can book.
  If you try to break a rule you get the same error message the server would send.
  Rule changes in `server/src/routes/bookings.ts` should be copied into `demo.ts`.

What's in the fake data:

| | |
|---|---|
| Classes | Alpha, Beta, Gamma, Delta, Epsilon |
| Brothers | 34 across Alpha–Delta (6 / 8 / 9 / 11), each with some free time over the next 2 weeks |
| Pledges | 12, all Epsilon |
| **Pledge view** | The pledge sees Delta only (the class directly above Epsilon): 3 done, 1 exempt, 2 confirmed, 1 waiting for a reply, 1 declined (back to "to book"), 3 more to book. Gamma is locked until Delta is finished. Alpha and Beta are never shown. The server still returns every class; `client/src/screens/order.ts` applies the order rule |
| **Brother view** | A Delta brother: 6 pledges done, 2 confirmed upcoming, 3 pending requests, 1 pledge who has not asked yet (12 Epsilon pledges in all) |
| Times | Generated relative to now, but moved into 10 AM to 8 PM local, so the demo never shows 1 AM interviews when opened late at night |
| Messages | 2 unread conversations (only the count is shown) |

To force demo mode even when Supabase is configured, set `VITE_DEMO=true` in
`client/.env.local`.

---

## 2. Full stack locally

Needs Docker Desktop running, plus Node 22+.

### a. Start the database

From the repo root:

```bash
cd server && npm install && cd ..
./server/node_modules/.bin/supabase start
./server/node_modules/.bin/supabase status     # prints the URL and keys you need below
```

This applies every migration and turns on the auth hooks (`supabase/config.toml`). Local
services:

| | |
|---|---|
| API | http://127.0.0.1:54321 |
| Studio (dashboard) | http://127.0.0.1:54323 |
| Mailpit (login emails) | http://127.0.0.1:54324 |

### b. Add yourself to the roster

Only roster emails ending in `@northeastern.edu` can sign in. In Studio → SQL editor:

```sql
insert into public.roster (email, full_name, class_id, role, is_admin)
select 'you@northeastern.edu', 'Your Name', id, 'pledge', false   -- or 'brother'
from public.pledge_classes where name = 'Epsilon';                -- Alpha..Epsilon
```

The local database starts empty. To try a full booking you need at least one pledge and one
brother. Add two roster rows, then sign in as each one in separate browsers (or a private
window).

### c. Run the API

Create `server/.env`. It's git-ignored, so never commit it.

```bash
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_PUBLISHABLE_KEY=<publishable key from `supabase status`>
SUPABASE_SECRET_KEY=<secret key from `supabase status`>
APP_URL=http://localhost:5173
```

```bash
cd server
npm run dev      # http://localhost:3000, check http://localhost:3000/api/health
```

Leaving out the Mailjet keys is fine: emails are printed to the server console instead of sent.

### d. Run the frontend against it

```bash
cd client
cp .env.example .env.local      # fill in VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY
npm run dev
```

Vite forwards `/api` to `localhost:3000`, so there's no CORS setup. Restart `npm run dev`
after changing `.env.local`.

Sign in with your roster email. The 6-digit code arrives in **Mailpit**
(http://127.0.0.1:54324), not your real inbox.

### Troubleshooting

| Problem | Fix |
|---|---|
| Still seeing the Pledge view / Brother view buttons | `.env.local` is missing or wasn't loaded. Check the variable names and restart `npm run dev` |
| "This email is not on the KTP roster." | Add the email to `public.roster` (step b). It must end in `@northeastern.edu` |
| No code in Mailpit | Wait a few seconds and refresh. Locally only a couple of login emails are allowed per hour (`email_sent` in `config.toml`) |
| Every request fails with 401/403, or network errors | The API isn't running, or `server/.env` points at the wrong Supabase |
| Pledge sees no open times | The brother hasn't added availability. Sign in as the brother and drag across the Availability grid |
| Start over with a clean database | `./server/node_modules/.bin/supabase db reset` (wipes all data, re-runs migrations) |

---

## Testing

### Database tests

The security rules (who can read and write what) are tested with pgTAP in
`supabase/tests/database/`. With the local database running:

```bash
./server/node_modules/.bin/supabase test db
```

Add a test for every new table or rule. Write it first and watch it fail (see
[supabase/README.md](supabase/README.md)).

### Type checks and lint

There are no unit tests for the client or server yet. These catch most mistakes:

```bash
cd client && npm run build && npm run lint    # build runs the TypeScript check first
cd server && npm run build                    # TypeScript check
```

### Manual test checklist

Demo mode is fastest for UI work. Run the same steps against the full stack before
merging backend changes.

**Pledge**
- [ ] The LCD counts down to the next confirmed interview. Who, where and when are shown below it
- [ ] Hovering a cell in the Brothers grid shows a tooltip. Clicking one shows that brother on the right, and `Esc` clears it
- [ ] Grid / List toggle and the Class filter work
- [ ] **Book interview...** (or `B`) → only free times are offered → OK → the brother turns *Pending* and the status bar confirms it
- [ ] Reschedule and Cancel (asks for confirmation) update the screen

**Brother**
- [ ] Confirm / Decline a request. It leaves the Requests tab and shows under Upcoming / History
- [ ] Dragging across a row in Availability adds free time. Dragging across free time removes it. Past cells can't be edited
- [ ] `<` / `>` move between weeks, and **Today** jumps back
- [ ] **Mark done** only turns on once the interview has started

**Both**
- [ ] **Profile...** (or `F2`) edits the bio
- [ ] **Sign out** returns to the sign-in screen
