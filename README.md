# Brother Booker

Interview scheduling for Kappa Theta Pi at Northeastern. Pledges book interviews with
brothers; brothers set their free time and confirm or decline requests.

| Folder | What | More |
|---|---|---|
| `client/` | React + TypeScript + Vite frontend | [client/README.md](client/README.md) |
| `server/` | Hono API on Node (port 3000) | [server/README.md](server/README.md) |
| `supabase/` | Database: migrations, security rules, tests | [supabase/README.md](supabase/README.md) |
| `docs/` | Frontend style guide, known gaps and reference screenshots | [docs/STYLE.md](docs/STYLE.md) |

The client always talks to the real API and Supabase; there is no offline or sample-data mode.

---

## Running locally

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

Sign in with your roster email. The sign-in link arrives in **Mailpit**
(http://127.0.0.1:54324), not your real inbox.

### Troubleshooting

| Problem | Fix |
|---|---|
| Still seeing the Pledge view / Brother view buttons | `.env.local` is missing or wasn't loaded. Check the variable names and restart `npm run dev` |
| "This email is not on the KTP roster." | Add the email to `public.roster` (step b). It must end in `@northeastern.edu` |
| No email in Mailpit | Wait a few seconds and refresh. Locally only a couple of login emails are allowed per hour (`email_sent` in `config.toml`) |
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

Run these against the full stack (see "Running locally") before merging.

**Pledge**
- [ ] The LCD counts down to the next confirmed interview. Who, where and when are shown below it
- [ ] Hovering a cell in the Brothers grid shows a tooltip. Clicking one shows that brother on the right, and `Esc` clears it
- [ ] Grid / List toggle and the Class filter work
- [ ] **Book interview...** (or `B`) → only free times are offered → OK → the brother turns *Pending* and the status bar confirms it
- [ ] Reschedule and Cancel (asks for confirmation) update the screen

**Brother**
- [ ] Confirm / Decline a request. It leaves the Requests tab and shows under Upcoming / History
- [ ] Dragging across days and times on the Free time grid adds free time right away (before the save finishes). Starting a drag on free time removes it, skipping interviews. Past cells can't be edited
- [ ] `<` / `>` move between weeks, and **Today** jumps back
- [ ] **Mark done** only turns on once the interview has started

**Both**
- [ ] **Profile...** (or `F2`) edits the bio
- [ ] **Sign out** returns to the sign-in screen

## Deploying to Vercel

The client and the API deploy as **one** Vercel project from the repo root (`vercel.json`):

- Install and build both: `server/` with `tsc` → `server/dist/`, then `client/` with Vite → `client/dist/`.
- `client/dist/` is served as the site. `api/index.mjs` is the API as one Vercel Function: plain
  JavaScript that loads `server/dist/app.js`, so Vercel never compiles the TypeScript itself.
- `/api/*` is rewritten to that function, so the client's default API base (`/api`) is the same
  origin: no `VITE_API_URL`, no CORS setup.
- A daily cron calls `GET /api/jobs/expire-pending` with `Authorization: Bearer $CRON_SECRET`.
  Hobby plans allow daily crons only; on Pro it can run hourly.

Project settings: **Root Directory empty (the repo root)**, no framework preset, no build/install
overrides (vercel.json has them). Environment variables, all in the one project:

| For | Variables |
|---|---|
| Client (baked in at build) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` |
| API | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `APP_URL` (the site's own URL, used in email links), `CRON_SECRET`, and optionally `MAILJET_API_KEY`, `MAILJET_SECRET_KEY`, `MAIL_FROM_EMAIL` for booking emails |

Supabase settings that point at the deployment (Authentication → URL Configuration): Site URL =
`APP_URL`, and `APP_URL` (plus `http://localhost:5173` for local testing) under Redirect URLs, so
sign-in links return to the site. Sign-in emails are Supabase's own Magic Link email; the Send
Email hook (`/api/hooks/send-email`) is off.

