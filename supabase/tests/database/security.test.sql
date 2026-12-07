-- Tests for 01_security_and_admin.sql against the BrotherBooker schema.
-- Each block tries to break one rule.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ---------- Fixtures ----------
-- Classes are seeded by the fix (Alpha..Epsilon). Roster rows first, then auth users.
insert into public.roster (email, full_name, class_id, role, is_admin)
select v.email, v.name, pc.id, v.role::public.member_role, v.is_admin
from (values
  ('admin@northeastern.edu',  'Ada Admin',   'Delta',   'brother', true),
  ('bro@northeastern.edu',    'Bo Brother',  'Delta',   'brother', false),
  ('pledge@northeastern.edu', 'Pat Pledge',  'Epsilon', 'pledge',  false),
  ('pledge2@northeastern.edu','Pia Pledge',  'Epsilon', 'pledge',  false),
  ('gone@northeastern.edu',   'Gus Gone',    'Gamma',   'brother', false),
  ('alt@gmail.com',           'Al Gmail',    'Gamma',   'brother', false)
) as v(email, name, class_name, role, is_admin)
join public.pledge_classes pc on pc.name = v.class_name;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@northeastern.edu'),
  ('00000000-0000-0000-0000-0000000000b1', 'bro@northeastern.edu'),
  ('00000000-0000-0000-0000-0000000000c1', 'pledge@northeastern.edu'),
  ('00000000-0000-0000-0000-0000000000c2', 'pledge2@northeastern.edu'),
  ('00000000-0000-0000-0000-0000000000d1', 'gone@northeastern.edu');
update public.profiles set active = false where id = '00000000-0000-0000-0000-0000000000d1';

-- ---------- Setup done by the fix ----------
select is((select count(*)::int from public.pledge_classes where name in ('Alpha','Beta','Gamma','Delta','Epsilon')),
  5, 'pledge classes Alpha..Epsilon are seeded');
select is((select seq::int from public.pledge_classes where name = 'Alpha'), 1, 'Alpha is the oldest class (seq 1)');
select is((select n.nspname::text from pg_extension e join pg_namespace n on n.oid = e.extnamespace where extname = 'citext'),
  'extensions', 'citext moved out of public');
select is((select n.nspname::text from pg_extension e join pg_namespace n on n.oid = e.extnamespace where extname = 'btree_gist'),
  'extensions', 'btree_gist moved out of public');

-- ---------- Sign-in gate (roster AND @northeastern.edu) ----------
select is(public.hook_before_user_created('{"user":{"email":"bro@northeastern.edu"}}'),
  '{}'::jsonb, 'roster + northeastern email may sign in');
select is(public.hook_before_user_created('{"user":{"email":"  Bro@NorthEastern.EDU "}}'),
  '{}'::jsonb, 'case and spaces are ignored');
select is((public.hook_before_user_created('{"user":{"email":"alt@gmail.com"}}') -> 'error' ->> 'http_code')::int,
  403, 'on the roster but not a northeastern email is refused');
select is((public.hook_before_user_created('{"user":{"email":"stranger@northeastern.edu"}}') -> 'error' ->> 'http_code')::int,
  403, 'northeastern email not on the roster is refused');
select is((public.hook_before_user_created('{"user":{"email":"bro@northeastern.edu.evil.com"}}') -> 'error' ->> 'http_code')::int,
  403, 'look-alike domain is refused');
select ok(not has_function_privilege('authenticated', 'public.hook_before_user_created(jsonb)', 'execute'),
  'signed-in users cannot call the sign-in gate');
select ok(has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute'),
  'the auth service can call the sign-in gate');

-- ---------- Profile created on first sign-in ----------
select results_eq(
  $$select email::text, full_name, role::text, is_admin from public.profiles where id = '00000000-0000-0000-0000-0000000000a1'$$,
  $$values ('admin@northeastern.edu', 'Ada Admin', 'brother', true)$$,
  'first sign-in creates a profile copied from the roster');
select throws_ok(
  $$insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'stranger@northeastern.edu')$$,
  '42501', null, 'a user not on the roster can never get a profile');

