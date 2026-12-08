-- =====================================================================
-- Realtime inbox: one private topic per user (user:<uuid>) that receives
-- every new message in any of their conversations, so the client can keep
-- the conversation list and unread badge live with a single channel.
-- The per-conversation topic (conversation:<uuid>) is unchanged.
-- =====================================================================

create or replace function public.broadcast_message() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  conv public.conversations;
begin
  update public.conversations
  set last_message_at = new.created_at
  where id = new.conversation_id
  returning * into conv;

  perform realtime.broadcast_changes(
    'conversation:' || new.conversation_id::text,
    'message', TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
  );
  perform realtime.broadcast_changes(
    'user:' || conv.user_a::text,
    'message', TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
  );
  perform realtime.broadcast_changes(
    'user:' || conv.user_b::text,
    'message', TG_OP, TG_TABLE_NAME, TG_TABLE_SCHEMA, new, old
  );
  return null;
end;
$$;

revoke all on function public.broadcast_message() from anon, authenticated, public;

-- Receive only your own inbox topic
create policy realtime_inbox_receive on realtime.messages
  for select to authenticated
  using (
    realtime.topic() = 'user:' || (select auth.uid())::text
    and extension = 'broadcast'
    and (select public.is_active_member())
  );
