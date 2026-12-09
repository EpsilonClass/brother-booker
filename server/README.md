```
npm install
npm run dev
```

```
open http://localhost:3000
```

## Deploying to Vercel

`vercel.json` deploys the API as one Vercel Function:

- Vercel runs `npm ci` and `npm run build` (`tsc` → `dist/`). `api/index.js` is plain JavaScript
  that loads `dist/app.js`, so Vercel never compiles the TypeScript itself.
- `/api/*` is rewritten to that function; the app routes on the original path.
- `public/` holds `robots.txt` only. Vercel requires a non-empty output directory without a framework preset.
- A daily cron calls `GET /api/jobs/expire-pending`. Vercel sends `Authorization: Bearer $CRON_SECRET`
  when `CRON_SECRET` is set. Hobby plans allow daily crons only; on Pro you can make it hourly.

Project settings: **Root Directory `server`**, no framework preset (vercel.json sets it). Environment
variables: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `APP_URL` (the client's
public URL), `CORS_ORIGINS` (if more than `APP_URL`), `CRON_SECRET`, `MAILJET_API_KEY`,
`MAILJET_SECRET_KEY`, `MAIL_FROM_EMAIL`, `SEND_EMAIL_HOOK_SECRET`. Vercel sets `NODE_ENV=production`.

`npm start` (`src/index.ts`, a long-running Node server) is still there for local use and other hosts.
