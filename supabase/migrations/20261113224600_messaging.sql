-- =====================================================================
-- 1:1 messaging
-- Postgres stores messages; Supabase Realtime pushes them over websockets.
-- Online indicators use Realtime Presence (no table, no Redis).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
-- One row per pair of users. user_a < user_b makes (A,B) and (B,A) the same row.
create table public.conversations (
  id               uuid primary key default gen_random_uuid(),
  user_a           uuid not null references public.profiles (id) on delete cascade,
  user_b           uuid not null references public.profiles (id) on delete cascade,
  created_at       timestamptz not null default now(),
  last_message_at  timestamptz,
  constraint conversations_ordered_pair check (user_a < user_b),
  constraint conversations_unique_pair  unique (user_a, user_b)
);

create index conversations_user_b_idx on public.conversations (user_b);

create table public.messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  sender_id        uuid not null default auth.uid() references public.profiles (id),
  body             text not null check (char_length(body) between 1 and 4000),
  created_at       timestamptz not null default now()
);

create index messages_conversation_time_idx on public.messages (conversation_id, created_at desc);

-- Read receipts: how far each participant has read.
create table public.conversation_reads (
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  last_read_at     timestamptz not null default '-infinity',
  primary key (conversation_id, user_id)
);

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create function public.is_participant(conv_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_active_member() and exists (
    select 1 from public.conversations c
    where c.id = conv_id
      and (select auth.uid()) in (c.user_a, c.user_b)
  );
$$;

-- Returns the conversation with `other`, creating it if needed.
create function public.get_or_create_conversation(other uuid) returns public.conversations
language plpgsql security definer set search_path = ''
as $$
declare
  me   uuid := auth.uid();
  conv public.conversations;
begin
  if not public.is_active_member() then
    raise exception 'not an active member' using errcode = '42501';
  end if;
  if other = me then
    raise exception 'cannot message yourself' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = other and active) then
    raise exception 'recipient not found' using errcode = 'P0002';
  end if;

  insert into public.conversations (user_a, user_b)
  values (least(me, other), greatest(me, other))
  on conflict (user_a, user_b) do nothing;

  select * into conv from public.conversations
  where user_a = least(me, other) and user_b = greatest(me, other);

  insert into public.conversation_reads (conversation_id, user_id)
  values (conv.id, me), (conv.id, other)
  on conflict do nothing;

  return conv;
end;
$$;

-- Marks a conversation read up to now. Never moves backwards.
create function public.mark_read(conv_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_participant(conv_id) then
    raise exception 'not a participant' using errcode = '42501';
  end if;

  update public.conversation_reads
  set last_read_at = greatest(last_read_at, now())
  where conversation_id = conv_id and user_id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------
-- Realtime: push new messages and read receipts to the conversation topic
-- Topic format: conversation:<uuid>
-- ---------------------------------------------------------------------
create function public.broadcast_message() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.conversations
  set last_message_at = new.created_at
  where id = new.conversation_id;

  perform realtime.broadcast_changes(
    'conversation:' || new.conversation_id::text,
    'message', TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
  );
  return null;
end;
$$;

create trigger messages_broadcast
  after insert on public.messages
  for each row execute function public.broadcast_message();

create function public.broadcast_read() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.broadcast_changes(
    'conversation:' || new.conversation_id::text,
    'read', TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
  );
  return null;
end;
$$;

create trigger conversation_reads_broadcast
  after update of last_read_at on public.conversation_reads
  for each row
  when (new.last_read_at is distinct from old.last_read_at)
  execute function public.broadcast_read();

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke all on public.conversations, public.messages, public.conversation_reads
  from anon, authenticated;
revoke all on function public.is_participant(uuid),
                       public.get_or_create_conversation(uuid),
                       public.mark_read(uuid),
                       public.broadcast_message(),
                       public.broadcast_read()
  from anon, authenticated, public;

grant select                    on public.conversations      to authenticated;
grant select                    on public.conversation_reads to authenticated;
grant select                    on public.messages           to authenticated;
grant insert (conversation_id, body) on public.messages      to authenticated;  -- sender_id comes from the default

grant execute on function public.is_participant(uuid)             to authenticated;
grant execute on function public.get_or_create_conversation(uuid) to authenticated;
grant execute on function public.mark_read(uuid)                  to authenticated;

alter table public.conversations      enable row level security;
alter table public.messages           enable row level security;
alter table public.conversation_reads enable row level security;

create policy conversations_read on public.conversations
  for select to authenticated
  using ((select public.is_active_member()) and (select auth.uid()) in (user_a, user_b));

create policy messages_read on public.messages
  for select to authenticated
  using ((select public.is_participant(conversation_id)));

create policy messages_send on public.messages
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select public.is_participant(conversation_id))
  );

create policy reads_read on public.conversation_reads
  for select to authenticated
  using ((select public.is_participant(conversation_id)));

-- ---------------------------------------------------------------------
-- Realtime authorization (private channels)
-- Clients must subscribe with { config: { private: true } }.
-- ---------------------------------------------------------------------

-- Receive messages/read receipts only for your own conversations
create policy realtime_conversation_receive on realtime.messages
  for select to authenticated
  using (
    realtime.topic() like 'conversation:%'
    and public.is_participant(split_part(realtime.topic(), ':', 2)::uuid)
  );

-- Online indicators: one shared presence channel for active members
create policy realtime_presence_read on realtime.messages
  for select to authenticated
  using (
    realtime.topic() = 'online'
    and extension = 'presence'
    and public.is_active_member()
  );

create policy realtime_presence_track on realtime.messages
  for insert to authenticated
  with check (
    realtime.topic() = 'online'
    and extension = 'presence'
    and public.is_active_member()
  );
