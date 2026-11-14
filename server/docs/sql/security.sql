-- =====================================================================
-- BrotherBooker: security fixes + admin tools
--
-- Paste the WHOLE file into Supabase > SQL Editor and click Run, once.
-- It is safe to run again (it skips or replaces what already exists).
-- Then save it in the repo as supabase/migrations/<timestamp>_security_and_admin.sql
-- and follow DASHBOARD_CHECKLIST.md: the two hooks MUST be switched on
-- in the dashboard or the sign-in gate below does nothing.
--
-- What it does:
--   1. Moves citext/btree_gist out of the public schema
--   2. Seeds pledge classes Alpha..Epsilon (seq 1 = oldest)
--   3. Sign-in gate: only roster emails ending in @northeastern.edu
--   4. Creates a profile on first sign-in, copied from the roster
--   5. Refuses any session that came from a password
--   6. Email changes must stay on the roster; profile email stays in sync
--   7. Profiles: bio + avatar_path; deactivated members leave the directory
--   8. interview_exemptions table
--   9. Admin functions (roster, classes, admins, exemptions)
--  10. ProfilePhotos bucket: 5 MB images only; avatars/<your id>/ only
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Extensions out of public (fixes 2 Security Advisor warnings)
-- ---------------------------------------------------------------------
do $$
begin
  if (select extnamespace from pg_extension where extname = 'citext') = 'public'::regnamespace then
    alter extension citext set schema extensions;
  end if;
  if (select extnamespace from pg_extension where extname = 'btree_gist') = 'public'::regnamespace then
    alter extension btree_gist set schema extensions;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Pledge classes (seq 1 = oldest; the interview-order rule uses it)