-- ---------- No password sessions ----------
select is((public.hook_custom_access_token(
  '{"authentication_method":"password","claims":{"sub":"x","amr":[{"method":"password","timestamp":1}]}}'
  ) -> 'error' ->> 'http_code')::int, 403, 'password login is refused');
select is((public.hook_custom_access_token(
  '{"authentication_method":"token_refresh","claims":{"sub":"x","amr":[{"method":"password","timestamp":1}]}}'
  ) -> 'error' ->> 'http_code')::int, 403, 'refreshing a password session is refused');
select is(public.hook_custom_access_token(
  '{"authentication_method":"otp","claims":{"sub":"x","amr":[{"method":"otp","timestamp":1}]}}'
  ) -> 'claims' ->> 'sub', 'x', 'emailed-code login keeps its claims');
select ok(not has_function_privilege('authenticated', 'public.hook_custom_access_token(jsonb)', 'execute'),
  'signed-in users cannot call the token hook');

-- ---------- Email changes ----------
select throws_ok(
  $$update auth.users set email = 'me@gmail.com' where id = '00000000-0000-0000-0000-0000000000b1'$$,
  '42501', null, 'cannot move an account to an email off the roster');

-- ---------- As the brother (active, not admin) ----------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$update public.profiles set bio = 'Ask me about co-op' where id = '00000000-0000-0000-0000-0000000000b1'$$,
  'member can edit own bio');
select throws_ok(format($$update public.profiles set bio = %L where id = '00000000-0000-0000-0000-0000000000b1'$$, repeat('x', 501)),
  '23514', null, 'bio over 500 characters is rejected');
select throws_ok($$update public.profiles set role = 'pledge' where id = '00000000-0000-0000-0000-0000000000b1'$$,
  '42501', null, 'member cannot change own role');
select throws_ok($$update public.profiles set is_admin = true where id = '00000000-0000-0000-0000-0000000000b1'$$,
  '42501', null, 'member cannot make themselves admin');
select throws_ok($$update public.profiles set email = 'x@northeastern.edu' where id = '00000000-0000-0000-0000-0000000000b1'$$,
  '42501', null, 'member cannot change own profile email');
select throws_ok($$update public.profiles set avatar_path = 'avatars/00000000-0000-0000-0000-0000000000a1/x.png' where id = '00000000-0000-0000-0000-0000000000b1'$$,
  '23514', null, 'avatar path must be inside your own folder');
select ok(not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-0000000000d1'),
  'deactivated members disappear from the directory');
select throws_ok($$select public.admin_add_to_roster('new@northeastern.edu', 'New Person', 5::smallint, 'pledge')$$,
  '42501', null, 'non-admin cannot add to the roster');
select throws_ok($$select public.admin_set_admin('00000000-0000-0000-0000-0000000000b1', true)$$,
  '42501', null, 'non-admin cannot make anyone admin');
select is((select count(*)::int from public.roster), 0, 'non-admin sees no roster rows');
reset role;

-- ---------- As the deactivated member ----------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
set local role authenticated;
select is((select array_agg(id) from public.profiles), array['00000000-0000-0000-0000-0000000000d1']::uuid[],
  'deactivated member sees only their own profile');
reset role;

-- ---------- As the admin ----------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$select public.admin_add_to_roster(' New@Northeastern.edu ', 'New Person', (select id from public.pledge_classes where name = 'Epsilon'), 'pledge')$$,
  'admin can add a member to the roster');
select is((select count(*)::int from public.roster where email = 'new@northeastern.edu'), 1, 'roster email is stored lowercase');
select throws_ok($$select public.admin_add_to_roster('x@gmail.com', 'X', (select id from public.pledge_classes where name = 'Epsilon'), 'pledge')$$,
  '22023', null, 'admin cannot add a non-northeastern email');
select is(public.admin_add_pledge_class('Zeta')::int, 6, 'admin can add the next pledge class (gets seq 6)');

select lives_ok($$select public.admin_add_exemption('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000b1', 'On co-op abroad')$$,
  'admin can excuse a pledge from interviewing a brother');

