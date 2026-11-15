-- Messaging rules
--   1. Conversations are only between a pledge and a brother
--   2. Rate limit: 20 messages a minute, 300 an hour, per sender
--   3. Senders can edit their message for 15 minutes (marked edited)
--   4. Senders can delete their message (text erased, "Message deleted" stays)
--   5. Edits and deletes are pushed live like new messages
-- All of it lives in the database, so it holds even for the server's secret key.

-- ---------------------------------------------------------------------
-- 1. Pledge <-> brother only
-- ---------------------------------------------------------------------
create or replace function public.enforce_pledge_brother_pair()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  roles text[];
begin
  select array_agg(role::text order by role::text) into roles
  from public.profiles
  where id in (new.user_a, new.user_b);

  if roles is distinct from array['brother', 'pledge'] then
    raise exception 'Conversations must be between a pledge and a brother.' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists conversations_pledge_brother_only on public.conversations;
create trigger conversations_pledge_brother_only
  before insert on public.conversations
  for each row execute function public.enforce_pledge_brother_pair();

-- ---------------------------------------------------------------------
-- 2. Rate limit (PT429 makes the API answer HTTP 429)
-- ---------------------------------------------------------------------
create index if not exists messages_sender_time_idx on public.messages (sender_id, created_at desc);

create or replace function public.enforce_message_rate_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.messages
      where sender_id = new.sender_id and created_at > now() - interval '1 minute') >= 20
     or (select count(*) from public.messages
         where sender_id = new.sender_id and created_at > now() - interval '1 hour') >= 300 then
    raise exception 'You are sending messages too fast. Try again in a minute.' using errcode = 'PT429';
  end if;
  return new;
end;
$$;

drop trigger if exists messages_rate_limit on public.messages;
create trigger messages_rate_limit
  before insert on public.messages
  for each row execute function public.enforce_message_rate_limit();

-- ---------------------------------------------------------------------
-- 3 + 4. Edit and delete. Only through these functions: users get no
-- direct update/delete rights on messages.
-- ---------------------------------------------------------------------
alter table public.messages add column if not exists edited_at timestamptz;
alter table public.messages add column if not exists deleted_at timestamptz;
alter table public.messages alter column body drop not null;

alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages add constraint messages_body_check check (
  (deleted_at is null and char_length(body) between 1 and 4000)
  or (deleted_at is not null and body is null)
);

create or replace function public.edit_message(p_message_id uuid, p_body text)
returns public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.messages;
  v_body text := btrim(p_body);
begin
  select * into m from public.messages where id = p_message_id;
  if not found or m.sender_id <> auth.uid() or not public.is_participant(m.conversation_id) then
    raise exception 'You can only edit your own messages.' using errcode = '42501';
  end if;
  if m.deleted_at is not null then
    raise exception 'This message was deleted.' using errcode = '22023';
  end if;
  if m.created_at < now() - interval '15 minutes' then
    raise exception 'Messages can only be edited for 15 minutes.' using errcode = '22023';
  end if;
  if v_body is null or char_length(v_body) not between 1 and 4000 then
    raise exception 'Messages must be 1 to 4000 characters.' using errcode = '22023';
  end if;

  update public.messages set body = v_body, edited_at = now()
  where id = p_message_id
  returning * into m;
  return m;
end;
$$;

create or replace function public.delete_message(p_message_id uuid)
returns public.messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.messages;
begin
  select * into m from public.messages where id = p_message_id;
  if not found or m.sender_id <> auth.uid() or not public.is_participant(m.conversation_id) then
    raise exception 'You can only delete your own messages.' using errcode = '42501';
  end if;
  if m.deleted_at is not null then
    return m;  -- already deleted
  end if;

  update public.messages set body = null, deleted_at = now()
  where id = p_message_id
  returning * into m;
  return m;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Push edits/deletes to the conversation channel. Only the new row is
--    sent, so a deleted message's old text is never broadcast again.
-- ---------------------------------------------------------------------
create or replace function public.broadcast_message_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.broadcast_changes(
    'conversation:' || new.conversation_id::text,
    'message', TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, null
  );
  return null;
end;
$$;

drop trigger if exists messages_broadcast_change on public.messages;
create trigger messages_broadcast_change
  after update on public.messages
  for each row execute function public.broadcast_message_change();

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke execute on function
  public.enforce_pledge_brother_pair(),
  public.enforce_message_rate_limit(),
  public.broadcast_message_change(),
  public.edit_message(uuid, text),
  public.delete_message(uuid)
from public, anon, authenticated;

grant execute on function public.edit_message(uuid, text), public.delete_message(uuid) to authenticated;
