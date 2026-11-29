-- People who raise a pet together are friends.
--
-- Joining a pet (redeem_pet_invite adds or re-activates a `pet_members` row)
-- now also makes the newcomer friends with everyone else still caring for
-- that pet, so its owner and partner can see each other's pets and send
-- reactions without a separate request. Existing shared pets are backfilled.
--
-- Rules:
--   * never between two people where either has blocked the other;
--   * a pending request between them is accepted rather than duplicated;
--   * an accepted friendship is left alone;
--   * not counted against the 20-a-day friend request limit (nobody sent one).
-- Unfriending afterwards is still allowed and does not end the shared pet:
-- sharing is its own membership.

-- The daily request limit skips rows this file inserts itself.
create or replace function public.limit_friend_requests()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  sent integer;
begin
  if current_setting('vitto.care_partner_friends', true) = 'on' then
    return new;
  end if;
  -- One at a time per sender, so a burst cannot all read the same count.
  perform pg_advisory_xact_lock(hashtext('friend_requests:' || new.requester_id::text));
  delete from friend_request_sends
  where requester_id = new.requester_id and created_at < now() - interval '24 hours';
  select count(*) into sent from friend_request_sends where requester_id = new.requester_id;
  if sent >= 20 then
    raise exception 'You''ve sent a lot of friend requests today. Try again tomorrow.'
      using errcode = 'P0001';
  end if;
  insert into friend_request_sends (requester_id) values (new.requester_id);
  return new;
end;
$$;

revoke all on function public.limit_friend_requests() from public, anon, authenticated;

-- Makes two people friends, if they may be. Internal: not callable by clients.
create or replace function public.befriend_care_partners(p_a uuid, p_b uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_a is null or p_b is null or p_a = p_b then
    return;
  end if;
  if public.blocked_between(p_a, p_b) then
    return;
  end if;
  -- Already friends: nothing to do.
  if exists (
    select 1 from friend_requests
    where status = 'accepted'
      and ((requester_id = p_a and addressee_id = p_b) or (requester_id = p_b and addressee_id = p_a))
  ) then
    return;
  end if;
  -- A request one of them already sent: accept it.
  update friend_requests
  set status = 'accepted', responded_at = now()
  where status = 'pending'
    and ((requester_id = p_a and addressee_id = p_b) or (requester_id = p_b and addressee_id = p_a));
  if found then
    return;
  end if;
  perform set_config('vitto.care_partner_friends', 'on', true);
  -- The table has no default id (the app supplies one), so this does too.
  insert into friend_requests (id, requester_id, addressee_id, status, responded_at)
  values (gen_random_uuid(), p_a, p_b, 'accepted', now());
  perform set_config('vitto.care_partner_friends', '', true);
end;
$$;

revoke all on function public.befriend_care_partners(uuid, uuid) from public, anon, authenticated;

-- On joining (or rejoining) a pet: friends with its other current members.
create or replace function public.befriend_on_pet_join()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  other uuid;
begin
  if new.left_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.left_at is null then
    -- Already an active member: not a join.
    return new;
  end if;
  for other in
    select user_id from pet_members
    where pet_id = new.pet_id and user_id <> new.user_id and left_at is null
  loop
    perform public.befriend_care_partners(new.user_id, other);
  end loop;
  return new;
end;
$$;

revoke all on function public.befriend_on_pet_join() from public, anon, authenticated;

drop trigger if exists pet_members_befriend on public.pet_members;
create trigger pet_members_befriend
  after insert or update of left_at on public.pet_members
  for each row execute function public.befriend_on_pet_join();

-- Backfill: everyone already sharing a pet.
do $$
declare
  pair record;
begin
  for pair in
    select a.user_id as a_id, b.user_id as b_id
    from pet_members a
    join pet_members b on b.pet_id = a.pet_id and b.user_id > a.user_id
    where a.left_at is null and b.left_at is null
  loop
    perform public.befriend_care_partners(pair.a_id, pair.b_id);
  end loop;
end;
$$;
