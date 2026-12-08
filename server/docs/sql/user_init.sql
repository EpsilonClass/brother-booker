-- =====================================================================
-- KTP Interview Scheduler: initial schema
-- Tables, constraints, grants and baseline RLS.
-- Hooks, booking functions and cron jobs go in later migrations.
-- =====================================================================

create extension if not exists citext;
create extension if not exists btree_gist;   -- needed for exclusion constraints

-- ---------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------
create type public.member_role as enum ('pledge', 'brother');

create type public.booking_status as enum (
  'pending', 'confirmed', 'declined', 'cancelled', 'expired', 'completed'
);

-- ---------------------------------------------------------------------
-- Pledge classes (Alpha, Beta, Gamma, Delta, Epsilon, ...)
-- A table instead of an enum so admins can add new classes without a migration.
-- ---------------------------------------------------------------------
create table public.pledge_classes (
  id          smallint generated always as identity primary key,
  name        text not null unique check (char_length(name) between 1 and 40),
  seq         smallint not null unique,       -- chartered order, 1 = oldest; used by the interview-order rule
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Roster: who the chapter vouches for. Checked by hook_before_user_created.
-- ---------------------------------------------------------------------
create table public.roster (
  email       citext primary key check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  full_name   text not null check (char_length(full_name) between 1 and 100),
  class_id    smallint not null references public.pledge_classes (id),
  role        public.member_role not null default 'pledge',
  is_admin    boolean not null default false,
  added_by    uuid references auth.users (id) on delete set null,
  added_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Profiles: one row per user (pledges and brothers together).
-- Filled from the roster by a trigger on auth.users insert.
-- No FK to roster on purpose: removing someone from the roster must not
-- delete or block their profile; offboarding uses `active = false`.
-- ---------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       citext not null unique,
  full_name   text not null check (char_length(full_name) between 1 and 100),
  class_id    smallint not null references public.pledge_classes (id),
  role        public.member_role not null,
  is_admin    boolean not null default false,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index profiles_class_role_idx on public.profiles (class_id, role) where active;

-- ---------------------------------------------------------------------
-- Helper functions used by every RLS policy
-- ---------------------------------------------------------------------
create function public.is_active_member() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and active
  );
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and active and is_admin
  );
$$;

-- ---------------------------------------------------------------------
-- Availability: each user's free time. Stored in UTC.
-- Exclusion constraint forces overlapping blocks to be merged on write.
-- ---------------------------------------------------------------------
create table public.availability_blocks (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  period      tstzrange not null,
  created_at  timestamptz not null default now(),
  constraint availability_valid_range
    check (not isempty(period) and lower(period) is not null and upper(period) is not null),
  constraint availability_no_overlap
    exclude using gist (user_id with =, period with &&)
);

-- ---------------------------------------------------------------------
-- Bookings: only written through request/respond/cancel functions.
-- ---------------------------------------------------------------------
create table public.bookings (
  id                uuid primary key default gen_random_uuid(),
  pledge_id         uuid not null references public.profiles (id),
  brother_id        uuid not null references public.profiles (id),
  slot              tstzrange not null,
  location          text not null check (char_length(location) between 1 and 200),
  status            public.booking_status not null default 'pending',
  rescheduled_from  uuid references public.bookings (id),
  created_at        timestamptz not null default now(),
  responded_at      timestamptz,
  updated_at        timestamptz not null default now(),

  constraint bookings_distinct_people check (pledge_id <> brother_id),
  constraint bookings_valid_slot
    check (not isempty(slot) and lower_inc(slot) and not upper_inc(slot)),

  -- No double-booking, even under concurrent requests
  constraint bookings_no_brother_overlap
    exclude using gist (brother_id with =, slot with &&)
    where (status in ('pending', 'confirmed')),
  constraint bookings_no_pledge_overlap
    exclude using gist (pledge_id with =, slot with &&)
    where (status in ('pending', 'confirmed'))
);

