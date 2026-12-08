# Brother Booker: client

React + TypeScript + Vite. Calm navy-and-white design (Zilla Slab headlines, Hanken Grotesk text), following `docs/STYLE.md`.

```bash
npm install
npm run dev        # http://localhost:5173
```

## Demo mode vs. real backend

With no Supabase env vars, the app runs in **demo mode**: sample data in memory
(`src/lib/demo.ts`), and the sign-in screen offers "Pledge view" / "Brother view".
Nothing is saved.

To use the real backend, copy `.env.example` to `.env.local` and fill in the Supabase
URL and publishable key, then run the API (`cd ../server && npm run dev`, port 3000).
Vite proxies `/api` to it. Sign-in is by 6-digit emailed code; locally the code shows
up in Mailpit at http://127.0.0.1:54324.

## Layout

| Path | What |
|---|---|
| `src/index.css` | Theme tokens and every component style, including the phone layout (`@media`) |
| `src/ui/` | Buttons (pills), dialog, tooltip, icons |
| `src/lib/api.ts` | Typed client for the Hono API (`server/src/routes`), or the demo stand-in |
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
