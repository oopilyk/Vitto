import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createPet } from './domain/pet';
import { withSurveyDefaults } from './domain/macroTargets';
import { configureCore } from './config';
import { SupabaseRepository } from './supabaseRepository';

/**
 * A chainable, thenable stand-in for the supabase-js query builder. Pass-through
 * methods return the builder itself, so any `.from().update().eq().is()` chain
 * type-checks; awaiting the builder resolves the next queued response (an empty
 * success by default), while `single`/`maybeSingle`/`upsert` are plain mocks a
 * test resolves directly. `mockReset` restores each original implementation.
 */
const chain: Record<string, unknown> = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const passThrough = () => vi.fn((..._args: any[]) => chain);
const upsert = vi.fn();
const single = vi.fn();
const maybeSingle = vi.fn();
const update = passThrough();
const insert = passThrough();
const select = passThrough();
const eq = passThrough();
const neq = passThrough();
const is = passThrough();
const gt = passThrough();
const order = passThrough();
const limit = passThrough();
const rpc = vi.fn();
const from = vi.fn((_table: string) => chain);
const responses: unknown[] = [];
Object.assign(chain, {
  upsert, update, insert, select, eq, neq, is, gt, order, limit, single, maybeSingle,
  then: (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
    Promise.resolve(responses.shift() ?? { data: null, error: null }).then(onFulfilled, onRejected),
});
configureCore({
  supabase: {
    from,
    rpc,
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
  } as unknown as SupabaseClient,
});

beforeEach(() => {
  for (const fn of [upsert, single, maybeSingle, update, insert, select, eq, neq, is, gt, order, limit, rpc, from]) fn.mockReset();
  responses.length = 0;
});

const petRow = (over: Record<string, unknown> = {}) => ({
  id: 'pet-1',
  user_id: 'user-1',
  name: 'Blue',
  species: 'cat',
  breed: null,
  level: 4,
  xp: 66,
  health: 51,
  energy: 19,
  happiness: 31,
  nutrition: 27,
  strength: 22,
  pushing_strength: 8,
  pulling_strength: 0,
  leg_strength: 0,
  endurance: 35,
  recovery: 74,
  mood: 'hungry',
  last_event_at: null,
  created_at: '2026-08-28T20:34:03.748Z',
  adopted_at: '2026-09-01T19:17:44.627Z',
  ...over,
});

describe('SupabaseRepository.savePet', () => {
  beforeEach(() => upsert.mockReset());

  it('retries without a column the database has not migrated yet', async () => {
    upsert
      .mockResolvedValueOnce({
        error: { code: 'PGRST204', message: "Could not find the 'charge' column of 'pets' in the schema cache" },
      })
      .mockResolvedValueOnce({ error: null });

    await new SupabaseRepository().savePet(createPet('user-1', 'Miso'));

    expect(upsert).toHaveBeenCalledTimes(2);
    expect(upsert.mock.calls[0][0]).toHaveProperty('charge');
    expect(upsert.mock.calls[1][0]).not.toHaveProperty('charge');
    expect(upsert.mock.calls[1][0]).toHaveProperty('happiness');
  });

  it('drops each missing column in turn rather than giving up after one', async () => {
    upsert
      .mockResolvedValueOnce({
        error: { code: 'PGRST204', message: "Could not find the 'charge' column of 'pets' in the schema cache" },
      })
      .mockResolvedValueOnce({ error: { code: '42703', message: 'column pets.adopted_at does not exist' } })
      .mockResolvedValueOnce({ error: null });

    await new SupabaseRepository().savePet(createPet('user-1', 'Miso'));

    expect(upsert).toHaveBeenCalledTimes(3);
    expect(upsert.mock.calls[2][0]).not.toHaveProperty('charge');
    expect(upsert.mock.calls[2][0]).not.toHaveProperty('adopted_at');
  });

  it('rethrows an error that is not about a missing column', async () => {
    const failure = { code: '23505', message: 'duplicate key value violates unique constraint' };
    upsert.mockResolvedValue({ error: failure });

    await expect(new SupabaseRepository().savePet(createPet('user-1', 'Miso'))).rejects.toBe(failure);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('rounds fractional stats so integer columns never reject the write', async () => {
    upsert.mockResolvedValue({ error: null });
    const pet = { ...createPet('user-1', 'Miso'), energy: 80.44199050925926 };

    await new SupabaseRepository().savePet(pet);

    expect(upsert.mock.calls[0][0].energy).toBe(80);
  });
});

describe('SupabaseRepository.saveProfile', () => {
  beforeEach(() => upsert.mockReset());

  const profile = withSurveyDefaults({
    age: 30, sex: 'other', heightCm: 170, heightUnit: 'cm', weightKg: 70, weightUnit: 'kg', activity: 'moderate', goal: 'maintain',
  });

  it.each([
    [undefined, null],
    [0, null],
    [150, 150],
  ])('writes a screen-time budget of %s as %s so the 1..1440 check never rejects the row', async (budget, column) => {
    upsert.mockResolvedValue({ error: null });

    await new SupabaseRepository().saveProfile({ ...profile, screenTimeBudgetMinutes: budget });

    expect(upsert.mock.calls[0][0].screen_time_budget_minutes).toBe(column);
  });

  it.each([
    [undefined, null],
    ['', null],
    ['   ', null],
    ['  Alex ', 'Alex'],
  ])('writes a display name of %j as %j', async (displayName, column) => {
    upsert.mockResolvedValue({ error: null });

    await new SupabaseRepository().saveProfile({ ...profile, displayName });

    expect(upsert.mock.calls[0][0].display_name).toBe(column);
  });

  it('creates the row when the account has none, instead of writing nothing at all', async () => {
    // The regression: this used to be `.update().eq('id')`, and PostgREST does
    // not call "matched zero rows" an error. An account with no profiles row
    // therefore saved nothing and was told it had worked.
    upsert.mockResolvedValue({ error: null });

    await new SupabaseRepository().saveProfile(profile);

    expect(upsert.mock.calls[0][0].id).toBe('user-1');
    expect(upsert.mock.calls[0][1]).toEqual({ onConflict: 'id' });
  });

  it('refuses to drop the conflict key when retrying a missing column', async () => {
    // Dropping `id` would turn the retry into a blind insert, so a database that
    // claims the primary key is missing is a real error, not something to work around.
    upsert.mockResolvedValue({
      error: { code: 'PGRST204', message: "Could not find the 'id' column of 'profiles' in the schema cache" },
    });

    await expect(new SupabaseRepository().saveProfile(profile)).rejects.toMatchObject({ code: 'PGRST204' });
    expect(upsert).toHaveBeenCalledTimes(1);
  });
});

describe('SupabaseRepository.loadProfile', () => {
  const profileRow = (over: Record<string, unknown> = {}) => ({
    id: 'user-1', age: 30, sex: 'other', height_cm: 170, height_unit: 'cm', weight_kg: 70, weight_unit: 'kg', activity: 'moderate', goal: 'maintain', ...over,
  });

  it('maps a real display name', async () => {
    maybeSingle.mockResolvedValueOnce({ data: profileRow({ display_name: 'Alex' }), error: null });

    expect((await new SupabaseRepository().loadProfile())?.displayName).toBe('Alex');
  });

  it.each([
    ['the sign-up email handle_new_user seeded', 'alex@example.com'],
    ['a blank name', '   '],
    ['no name', null],
  ])('leaves displayName unset for %s', async (_label, stored) => {
    maybeSingle.mockResolvedValueOnce({ data: profileRow({ display_name: stored }), error: null });

    expect((await new SupabaseRepository().loadProfile())?.displayName).toBeUndefined();
  });

  it('ages a profile from its birth year rather than the age stored at sign-up', async () => {
    const year = new Date().getFullYear();
    maybeSingle.mockResolvedValueOnce({ data: profileRow({ age: 17, birth_year: year - 40 }), error: null });
    const age = (await new SupabaseRepository().loadProfile())?.age;
    expect(age === 39 || age === 40).toBe(true);
  });
});

describe('SupabaseRepository.loadPet', () => {
  beforeEach(() => single.mockReset());

  it('falls back to created_at when adopted_at was stamped by the migration', async () => {
    // The `adopted_at` column was added `not null default now()`, so a pet that
    // predates it carries the migration's run time. Trusting it restarted the
    // dashboard's day count and let the care streak exceed the pet's own age.
    responses.push({ data: [petRow()], error: null });

    const pet = await new SupabaseRepository().loadPet();

    expect(pet?.adoptedAt).toBe('2026-08-28T20:34:03.748Z');
  });

  it('keeps adopted_at when it is the earlier of the two', async () => {
    responses.push({
      data: [petRow({ adopted_at: '2026-08-28T20:34:03.748Z', created_at: '2026-08-29T09:00:00.000Z' })],
      error: null,
    });

    const pet = await new SupabaseRepository().loadPet();

    expect(pet?.adoptedAt).toBe('2026-08-28T20:34:03.748Z');
  });

  it('uses created_at when the adopted_at column has not been migrated in', async () => {
    responses.push({ data: [petRow({ adopted_at: null })], error: null });

    const pet = await new SupabaseRepository().loadPet();

    expect(pet?.adoptedAt).toBe('2026-08-28T20:34:03.748Z');
  });

  it('returns null rather than throwing when the account has no pet', async () => {
    responses.push({ data: [], error: null });

    expect(await new SupabaseRepository().loadPet()).toBeNull();
  });
});

describe('SupabaseRepository.loadPet version', () => {
  it('maps the row version', async () => {
    responses.push({ data: [petRow({ version: 7 })], error: null });

    expect((await new SupabaseRepository().loadPet())?.version).toBe(7);
  });

  it('defaults to 0 on a database without the column', async () => {
    responses.push({ data: [petRow()], error: null });

    expect((await new SupabaseRepository().loadPet())?.version).toBe(0);
  });
});

describe('SupabaseRepository pet collection', () => {
  it('reads the base flag and the owned animals', async () => {
    responses.push({ data: [petRow({ breed: 'fox', show_base: true, owned_breeds: ['bear', 'fox'] })], error: null });

    const pet = await new SupabaseRepository().loadPet();
    expect(pet?.showBase).toBe(true);
    expect(pet?.ownedBreeds).toEqual(['bear', 'fox']);
  });

  it('reads a database without the columns as no pick and nothing extra owned', async () => {
    responses.push({ data: [petRow()], error: null });

    const pet = await new SupabaseRepository().loadPet();
    expect(pet?.showBase).toBeUndefined();
    expect(pet?.ownedBreeds).toBeUndefined();
  });

  it('saves the base flag but never the owned animals, which only switch_pet_breed adds to', async () => {
    maybeSingle.mockResolvedValueOnce({ data: { version: 4 }, error: null });

    await new SupabaseRepository().savePetIfUnchanged(
      { ...createPet('user-1', 'Miso', 'dog', 'fox'), showBase: true, ownedBreeds: ['bear', 'fox'], version: 3 },
      3,
    );

    const payload = update.mock.calls[0][0];
    expect(payload).toMatchObject({ show_base: true, chosen_build: null });
    expect(payload).not.toHaveProperty('owned_breeds');
  });
});

describe('SupabaseRepository room themes', () => {
  it('reads the theme and the themes bought, ignoring any it does not know', async () => {
    responses.push({ data: [petRow({ room_theme: 'space', owned_room_themes: ['space', 'moon'] })], error: null });

    const pet = await new SupabaseRepository().loadPet();
    expect(pet?.roomTheme).toBe('space');
    expect(pet?.ownedRoomThemes).toEqual(['space']);
  });

  it('never saves the theme, which only switch_pet_room_theme changes', async () => {
    maybeSingle.mockResolvedValueOnce({ data: { version: 4 }, error: null });

    await new SupabaseRepository().savePetIfUnchanged(
      { ...createPet('user-1', 'Miso'), roomTheme: 'space', ownedRoomThemes: ['space'], version: 3 },
      3,
    );

    const payload = update.mock.calls[0][0];
    expect(payload).not.toHaveProperty('room_theme');
    expect(payload).not.toHaveProperty('owned_room_themes');
  });

  it('switches through the server and reports a short balance', async () => {
    rpc.mockResolvedValueOnce({
      data: [{ room_theme: 'space', owned_room_themes: ['space'], coins: 20, version: 9 }],
      error: null,
    });
    await expect(new SupabaseRepository().switchRoomTheme('pet-1', 'space')).resolves.toEqual({
      roomTheme: 'space',
      ownedRoomThemes: ['space'],
      coins: 20,
      version: 9,
    });
    expect(rpc).toHaveBeenCalledWith('switch_pet_room_theme', { p_pet_id: 'pet-1', p_theme: 'space' });

    rpc.mockResolvedValueOnce({ data: null, error: { message: 'NOT_ENOUGH_COINS', details: '120' } });
    await expect(new SupabaseRepository().switchRoomTheme('pet-1', 'space')).rejects.toMatchObject({ coins: 120 });
  });
});

describe('SupabaseRepository.savePetIfUnchanged', () => {
  const pet = { ...createPet('user-1', 'Miso'), version: 3 };

  it('reports a conflict when no row matched the expected version', async () => {
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });

    const result = await new SupabaseRepository().savePetIfUnchanged(pet, 3);

    expect(result).toEqual({ status: 'conflict' });
    expect(from).toHaveBeenCalledWith('pets');
    expect(eq).toHaveBeenCalledWith('id', pet.id);
    expect(eq).toHaveBeenCalledWith('version', 3);
    expect(select).toHaveBeenCalledWith('version');
    expect(upsert).not.toHaveBeenCalled();
  });

  it('returns the new version from the row it wrote', async () => {
    maybeSingle.mockResolvedValueOnce({ data: { version: 4 }, error: null });

    expect(await new SupabaseRepository().savePetIfUnchanged(pet, 3)).toEqual({ status: 'saved', version: 4 });
  });

  it('never sends id, user_id or version in the update payload', async () => {
    maybeSingle.mockResolvedValueOnce({ data: { version: 4 }, error: null });

    await new SupabaseRepository().savePetIfUnchanged(pet, 3);

    const payload = update.mock.calls[0][0];
    expect(payload).not.toHaveProperty('id');
    expect(payload).not.toHaveProperty('user_id');
    expect(payload).not.toHaveProperty('version');
    expect(payload).toHaveProperty('energy');
    expect(payload).toHaveProperty('last_event_at');
  });

  it.each([
    ['PGRST204', "Could not find the 'version' column of 'pets' in the schema cache"],
    ['42703', 'column pets.version does not exist'],
  ])('falls back to the plain upsert on a %s for the version column', async (code, message) => {
    maybeSingle.mockResolvedValueOnce({ data: null, error: { code, message } });
    upsert.mockResolvedValue({ error: null });

    const result = await new SupabaseRepository().savePetIfUnchanged(pet, 3);

    expect(result).toEqual({ status: 'saved', version: 3 });
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0][0]).toMatchObject({ id: pet.id, user_id: 'user-1' });
  });

  it('rethrows any other error', async () => {
    const failure = { code: '42501', message: 'new row violates row-level security policy' };
    maybeSingle.mockResolvedValueOnce({ data: null, error: failure });

    await expect(new SupabaseRepository().savePetIfUnchanged(pet, 3)).rejects.toBe(failure);
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe('SupabaseRepository.loadPetMembers', () => {
  it('reads through get_pet_members and maps rows to camelCase', async () => {
    rpc.mockResolvedValueOnce({
      data: [
        { user_id: 'user-1', role: 'owner', joined_at: '2026-08-01T00:00:00Z', left_at: null, display_name: null, username: 'kylipoo' },
        // No `username` key at all: a database that has not run the migration
        // adding it, which must still map cleanly rather than throwing.
        { user_id: 'user-2', role: 'partner', joined_at: '2026-09-01T00:00:00Z', left_at: '2026-09-05T00:00:00Z', display_name: 'Alex' },
      ],
      error: null,
    });

    const members = await new SupabaseRepository().loadPetMembers('pet-1');

    expect(rpc).toHaveBeenCalledWith('get_pet_members', { p_pet_id: 'pet-1' });
    expect(members).toEqual([
      { userId: 'user-1', role: 'owner', joinedAt: '2026-08-01T00:00:00Z', leftAt: undefined, displayName: null, username: 'kylipoo' },
      { userId: 'user-2', role: 'partner', joinedAt: '2026-09-01T00:00:00Z', leftAt: '2026-09-05T00:00:00Z', displayName: 'Alex', username: null },
    ]);
  });

  it('throws the RPC error (e.g. NOT_A_MEMBER)', async () => {
    const failure = { code: 'P0001', message: 'NOT_A_MEMBER' };
    rpc.mockResolvedValueOnce({ data: null, error: failure });

    await expect(new SupabaseRepository().loadPetMembers('pet-1')).rejects.toBe(failure);
  });
});

describe('SupabaseRepository.loadEvents', () => {
  it("keeps each row's owner, so re-saving a loaded row (the day's steps) passes row-level security", async () => {
    responses.push({
      data: [{ id: 'e1', user_id: 'user-1', occurred_at: '2026-10-21T00:00:00Z', type: 'STEP_ACTIVITY', source: 'healthkit', metadata: { steps: 4234 } }],
      error: null,
    });
    const [event] = await new SupabaseRepository().loadEvents();
    expect(event).toEqual({ id: 'e1', userId: 'user-1', occurredAt: '2026-10-21T00:00:00Z', type: 'STEP_ACTIVITY', source: 'healthkit', metadata: { steps: 4234 } });
  });
});

describe('SupabaseRepository.loadCareLog', () => {
  it('reads newest first with the default limit and maps rows', async () => {
    responses.push({
      data: [{ id: 'log-1', pet_id: 'pet-1', user_id: 'user-2', type: 'MEAL', occurred_at: '2026-09-07T10:00:00Z' }],
      error: null,
    });

    const log = await new SupabaseRepository().loadCareLog('pet-1');

    expect(from).toHaveBeenCalledWith('pet_care_log');
    expect(eq).toHaveBeenCalledWith('pet_id', 'pet-1');
    expect(order).toHaveBeenCalledWith('occurred_at', { ascending: false });
    expect(limit).toHaveBeenCalledWith(50);
    expect(log).toEqual([{ id: 'log-1', petId: 'pet-1', userId: 'user-2', type: 'MEAL', occurredAt: '2026-09-07T10:00:00Z' }]);
  });

  it('honours an explicit limit', async () => {
    await new SupabaseRepository().loadCareLog('pet-1', 5);

    expect(limit).toHaveBeenCalledWith(5);
  });
});

describe('SupabaseRepository.appendCareLog', () => {
  it('inserts only type and time, never a label or metadata', async () => {
    await new SupabaseRepository().appendCareLog({ petId: 'pet-1', userId: 'user-1', type: 'WORKOUT', occurredAt: '2026-09-07T10:00:00Z' });

    expect(from).toHaveBeenCalledWith('pet_care_log');
    expect(insert.mock.calls[0][0]).toEqual({ pet_id: 'pet-1', user_id: 'user-1', type: 'WORKOUT', occurred_at: '2026-09-07T10:00:00Z' });
  });

  it('throws the insert error so the caller can decide to ignore it', async () => {
    const failure = { code: '42501', message: 'row-level security' };
    responses.push({ data: null, error: failure });

    await expect(new SupabaseRepository().appendCareLog({ petId: 'pet-1', userId: 'user-1', type: 'WORKOUT', occurredAt: '2026-09-07T10:00:00Z' })).rejects.toBe(failure);
  });
});

const inviteRow = (over: Record<string, unknown> = {}) => ({
  id: 'invite-1',
  pet_id: 'pet-1',
  created_by: 'user-1',
  code: 'ABCDEF',
  created_at: '2026-09-07T10:00:00.000Z',
  expires_at: '2026-09-14T10:00:00.000Z',
  redeemed_at: null,
  revoked_at: null,
  ...over,
});

describe('SupabaseRepository.loadOpenInvite', () => {
  it('filters to unredeemed, unrevoked, unexpired and maps the newest', async () => {
    maybeSingle.mockResolvedValueOnce({ data: inviteRow(), error: null });

    const invite = await new SupabaseRepository().loadOpenInvite('pet-1');

    expect(from).toHaveBeenCalledWith('pet_invites');
    expect(eq).toHaveBeenCalledWith('pet_id', 'pet-1');
    expect(is).toHaveBeenCalledWith('redeemed_at', null);
    expect(is).toHaveBeenCalledWith('revoked_at', null);
    expect(gt.mock.calls[0][0]).toBe('expires_at');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(limit).toHaveBeenCalledWith(1);
    expect(invite).toEqual({
      id: 'invite-1', petId: 'pet-1', code: 'ABCDEF', createdAt: '2026-09-07T10:00:00.000Z', expiresAt: '2026-09-14T10:00:00.000Z', redeemedAt: undefined, revokedAt: undefined,
    });
  });

  it('returns null when there is none', async () => {
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });

    expect(await new SupabaseRepository().loadOpenInvite('pet-1')).toBeNull();
  });
});

describe('SupabaseRepository.createInvite', () => {
  it('has the server make the code and expiry, never the client', async () => {
    rpc.mockResolvedValueOnce({ data: inviteRow({ code: 'ABCDEFGH' }), error: null });

    const invite = await new SupabaseRepository().createInvite('pet-1');

    expect(rpc).toHaveBeenCalledWith('create_pet_invite', { p_pet_id: 'pet-1' });
    expect(insert).not.toHaveBeenCalled();
    expect(invite.code).toBe('ABCDEFGH');
  });

  it('throws the RPC error so the caller can show it', async () => {
    const failure = { code: '42501', message: 'NOT_YOUR_PET' };
    rpc.mockResolvedValueOnce({ data: null, error: failure });

    await expect(new SupabaseRepository().createInvite('pet-1')).rejects.toBe(failure);
  });
});

describe('SupabaseRepository.revokeInvite', () => {
  it('stamps revoked_at on that invite', async () => {
    await new SupabaseRepository().revokeInvite('invite-1');

    expect(from).toHaveBeenCalledWith('pet_invites');
    expect(update.mock.calls[0][0]).toEqual({ revoked_at: expect.any(String) });
    expect(eq).toHaveBeenCalledWith('id', 'invite-1');
  });
});

describe('SupabaseRepository.redeemInvite', () => {
  it('normalises the code and returns the joined pet id', async () => {
    rpc.mockResolvedValueOnce({ data: 'pet-9', error: null });

    const petId = await new SupabaseRepository().redeemInvite('abc-def');

    expect(rpc).toHaveBeenCalledWith('redeem_pet_invite', { p_code: 'ABCDEF' });
    expect(petId).toBe('pet-9');
  });

  it('never asks the server to leave a pet on the caller\'s behalf', async () => {
    // Joining adds a second pet; `p_confirm_leave` is inert server-side now and
    // must not be sent, so a stale "make room" path can never come back by
    // accident.
    rpc.mockResolvedValueOnce({ data: 'pet-9', error: null });

    await new SupabaseRepository().redeemInvite('ABCDEF');

    const [, args] = rpc.mock.calls[0];
    expect(args).not.toHaveProperty('p_confirm_leave');
  });

  it('treats an empty answer as an invalid code, whatever the reason', async () => {
    // Unknown, used and expired codes all come back empty from the server.
    rpc.mockResolvedValueOnce({ data: null, error: null });

    await expect(new SupabaseRepository().redeemInvite('ABCDEFGH')).rejects.toThrow('INVITE_INVALID');
  });

  it('throws the RPC error so inviteErrorMessage can map its code', async () => {
    const failure = { code: 'P0001', message: 'HAS_ACTIVE_PET' };
    rpc.mockResolvedValueOnce({ data: null, error: failure });

    await expect(new SupabaseRepository().redeemInvite('ABCDEF')).rejects.toBe(failure);
  });
});

describe('SupabaseRepository.loadPets', () => {
  it('returns only pets the caller is an active member of', async () => {
    // `pets` carries a second SELECT policy letting an accepted friend view a
    // friend's pet, and RLS policies are OR'd — so a bare `select *` also
    // returned every friend's pet and the switcher showed them as the user's
    // own. The join is the real rule.
    responses.push({ data: [petRow({ pet_members: [{ user_id: 'user-1', left_at: null }] })], error: null });

    const pets = await new SupabaseRepository().loadPets();

    expect(select).toHaveBeenCalledWith('*, pet_members!inner(user_id, left_at)');
    expect(eq).toHaveBeenCalledWith('pet_members.user_id', 'user-1');
    expect(is).toHaveBeenCalledWith('pet_members.left_at', null);
    expect(pets).toHaveLength(1);
    // The join is a filter, not part of the pet.
    expect(pets[0]).not.toHaveProperty('pet_members');
  });

  it('is empty when nobody is signed in, rather than reading whatever RLS allows', async () => {
    configureCore({
      supabase: {
        from,
        rpc,
        auth: { getUser: async () => ({ data: { user: null } }) },
      } as unknown as SupabaseClient,
    });

    expect(await new SupabaseRepository().loadPets()).toEqual([]);
    expect(from).not.toHaveBeenCalled();

    configureCore({
      supabase: {
        from,
        rpc,
        auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
      } as unknown as SupabaseClient,
    });
  });
});

describe('SupabaseRepository.deleteAccount', () => {
  it('calls the delete_my_account RPC', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });

    await new SupabaseRepository().deleteAccount();

    expect(rpc).toHaveBeenCalledWith('delete_my_account');
  });

  it('throws rather than reporting success when the delete fails', async () => {
    // The caller signs the user out on success, so a swallowed error here would
    // look exactly like a completed deletion.
    const failure = { code: 'P0001', message: 'NOT_SIGNED_IN' };
    rpc.mockResolvedValueOnce({ data: null, error: failure });

    await expect(new SupabaseRepository().deleteAccount()).rejects.toBe(failure);
  });
});