-- One live or finished interview per pledge/brother pair
create unique index bookings_one_per_pair
  on public.bookings (pledge_id, brother_id)
  where status in ('pending', 'confirmed', 'completed');

create index bookings_pledge_idx  on public.bookings (pledge_id, status);
create index bookings_brother_idx on public.bookings (brother_id, status);

-- ---------------------------------------------------------------------
-- Booking events: queue that Person D's email sender reads from.
-- ---------------------------------------------------------------------
create table public.booking_events (
  id            bigint generated always as identity primary key,
  booking_id    uuid not null references public.bookings (id) on delete cascade,
  status        public.booking_status not null,
  created_at    timestamptz not null default now(),
  processed_at  timestamptz
);

create index booking_events_unprocessed_idx
  on public.booking_events (created_at) where processed_at is null;

-- ---------------------------------------------------------------------
-- Accept/Decline email tokens: random, stored hashed, expiring, single-use.
-- ---------------------------------------------------------------------
create table public.action_tokens (
  token_hash  bytea primary key,                  -- sha256 of the raw token
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  action      text not null check (action in ('confirm', 'decline')),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Email log: unique key prevents sending the same email twice.
-- ---------------------------------------------------------------------
create table public.email_log (
  id            bigint generated always as identity primary key,
  booking_id    uuid references public.bookings (id) on delete set null,
  recipient_id  uuid not null references public.profiles (id) on delete cascade,
  kind          text not null check (kind in
                  ('request', 'confirmation', 'decline', 'cancel', 'reminder_day', 'reminder_hour')),
  provider_id   text,                             -- Resend message id
  sent_at       timestamptz not null default now(),
  unique (booking_id, recipient_id, kind)
);

-- =====================================================================
-- Permissions: revoke everything, grant back only what's needed
-- =====================================================================
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated, public;

grant execute on function public.is_active_member() to authenticated;
grant execute on function public.is_admin()         to authenticated;

grant select                         on public.pledge_classes      to authenticated;
grant select                         on public.roster              to authenticated;  -- RLS limits to admins
grant select                         on public.profiles            to authenticated;
grant update (full_name)             on public.profiles            to authenticated;  -- never role/class/admin/active
grant select, insert, update, delete on public.availability_blocks to authenticated;
grant select                         on public.bookings            to authenticated;
-- booking_events, action_tokens, email_log: no grants (server/definer functions only)

-- =====================================================================
-- Row level security
-- =====================================================================
alter table public.pledge_classes      enable row level security;
alter table public.roster              enable row level security;
alter table public.profiles            enable row level security;
alter table public.availability_blocks enable row level security;
alter table public.bookings            enable row level security;
alter table public.booking_events      enable row level security;
alter table public.action_tokens       enable row level security;
alter table public.email_log           enable row level security;

create policy classes_read on public.pledge_classes
  for select to authenticated
  using ((select public.is_active_member()));

create policy roster_admin_read on public.roster
  for select to authenticated
  using ((select public.is_admin()));

-- Inactive users can still see their own profile, nothing else
create policy profiles_read on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.is_active_member()));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using      (id = (select auth.uid()) and (select public.is_active_member()))
  with check (id = (select auth.uid()));

-- Raw availability is private to its owner (pledges use common_slots())
create policy availability_own on public.availability_blocks
  for all to authenticated
  using      (user_id = (select auth.uid()) and (select public.is_active_member()))
  with check (user_id = (select auth.uid()) and (select public.is_active_member()));

create policy bookings_participants_read on public.bookings
  for select to authenticated
  using (
    (select public.is_active_member())
    and ((select auth.uid()) in (pledge_id, brother_id) or (select public.is_admin()))
  );

-- =====================================================================
-- Example seed (uncomment / adjust)
-- =====================================================================
-- insert into public.pledge_classes (name, seq) values
--   ('Alpha', 1), ('Beta', 2), ('Gamma', 3), ('Delta', 4), ('Epsilon', 5);