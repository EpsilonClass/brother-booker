-- Messaging rules: pledge <-> brother only, rate limit, edit within 15 min, delete.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ---------- Fixtures ----------
insert into public.roster (email, full_name, class_id, role)
select v.email, v.name, pc.id, v.role::public.member_role
from (values
  ('p1@northeastern.edu', 'Pledge One',  'Epsilon', 'pledge'),
  ('p2@northeastern.edu', 'Pledge Two',  'Epsilon', 'pledge'),
  ('b1@northeastern.edu', 'Brother One', 'Delta',   'brother'),
  ('b2@northeastern.edu', 'Brother Two', 'Delta',   'brother')
) as v(email, name, class_name, role)
join public.pledge_classes pc on pc.name = v.class_name;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p1@northeastern.edu'),
  ('00000000-0000-0000-0000-0000000000a2', 'p2@northeastern.edu'),
  ('00000000-0000-0000-0000-0000000000b1', 'b1@northeastern.edu'),
  ('00000000-0000-0000-0000-0000000000b2', 'b2@northeastern.edu');

-- ---------- Pledge <-> brother only ----------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$select public.get_or_create_conversation('00000000-0000-0000-0000-0000000000b1')$$,
  'pledge can start a conversation with a brother');
select throws_ok($$select public.get_or_create_conversation('00000000-0000-0000-0000-0000000000a2')$$,
  '22023', null, 'pledge cannot message another pledge');
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$select public.get_or_create_conversation('00000000-0000-0000-0000-0000000000b2')$$,
  '22023', null, 'brother cannot message another brother');
reset role;

select throws_ok(
  $$insert into public.conversations (user_a, user_b) values ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2')$$,
  '22023', null, 'even the server key cannot create a pledge-pledge conversation');

-- Fixture messages (inserted before the rate-limit test uses up the pledge's quota)
-- A message from the brother, and an old one from the pledge
insert into public.messages (id, conversation_id, sender_id, body)
select '00000000-0000-0000-0000-0000000000f1', id, '00000000-0000-0000-0000-0000000000b1', 'from brother'
from public.conversations where '00000000-0000-0000-0000-0000000000a1' in (user_a, user_b);
insert into public.messages (id, conversation_id, sender_id, body, created_at)
select '00000000-0000-0000-0000-0000000000f2', id, '00000000-0000-0000-0000-0000000000a1', 'too old', now() - interval '20 minutes'
from public.conversations where '00000000-0000-0000-0000-0000000000a1' in (user_a, user_b);

-- ---------- Sending ----------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$insert into public.messages (conversation_id, body)
    select id, 'hello' from public.conversations where user_b = '00000000-0000-0000-0000-0000000000b1' or user_a = '00000000-0000-0000-0000-0000000000b1'$$,
  'participant can send a message');
select is((select sender_id from public.messages where body = 'hello'),
  '00000000-0000-0000-0000-0000000000a1'::uuid, 'sender is filled in from the session');

-- ---------- Rate limit: 20 per minute ----------
select lives_ok(
  $$insert into public.messages (conversation_id, body)
    select (select id from public.conversations limit 1), 'm' || g from generate_series(1, 19) g$$,
  '20 messages in a minute is allowed');
select throws_ok(
  $$insert into public.messages (conversation_id, body) values ((select id from public.conversations limit 1), 'one too many')$$,
  'PT429', null, 'the 21st message in a minute is refused');
reset role;

-- ---------- Rate limit: 300 per hour ----------
insert into public.conversations (id, user_a, user_b)
values ('00000000-0000-0000-0000-00000000cc02', '00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000b2');
insert into public.messages (conversation_id, sender_id, body, created_at)
select '00000000-0000-0000-0000-00000000cc02', '00000000-0000-0000-0000-0000000000a2', 'old ' || g, now() - interval '10 minutes'
from generate_series(1, 300) g;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
set local role authenticated;
select throws_ok(
  $$insert into public.messages (conversation_id, body) values ('00000000-0000-0000-0000-00000000cc02', 'again')$$,
  'PT429', null, 'the 301st message in an hour is refused');
reset role;

-- ---------- Edit ----------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$select public.edit_message((select id from public.messages where body = 'hello'), 'hello!')$$,
  'sender can edit their message within 15 minutes');
select ok((select edited_at is not null from public.messages where body = 'hello!'), 'edited message is marked edited');
select throws_ok($$select public.edit_message('00000000-0000-0000-0000-0000000000f1', 'hacked')$$,
  '42501', null, 'cannot edit someone else''s message');
select throws_ok($$select public.edit_message('00000000-0000-0000-0000-0000000000f2', 'rewrite history')$$,
  '22023', null, 'cannot edit after 15 minutes');
select throws_ok($$select public.edit_message((select id from public.messages where body = 'hello!'), '   ')$$,
  '22023', null, 'cannot edit a message to be empty');
select throws_ok($$update public.messages set body = 'direct' where body = 'hello!'$$,
  '42501', null, 'messages cannot be changed directly, only through edit_message');

-- ---------- Delete ----------
select lives_ok($$select public.delete_message((select id from public.messages where body = 'hello!'))$$,
  'sender can delete their message');
select throws_ok($$select public.delete_message('00000000-0000-0000-0000-0000000000f1')$$,
  '42501', null, 'cannot delete someone else''s message');
select throws_ok($$select public.edit_message((select id from public.messages where deleted_at is not null limit 1), 'undo')$$,
  '22023', null, 'cannot edit a deleted message');
select throws_ok($$delete from public.messages where id = '00000000-0000-0000-0000-0000000000f2'$$,
  '42501', null, 'messages cannot be hard-deleted directly');
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.messages where deleted_at is not null and body is null), 1,
  'the other person sees a deleted placeholder with the text erased');
reset role;

-- ---------- Plumbing ----------
select ok(not has_function_privilege('anon', 'public.edit_message(uuid, text)', 'execute'), 'logged-out visitors cannot edit');
select ok(not has_function_privilege('anon', 'public.delete_message(uuid)', 'execute'), 'logged-out visitors cannot delete');
select has_trigger('public', 'messages', 'messages_broadcast_change', 'edits and deletes are pushed live');

select * from finish();
rollback;
