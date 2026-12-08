-- =====================================================================
-- Emailed confirm/decline links: allow the action names the server uses.
-- init.sql allowed ('accept', 'decline'), but the server creates and reads
-- 'confirm' (server/src/lib/notify.ts, server/src/routes/actions.ts), so every
-- booking request email failed on this check and no links were created.
-- =====================================================================

alter table public.action_tokens drop constraint action_tokens_action_check;

-- Nothing should have been able to save 'accept', but rename any to be safe.
update public.action_tokens set action = 'confirm' where action = 'accept';

alter table public.action_tokens
  add constraint action_tokens_action_check check (action in ('confirm', 'decline'));
