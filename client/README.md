# Brother Booker: client

React + TypeScript + Vite. Calm navy-and-white design (Zilla Slab headlines, Hanken Grotesk text), following `docs/STYLE.md`.

```bash
npm install
npm run dev        # http://localhost:5173
```

## Configuration

The app needs a backend: copy `.env.example` to `.env` and fill in the **hosted** Supabase
project URL and publishable key (the app shows a "Not configured" page without them, or
if the URL is a local address), then run the API
(`cd ../server && npm run dev`, port 3000). Vite proxies `/api` to it in dev. For a
production build where the API lives on another origin, set `VITE_API_URL` (for example
`https://api.example.org/api`) and add the client's origin to the server's `CORS_ORIGINS`.

Sign-in is by 6-digit emailed code; locally the code shows up in Mailpit at
http://127.0.0.1:54324.

## Layout

| Path | What |
|---|---|
| `src/index.css` | Theme tokens and every component style, including the phone layout (`@media`) |
| `src/ui/` | Buttons (pills), dialog, tooltip, icons |
| `src/lib/api.ts` | Typed client for the Hono API (`server/src/routes`) |
| `src/lib/auth.ts` | Emailed-code sign-in, sign-out, session and access-token helpers (Supabase Auth) |
| `src/lib/realtime.ts` | Supabase Realtime hooks: inbox, conversation, online presence |
| `src/lib/types.ts` | Response shapes; keep in sync with the server |
| `src/lib/time.ts` | Date and time formatting (browser local time) |
| `src/screens/Login.tsx` | Emailed-code sign-in |
| `src/screens/Home.tsx` | Top bar, tabs (Home, Progress, Free time for brothers, Messages) and profile |
| `src/screens/PledgeHome.tsx` | Pledge Home (next interview, "Book next") and Progress (counts and every brother in a class) |
| `src/screens/order.ts` | The interview-order rule (two classes above, second locked) applied in the client |
| `src/screens/nextFree.ts` | "Free Tue 8 PM": asks each brother's availability until the server returns `next_free` |
| `src/screens/BrotherHome.tsx` | Brother Home (requests, next interview) and Progress (pledges done, coming up, waiting) |
| `src/screens/FreeTime.tsx` | Free time tab: list of day bars or the drag week grid, plus the add-free-time form |
| `src/screens/ScheduleDialog.tsx` | Full-page booking and reschedule sheet |
| `src/screens/Messages.tsx` | Conversations (list and chat; one at a time on a phone) |

Keyboard: `B` books the first brother under "Book next" (pledge home), `Esc` closes a dialog or the booking page.
