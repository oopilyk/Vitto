-- A test account that is new every time it signs in. Redefined: the test
-- account is now kli95@jh.edu (kyleli2220@gmail.com is no longer one).
--
-- `reset_test_account()` puts the signed-in account back to the moment after
-- sign-up: no pet, no history, no friends, a profile with only its username,
-- so the app runs onboarding, the tour and every first-time tip again. The app
-- calls it on each sign-in of an account on the list (see isFreshStartAccount
-- in packages/core/src/domain/devAccess.ts); the list here is what enforces it,
-- so no other account can wipe itself through this.
--
-- What it keeps: the login, the username chosen at sign-up, Plus
-- (companion_entitlements), and the per-day usage counters (AI calls, searches,
-- invite and report attempts), so a reset is never a way round a limit. Reports
-- filed by or about the account stay too: they are the moderation record.
--
-- A pet the account created that someone else still cares for is handed to
-- them first, as delete_my_account does, rather than taken away.

create or replace function public.reset_test_account()
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  caller_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  shared_pet record;
  survivor uuid;
  kept_username text;
begin
  if caller is null then
    raise exception using message = 'NOT_SIGNED_IN';
  end if;
  if caller_email not in ('kli95@jh.edu') then
    raise exception using message = 'NOT_A_TEST_ACCOUNT';
  end if;

  -- A pet someone else still cares for goes to them, not away.
  for shared_pet in
    select p.id from public.pets p where p.user_id = caller
  loop
    select m.user_id into survivor
    from public.pet_members m
    where m.pet_id = shared_pet.id
      and m.user_id <> caller
      and m.left_at is null
    order by m.joined_at asc, m.user_id asc
    limit 1;

    if survivor is not null then
      perform set_config('vitto.transfer_pet', 'on', true);
      update public.pets set user_id = survivor where id = shared_pet.id;
      perform set_config('vitto.transfer_pet', '', true);
      delete from public.pet_members where pet_id = shared_pet.id and user_id = caller;
    end if;
  end loop;

  -- Its own pets, with their chat, memories, care log and invites (cascade).
  delete from public.pets where user_id = caller;
  -- Seats on pets it only joined.
  delete from public.pet_members where user_id = caller;
  delete from public.pet_care_log where user_id = caller;
  delete from public.pet_invites where created_by = caller;

  -- Its history and settings.
  delete from public.health_events where user_id = caller;
  delete from public.daily_steps where user_id = caller;
  delete from public.workouts where user_id = caller;
  delete from public.workout_templates where user_id = caller;
  delete from public.meal_analyses where user_id = caller;
  delete from public.companion_state where user_id = caller;
  delete from public.companion_memories where user_id = caller;
  delete from public.companion_messages where user_id = caller;
  delete from public.companion_events where user_id = caller;
  delete from public.push_devices where user_id = caller;

  -- Friends, either way round.
  delete from public.friend_requests where requester_id = caller or addressee_id = caller;
  delete from public.friend_reactions where from_user = caller or to_user = caller;
  delete from public.user_blocks where blocker_id = caller or blocked_id = caller;

  -- The profile as sign-up leaves it: the username and nothing else.
  select username into kept_username from public.profiles where id = caller;
  delete from public.profiles where id = caller;
  insert into public.profiles (id, display_name, username)
  values (caller, caller_email, kept_username);
end;
$$;

revoke all on function public.reset_test_account() from public, anon;
grant execute on function public.reset_test_account() to authenticated;
