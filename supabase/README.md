# Database (Supabase)

Everything about the database lives here: tables, security rules, functions and tests.

## Rules
- **Never change the database in the Supabase dashboard.** Make a new migration file instead, open a PR, get it reviewed.
- Every new table: turn on row level security, `revoke all` from `anon, authenticated`, grant back only what's needed, and make every policy require `public.is_active_member()`.
- Add a test in `tests/database/` for every new rule. Write it first and watch it fail.

## Migrations (run in this order)
| File | What it is |
|---|---|
| `20261113224000_profile_photos_bucket.sql` | ProfilePhotos storage bucket |
| `20261113224100_init.sql` | Core tables, permissions and security rules |
| `20261113224600_messaging.sql` | 1:1 messaging + realtime |
| `20261114000000_security_and_admin.sql` | Roster-only sign-in, password block, admin functions, photo rules |
| `20261114120000_messaging_rules.sql` | Pledge↔brother only messaging, rate limit, edit/delete messages |

The first four were run by hand in the dashboard, and production already has them. Later files need applying to production (see the bottom of this file).

## Run it on your laptop
Needs Docker Desktop running. From the repo root:

```bash
cd server && npm ci && cd ..
./server/node_modules/.bin/supabase start
./server/node_modules/.bin/supabase test db
```

- Login emails don't really send locally. Read them at http://127.0.0.1:54324.
- Add yourself to the local roster in the local dashboard (http://127.0.0.1:54323) to sign in.
- Rebuild from scratch: `./server/node_modules/.bin/supabase db reset`

## Dashboard settings that aren't in SQL
Production needs these, and they're already set. Re-check them if the project is ever recreated:
- Authentication → Hooks: **Before User Created** → `public.hook_before_user_created`, **Customize Access Token** → `public.hook_custom_access_token`
- Authentication → Email: Confirm email ON, Secure password change ON, OTP expiration 900
- Project Settings → Database: Enforce SSL ON

## One-time step before the first `db push` to production
Production doesn't know these files were already applied. Tell it once, or the CLI will try to run them again. This needs the database password, so the project owner should do it:

```bash
./server/node_modules/.bin/supabase link --project-ref ydzeqjtovkjtgstrajjx
./server/node_modules/.bin/supabase migration repair --status applied 20261113224000 20261113224100 20261113224600 20261114000000
```