select throws_ok($$select public.admin_set_admin('00000000-0000-0000-0000-0000000000a1', false)$$,
  '22023', null, 'the last admin cannot remove themselves');
select lives_ok($$select public.admin_transfer_admin('00000000-0000-0000-0000-0000000000b1')$$,
  'admin can hand admin to someone else');
reset role;

select is((select array_agg(id order by id) from public.profiles where is_admin),
  array['00000000-0000-0000-0000-0000000000b1']::uuid[], 'after transfer only the new admin is admin');
select is((select is_admin from public.roster where email = 'bro@northeastern.edu'), true, 'roster admin flag is kept in sync');

-- New admin promotes Epsilon and offboards someone
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
set local role authenticated;
select is(public.admin_promote_class((select id from public.pledge_classes where name = 'Epsilon')), 2,
  'promoting Epsilon turns both pledges into brothers');
select lives_ok($$select public.admin_remove_member('pledge2@northeastern.edu')$$, 'admin can remove a member');
reset role;

select is((select role::text from public.roster where email = 'pledge@northeastern.edu'), 'brother', 'promotion also updates the roster');
select is((select active from public.profiles where id = '00000000-0000-0000-0000-0000000000c2'), false, 'removed member is deactivated');
select is((select count(*)::int from public.roster where email = 'pledge2@northeastern.edu'), 0, 'removed member is off the roster');

-- ---------- Exemptions visibility ----------
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.interview_exemptions), 1, 'pledge sees their own exemption');
select throws_ok($$insert into public.interview_exemptions (pledge_id, brother_id, reason) values ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', 'self-excused')$$,
  '42501', null, 'pledge cannot excuse themselves');
reset role;

-- ---------- Profile photos bucket ----------
select is((select file_size_limit from storage.buckets where id = 'ProfilePhotos'), 5242880::bigint, 'photo size limit is 5 MB');
select is((select allowed_mime_types from storage.buckets where id = 'ProfilePhotos'),
  array['image/jpeg','image/png','image/webp'], 'only images are allowed');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
set local role authenticated;
select lives_ok($$insert into storage.objects (bucket_id, name, owner_id) values ('ProfilePhotos', 'avatars/00000000-0000-0000-0000-0000000000c1/me.png', '00000000-0000-0000-0000-0000000000c1')$$,
  'member can upload their own profile picture');
select throws_ok($$insert into storage.objects (bucket_id, name, owner_id) values ('ProfilePhotos', 'avatars/00000000-0000-0000-0000-0000000000a1/me.png', '00000000-0000-0000-0000-0000000000c1')$$,
  '42501', null, 'member cannot upload into someone else''s folder');
select throws_ok($$insert into storage.objects (bucket_id, name, owner_id) values ('ProfilePhotos', 'interviews/x.png', '00000000-0000-0000-0000-0000000000c1')$$,
  '42501', null, 'nothing outside avatars/ can be uploaded yet');
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'ProfilePhotos' and name like 'avatars/%'), 1,
  'other active members can see profile pictures');
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'ProfilePhotos'), 0,
  'deactivated members cannot see profile pictures');
reset role;

set local role anon;
select is((select count(*)::int from storage.objects where bucket_id = 'ProfilePhotos'), 0,
  'logged-out visitors cannot see profile pictures');
reset role;

-- ---------- Emailed confirm/decline links ----------
-- The server stores these actions as 'confirm' / 'decline' (server/src/lib/notify.ts).
select is(
  (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.action_tokens'::regclass and conname = 'action_tokens_action_check'),
  $$CHECK ((action = ANY (ARRAY['confirm'::text, 'decline'::text])))$$,
  'action tokens accept exactly the actions the server creates');

-- ---------- Guard for future work ----------
select is(
  (select array_agg(tablename || '.' || policyname) from pg_policies
    where schemaname = 'public' and 'authenticated' = any(roles)
      and coalesce(qual, '') !~ '(is_active_member|is_admin|is_participant)'
      and coalesce(with_check, '') !~ '(is_active_member|is_admin|is_participant)'),
  null, 'every signed-in policy requires an active member');

select * from finish();
rollback;