-- ---------------------------------------------------------------------
insert into public.pledge_classes (name, seq) values
  ('Alpha', 1), ('Beta', 2), ('Gamma', 3), ('Delta', 4), ('Epsilon', 5)
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 3. Who may sign in: on the roster AND an @northeastern.edu address.
--    Not callable from the app (would let anyone probe the roster).
-- ---------------------------------------------------------------------
create or replace function public.is_allowed_email(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select lower(btrim(p_email)) ~ '^[^@\s]+@northeastern\.edu$'
     and exists (
       select 1 from public.roster r
       where lower(r.email::text) = lower(btrim(p_email))
     );
$$;

-- Supabase Auth calls this before creating a user (first sign-in).
-- Dashboard: Authentication > Hooks > Before User Created.
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when public.is_allowed_email(event -> 'user' ->> 'email') then '{}'::jsonb
    else jsonb_build_object('error', jsonb_build_object(
      'message', 'This email is not on the KTP roster.',
      'http_code', 403))
  end;
$$;

-- ---------------------------------------------------------------------
-- 4. First sign-in creates the profile from the roster row.
--    Raises if there is no roster row, so a user can never exist
--    without one even if the hook is ever switched off.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.roster;
begin
  if not public.is_allowed_email(new.email) then
    raise exception 'email is not on the KTP roster' using errcode = '42501';
  end if;

  select * into r from public.roster where lower(email::text) = lower(btrim(new.email));

  insert into public.profiles (id, email, full_name, class_id, role, is_admin)
  values (new.id, lower(btrim(new.email)), r.full_name, r.class_id, r.role, r.is_admin);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- 5. No password sessions. Login is by emailed code only; this refuses
--    to issue a session for a password login (or a refresh of one).
--    Dashboard: Authentication > Hooks > Customize Access Token.
-- ---------------------------------------------------------------------
create or replace function public.hook_custom_access_token(event jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select case
    when event ->> 'authentication_method' = 'password'
      or exists (
        select 1 from jsonb_array_elements(coalesce(event -> 'claims' -> 'amr', '[]'::jsonb)) a
        where a ->> 'method' = 'password'
      )
    then jsonb_build_object('error', jsonb_build_object(
      'message', 'Password sign-in is disabled. Use the emailed code.',
      'http_code', 403))
    else jsonb_build_object('claims', event -> 'claims')
  end;
$$;

-- ---------------------------------------------------------------------
-- 6. An account's email can only change to another allowed email,
--    and profiles.email follows it.
-- ---------------------------------------------------------------------
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_allowed_email(new.email) then
    raise exception 'email is not on the KTP roster' using errcode = '42501';
  end if;
  update public.profiles set email = lower(btrim(new.email)) where id = new.id;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (new.email is distinct from old.email)
  execute function public.handle_user_email_change();

-- Only the auth service may run the hooks and helpers above.
revoke execute on function public.is_allowed_email(text)          from public, anon, authenticated;
revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
revoke execute on function public.hook_custom_access_token(jsonb) from public, anon, authenticated;
revoke execute on function public.handle_new_user()               from public, anon, authenticated;
revoke execute on function public.handle_user_email_change()      from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
grant execute on function public.hook_custom_access_token(jsonb) to supabase_auth_admin;

-- ---------------------------------------------------------------------
-- 7. Profiles: bio + profile picture path; members edit only these
--    (plus their name). Deactivated members leave the directory.
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists bio text not null default '';
alter table public.profiles add column if not exists avatar_path text;

alter table public.profiles drop constraint if exists profiles_bio_length;
alter table public.profiles add constraint profiles_bio_length check (char_length(bio) <= 500);

alter table public.profiles drop constraint if exists profiles_avatar_in_own_folder;
alter table public.profiles add constraint profiles_avatar_in_own_folder check (
  avatar_path is null
  or (avatar_path like 'avatars/' || id::text || '/%' and avatar_path !~ '\.\.')
);

grant update (full_name, bio, avatar_path) on public.profiles to authenticated;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (active and (select public.is_active_member())));

-- ---------------------------------------------------------------------
-- 8. Interview exemptions: an admin excuses a pledge from interviewing
--    a brother (co-op abroad, unreachable) so the class-order rule
--    can't get stuck. Written only through admin functions below.
-- ---------------------------------------------------------------------
create table if not exists public.interview_exemptions (
  pledge_id   uuid not null references public.profiles (id) on delete cascade,
  brother_id  uuid not null references public.profiles (id) on delete cascade,
  reason      text not null check (char_length(reason) between 1 and 200),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (pledge_id, brother_id),
  check (pledge_id <> brother_id)
);

create index if not exists interview_exemptions_brother_idx on public.interview_exemptions (brother_id);

alter table public.interview_exemptions enable row level security;
revoke all on public.interview_exemptions from anon, authenticated;
grant select on public.interview_exemptions to authenticated;

drop policy if exists exemptions_read on public.interview_exemptions;
create policy exemptions_read on public.interview_exemptions
  for select to authenticated
  using (
    (select public.is_active_member())
    and ((select auth.uid()) in (pledge_id, brother_id) or (select public.is_admin()))
  );

-- ---------------------------------------------------------------------
-- 9. Admin functions. Each one checks the caller is an active admin.
--    Role and admin status: profiles is the source of truth after
--    sign-in; these functions keep the roster row in sync.
-- ---------------------------------------------------------------------
create or replace function public.require_admin()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
end;
$$;

-- Number of active admins (used to never remove the last one).
create or replace function public.active_admin_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int from public.profiles where is_admin and active;
$$;

create or replace function public.admin_add_to_roster(
  p_email text, p_full_name text, p_class_id smallint, p_role public.member_role default 'pledge'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
begin
  perform public.require_admin();
  if v_email !~ '^[^@\s]+@northeastern\.edu$' then
    raise exception 'only @northeastern.edu emails can be added' using errcode = '22023';
  end if;
  insert into public.roster (email, full_name, class_id, role, added_by)
  values (v_email, btrim(p_full_name), p_class_id, p_role, auth.uid());
end;
$$;

-- Offboarding: off the roster and deactivated (sees nothing anymore).
-- Also sign them out under Authentication > Users if they are logged in.
create or replace function public.admin_remove_member(p_email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
begin
  perform public.require_admin();
  if exists (select 1 from public.profiles where lower(email::text) = v_email and is_admin and active)
     and public.active_admin_count() <= 1 then
    raise exception 'cannot remove the last admin' using errcode = '22023';
  end if;
  delete from public.roster where lower(email::text) = v_email;
  update public.profiles set active = false, is_admin = false where lower(email::text) = v_email;
end;
$$;

create or replace function public.admin_set_active(p_user_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  if not p_active
     and exists (select 1 from public.profiles where id = p_user_id and is_admin and active)
     and public.active_admin_count() <= 1 then
    raise exception 'cannot deactivate the last admin' using errcode = '22023';
  end if;
  update public.profiles set active = p_active where id = p_user_id;
end;
$$;

create or replace function public.admin_set_admin(p_user_id uuid, p_is_admin boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  if p_is_admin and not exists (select 1 from public.profiles where id = p_user_id and active) then
    raise exception 'only active members can be admins' using errcode = '22023';
  end if;
  if not p_is_admin
     and exists (select 1 from public.profiles where id = p_user_id and is_admin and active)
     and public.active_admin_count() <= 1 then
    raise exception 'cannot remove the last admin' using errcode = '22023';
  end if;
  update public.profiles set is_admin = p_is_admin where id = p_user_id;
  update public.roster r set is_admin = p_is_admin
  from public.profiles p
  where p.id = p_user_id and lower(r.email::text) = lower(p.email::text);
end;
$$;

-- Hand admin to someone else and drop your own.
create or replace function public.admin_transfer_admin(p_to_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_to_user_id = auth.uid() then
    raise exception 'you are already an admin' using errcode = '22023';
  end if;
  perform public.admin_set_admin(p_to_user_id, true);
  perform public.admin_set_admin(auth.uid(), false);
end;
$$;

-- Initiation: every pledge in the class becomes a brother. Returns how many.
create or replace function public.admin_promote_class(p_class_id smallint)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  perform public.require_admin();
  update public.profiles set role = 'brother'
  where class_id = p_class_id and role = 'pledge';
  get diagnostics n = row_count;
  update public.roster set role = 'brother'
  where class_id = p_class_id and role = 'pledge';
  return n;
end;
$$;

-- New pledge class goes after the newest one. Returns its seq.
create or replace function public.admin_add_pledge_class(p_name text)
returns smallint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seq smallint;
begin
  perform public.require_admin();
  insert into public.pledge_classes (name, seq)
  values (btrim(p_name), (select coalesce(max(seq), 0) + 1 from public.pledge_classes))
  returning seq into v_seq;
  return v_seq;
end;
$$;

create or replace function public.admin_add_exemption(p_pledge_id uuid, p_brother_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  if not exists (select 1 from public.profiles where id = p_pledge_id and role = 'pledge') then
    raise exception 'first person must be a pledge' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_brother_id and role = 'brother') then
    raise exception 'second person must be a brother' using errcode = '22023';
  end if;
  insert into public.interview_exemptions (pledge_id, brother_id, reason, created_by)
  values (p_pledge_id, p_brother_id, btrim(p_reason), auth.uid())
  on conflict (pledge_id, brother_id) do update set reason = excluded.reason;
end;
$$;

create or replace function public.admin_remove_exemption(p_pledge_id uuid, p_brother_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  delete from public.interview_exemptions where pledge_id = p_pledge_id and brother_id = p_brother_id;
end;
$$;

revoke execute on function
  public.require_admin(),
  public.active_admin_count(),
  public.admin_add_to_roster(text, text, smallint, public.member_role),
  public.admin_remove_member(text),
  public.admin_set_active(uuid, boolean),
  public.admin_set_admin(uuid, boolean),
  public.admin_transfer_admin(uuid),
  public.admin_promote_class(smallint),
  public.admin_add_pledge_class(text),
  public.admin_add_exemption(uuid, uuid, text),
  public.admin_remove_exemption(uuid, uuid)
from public, anon;

-- Signed-in users may call them; each one checks for admin itself.
grant execute on function
  public.admin_add_to_roster(text, text, smallint, public.member_role),
  public.admin_remove_member(text),
  public.admin_set_active(uuid, boolean),
  public.admin_set_admin(uuid, boolean),
  public.admin_transfer_admin(uuid),
  public.admin_promote_class(smallint),
  public.admin_add_pledge_class(text),
  public.admin_add_exemption(uuid, uuid, text),
  public.admin_remove_exemption(uuid, uuid)
to authenticated;
revoke execute on function public.require_admin(), public.active_admin_count() from authenticated;

-- ---------------------------------------------------------------------
-- 10. ProfilePhotos bucket: profile pictures only, for now.
--     Upload path: avatars/<your user id>/<file>. Active members can
--     view them. Interview photos will get their own private bucket.
-- ---------------------------------------------------------------------
update storage.buckets
set public = false,
    file_size_limit = 5242880,                                   -- 5 MB
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'ProfilePhotos';

drop policy if exists profile_photos_read   on storage.objects;
drop policy if exists profile_photos_insert on storage.objects;
drop policy if exists profile_photos_update on storage.objects;
drop policy if exists profile_photos_delete on storage.objects;

create policy profile_photos_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'ProfilePhotos'
    and (storage.foldername(name))[1] = 'avatars'
    and (select public.is_active_member())
  );

create policy profile_photos_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'ProfilePhotos'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and (select public.is_active_member())
  );

create policy profile_photos_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'ProfilePhotos'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and (select public.is_active_member())
  )
  with check (
    bucket_id = 'ProfilePhotos'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

create policy profile_photos_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'ProfilePhotos'
    and (storage.foldername(name))[1] = 'avatars'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and (select public.is_active_member())
  );

-- ---------------------------------------------------------------------
-- 11. First admin. Fill in, uncomment, and run AFTER the rest. They then
--     sign in with their email + code and get admin automatically.
-- ---------------------------------------------------------------------
-- insert into public.roster (email, full_name, class_id, role, is_admin)
-- select 'yourname@northeastern.edu', 'Your Name', id, 'brother', true
-- from public.pledge_classes where name = 'Delta';

commit;
