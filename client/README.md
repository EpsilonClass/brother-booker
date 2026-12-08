# Brother Booker: client

React + TypeScript + Vite. Minimal navy and white design based on the Figma mockups, following `docs/STYLE.md`.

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
| `src/index.css` | Theme tokens, bevels and every component style |
| `src/ui/` | Buttons, group boxes, combos, progress bar, dialog, tooltip |
| `src/lib/api.ts` | Typed client for the Hono API (`server/src/routes`), or the demo stand-in |
| `src/lib/types.ts` | Response shapes; keep in sync with the server |
| `src/screens/Login.tsx` | Emailed-code sign-in |
| `src/screens/PledgeHome.tsx` | Next interview, overview / brother detail, brothers grid by class |
| `src/screens/BrotherHome.tsx` | Next interview, requests list, weekly availability grid |
| `src/screens/ScheduleDialog.tsx` | Book / reschedule; only offers times inside the brother's availability |

Keyboard: `B` book interview (pledges), `Esc` clear selection / close dialog, `F2` profile.