describe('SupabaseRepository.leavePet', () => {
  it('leaves the named pet, not whichever one the server finds first', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });

    await new SupabaseRepository().leavePet('pet-9');

    expect(rpc).toHaveBeenCalledWith('leave_pet', { p_pet_id: 'pet-9' });
  });

  it('throws the RPC error', async () => {
    const failure = { code: 'P0001', message: 'NOT_SIGNED_IN' };
    rpc.mockResolvedValueOnce({ data: null, error: failure });

    await expect(new SupabaseRepository().leavePet('pet-9')).rejects.toBe(failure);
  });
});

describe('workout routines with the account', () => {
  const routine = { id: 'r1', name: 'Push day', exercises: [], updatedAt: '2026-10-13T10:00:00Z' };

  it("reads the account's routines", async () => {
    maybeSingle.mockResolvedValueOnce({ data: { templates: [routine] }, error: null });
    expect(await new SupabaseRepository().loadWorkoutTemplates()).toEqual([routine]);
    expect(from).toHaveBeenCalledWith('workout_templates');
  });

  it('says "never saved" (null), not "none", when the account has no row yet', async () => {
    maybeSingle.mockResolvedValueOnce({ data: null, error: null });
    expect(await new SupabaseRepository().loadWorkoutTemplates()).toBeNull();
  });

  it('treats a table that is not there yet as never saved, and saving to it as a no-op', async () => {
    maybeSingle.mockResolvedValueOnce({ data: null, error: { code: 'PGRST205', message: 'not in schema cache' } });
    expect(await new SupabaseRepository().loadWorkoutTemplates()).toBeNull();
    upsert.mockResolvedValueOnce({ error: { code: '42P01', message: 'relation does not exist' } });
    await expect(new SupabaseRepository().saveWorkoutTemplates([routine])).resolves.toBeUndefined();
  });

  it('saves the whole list on the signed-in account', async () => {
    upsert.mockResolvedValueOnce({ error: null });
    await new SupabaseRepository().saveWorkoutTemplates([routine]);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'user-1', templates: [routine] }),
      { onConflict: 'user_id' },
    );
  });

  it('reports a real failure rather than pretending it saved', async () => {
    upsert.mockResolvedValueOnce({ error: { code: '500', message: 'boom' } });
    await expect(new SupabaseRepository().saveWorkoutTemplates([routine])).rejects.toBeTruthy();
  });
});
