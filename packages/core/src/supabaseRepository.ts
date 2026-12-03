import type { PersonalityDials } from './companion/types';
import { isHealthEventType, type HealthEvent } from './domain/health';
import type { WorkoutTemplate } from './domain/workoutTemplates';
import { parseSchedule, type TrainingSchedule } from './domain/trainingSchedule';
import { chargeOf, evolvedBuildOf, isPetVoice, type EvolvedBuild, type PetBreed, type PetState } from './domain/pet';
import { isRoomTheme, type RoomTheme } from './domain/roomThemes';
import { sanitizeMeals } from './domain/hunger';
import { focusAreasOf, withSurveyDefaults, type BodyProfile } from './domain/macroTargets';
import { birthYearToSave, withCurrentAge } from './domain/ageGate';
import {
  normalizeInviteCode,
  type CareLogEntry,
  type PetInvite,
  type PetMember,
  type PetSaveResult,
} from './domain/carePartners';
import { requireSupabase } from './config';
import { t } from './i18n';

type PetRow = Omit<PetState, 'voice' | 'userId' | 'lastEventAt' | 'pushingStrength' | 'pullingStrength' | 'legStrength' | 'adoptedAt' | 'personality' | 'evolvedBuild' | 'earnedBuilds' | 'chosenBuild' | 'showBase' | 'ownedBreeds' | 'roomTheme' | 'ownedRoomThemes' | 'coins' | 'careAreas' | 'recentMeals' | 'charge'> & { user_id: string; last_event_at: string | null; pushing_strength: number; pulling_strength: number; leg_strength: number; adopted_at: string | null; created_at: string | null; personality: string | null; persona: string | null; personality_dials: PersonalityDials | null; care_areas?: string[] | null; recent_meals?: unknown; charge?: number | null; evolved_build?: string | null; earned_builds?: string[] | null; chosen_build?: string | null; show_base?: boolean | null; owned_breeds?: PetBreed[] | null; room_theme?: string | null; owned_room_themes?: string[] | null; coins?: number | null; voice?: string | null };
type HealthEventRow = HealthEvent & { user_id: string; occurred_at: string };
type PetMemberRow = { user_id: string; role: PetMember['role']; joined_at: string; left_at: string | null; display_name: string | null; username?: string | null };
type PetInviteRow = { id: string; pet_id: string; code: string; created_at: string; expires_at: string; redeemed_at: string | null; revoked_at: string | null };
type CareLogRow = { id: string; pet_id: string; user_id: string; type: CareLogEntry['type']; occurred_at: string };

const CARE_LOG_DEFAULT_LIMIT = 50;

const toPetMember = (row: PetMemberRow): PetMember => ({
  userId: row.user_id,
  role: row.role,
  joinedAt: row.joined_at,
  leftAt: row.left_at ?? undefined,
  displayName: row.display_name ?? null,
  // Absent on a database that has not run 20260915130000 yet, which simply
  // leaves the member named by their display name as before.
  username: row.username ?? null,
});

const toPetInvite = (row: PetInviteRow): PetInvite => ({
  id: row.id,
  petId: row.pet_id,
  code: row.code,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  redeemedAt: row.redeemed_at ?? undefined,
  revokedAt: row.revoked_at ?? undefined,
});

const toCareLogEntry = (row: CareLogRow): CareLogEntry => ({
  id: row.id,
  petId: row.pet_id,
  userId: row.user_id,
  type: row.type,
  occurredAt: row.occurred_at,
});

/**
 * `handle_new_user` seeds `profiles.display_name` from the sign-up email, so a
 * stored name is only a name when it is non-blank and not email-shaped. Mirrors
 * the filter `get_pet_members` applies before showing it to a partner.
 */
const usableDisplayName = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed && !trimmed.includes('@') ? trimmed : undefined;
};

// Every numeric column on `pets` is an integer in Postgres, and decayed stats can
// still arrive fractional from older locally stored pets.
const wholeNumbers = <T extends Record<string, unknown>>(row: T): T =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, typeof value === 'number' ? Math.round(value) : value]),
  ) as T;

/**
 * PostgREST reports an unknown column as PGRST204 on writes and Postgres as 42703
 * on reads; both name the column. Pulling that name out lets a save recover from a
 * database that has not run the latest migration yet, one column at a time.
 */
/**
 * A table the database does not have yet: PostgREST says PGRST205 when it is
 * not in its schema cache, Postgres 42P01. What a not-yet-pushed migration
 * looks like from the client.
 */
const missingTable = (error: { code?: string } | null): boolean =>
  error?.code === 'PGRST205' || error?.code === '42P01';

const missingColumn = (error: { code?: string; message?: string } | null): string | null => {
  if (!error?.message) return null;
  if (error.code !== 'PGRST204' && error.code !== '42703') return null;
  const quoted = error.message.match(/'([a-z_]+)' column/);
  const named = error.message.match(/column (?:[a-z_]+\.)?([a-z_]+) does not exist/);
  return quoted?.[1] ?? named?.[1] ?? null;
};

type WriteResult = { error: { code?: string; message?: string } | null };

/**
 * Writes a row, dropping any column the database does not have yet and retrying,
 * so a pending migration degrades to a partial save instead of losing the write.
 */
const saveDroppingMissingColumns = async (
  payload: Record<string, unknown>,
  write: (row: Record<string, unknown>) => PromiseLike<WriteResult>,
): Promise<void> => {
  let row = payload;
  for (let attempt = 0; attempt <= Object.keys(payload).length; attempt += 1) {
    const { error } = await write(row);
    if (!error) return;
    const column = missingColumn(error);
    // `id` is the upsert's conflict key. Dropping it would turn a retry into a
    // blind insert, so a database that somehow reports it missing is a real
    // error rather than something to work around.
    if (!column || column === 'id' || !(column in row)) throw error;
    const { [column]: _absent, ...remaining } = row;
    row = remaining;
  }
};

/**
 * When a pet was really adopted.
 *
 * `adopted_at` was added by a later migration as `not null default now()`, so
 * every pet that already existed carries the moment that migration ran instead
 * of its adoption date. That made the dashboard restart "Day N with <pet>"
 * while the care streak -- derived from the events themselves -- kept counting,
 * so a pet could show a streak longer than it had existed.
 *
 * A pet cannot have been adopted after the row describing it was written, so the
 * row's own `created_at` is the floor. Taking the earlier of the two repairs the
 * read even on a database where the backfill migration has not run yet.
 */
const resolveAdoptedAt = (adoptedAt: string | null, createdAt: string | null): string => {
  const parsed = [adoptedAt, createdAt]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => ({ value, time: Date.parse(value) }))
    .filter((candidate) => Number.isFinite(candidate.time));
  if (parsed.length === 0) return new Date().toISOString();
  return parsed.reduce((earliest, candidate) =>
    candidate.time < earliest.time ? candidate : earliest,
  ).value;
};

const requireClient = requireSupabase;

/** The `pets` row as the app writes it. No `version`: clients never send one. */
const petPayload = (pet: PetState) =>
  wholeNumbers({
    id: pet.id,
    user_id: pet.userId,
    name: pet.name,
    species: pet.species,
    breed: pet.breed ?? null,
    level: pet.level,
    xp: pet.xp,
    health: pet.health,
    energy: pet.energy,
    happiness: pet.happiness,
    nutrition: pet.nutrition,
    strength: pet.strength,
    pushing_strength: pet.pushingStrength,
    pulling_strength: pet.pullingStrength,
    leg_strength: pet.legStrength,
    endurance: pet.endurance,
    recovery: pet.recovery,
    mood: pet.mood,
    personality: pet.personality ?? null,
    persona: pet.persona ?? null,
    personality_dials: pet.dials ?? null,
    // Only when set: a database without the column (or a pet with no setting)
    // must not fail every save. Only the owner's change sticks (see the
    // pets_guard_care_areas trigger).
    ...(pet.careAreas ? { care_areas: pet.careAreas } : {}),
    // Only once the pet has eaten under calorie hunger, like care_areas above.
    ...(pet.recentMeals ? { recent_meals: pet.recentMeals } : {}),
    // Only once picked, like care_areas: a save from a build without it must not
    // clear a partner's pick. Dropped by saveDroppingMissingColumns until the column exists.
    ...(pet.voice ? { voice: pet.voice } : {}),
    // Energy (sleep and food). Dropped by saveDroppingMissingColumns until the column exists.
    charge: Math.round(chargeOf(pet)),
    evolved_build: pet.evolvedBuild ?? null,
    earned_builds: pet.earnedBuilds ?? null,
    chosen_build: pet.chosenBuild ?? null,
    // Wearing the base look; its own column so builds that predate it never see
    // a 'base' in `chosen_build`. Dropped by saveDroppingMissingColumns until it exists.
    show_base: pet.showBase ?? false,
    // No `owned_breeds` either: only switch_pet_breed adds to it.
    // No `room_theme` or `owned_room_themes`: only switch_pet_room_theme changes them.
    // No `coins`: the server keeps them (pets_coins_and_breed), whatever is sent.
    adopted_at: pet.adoptedAt,
    last_event_at: pet.lastEventAt ?? null,
  });

/** The pet cannot pay for a switch; `coins` is what it has, per the server. */
export class NotEnoughCoinsError extends Error {
  constructor(readonly coins: number) {
    super('NOT_ENOUGH_COINS');
  }
}

export class SupabaseRepository {
  async loadProfile(): Promise<BodyProfile | null> {
    const client = requireClient();
    const { data, error } = await client.from('profiles').select('*').maybeSingle();
    if (error?.code === 'PGRST116') return null;
    if (error) throw error;
    if (!data?.age || !data.sex || !data.height_cm || !data.weight_kg || !data.activity || !data.goal) {
      return null;
    }

    const profile = withCurrentAge(withSurveyDefaults({
      age: data.age,
      birthYear: data.birth_year ?? undefined,
      sex: data.sex,
      heightCm: data.height_cm,
      // Unset reads as the default (imperial); only a stored 'cm'/'kg' is metric.
      heightUnit: data.height_unit === 'cm' ? 'cm' : 'ft',
      weightKg: data.weight_kg,
      weightUnit: data.weight_unit === 'kg' ? 'kg' : 'lb',
      activity: data.activity,
      goal: data.goal,
      targetWeightKg: data.target_weight_kg ?? undefined,
      goalWeeks: data.goal_weeks ?? undefined,
      goalPace: data.goal_pace ?? undefined,
      trainingDaysPerWeek: data.training_days_per_week ?? undefined,
      trainingStyle: data.training_style ?? undefined,
      focusAreas: focusAreasOf(data.focus_areas),
      screenTimeBudgetMinutes: data.screen_time_budget_minutes ?? undefined,
      displayName: usableDisplayName(data.display_name),
      // Read-only on this screen: the Friends flow owns writing it.
      username: data.username ?? undefined,
      bio: data.bio ?? undefined,
      goalTargetDate: data.goal_target_date ?? undefined,
      stepGoal: data.step_goal ?? undefined,
      calorieGoal: data.calorie_goal ?? undefined,
      buildMuscle: data.build_muscle ?? undefined,
      trainingTypes: Array.isArray(data.training_types) ? data.training_types : undefined,
      dietaryPreference: data.dietary_preference ?? undefined,
      motivations: Array.isArray(data.motivations) ? data.motivations : undefined,
    }));
    // A profile from before birth years were kept: store the one just worked
    // out, so its age goes up from now on. Best effort; the next save does it too.
    if (data.birth_year == null || profile.age !== data.age) {
      try {
        await client.from('profiles').update({ birth_year: profile.birthYear, age: profile.age }).eq('id', data.id);
      } catch {
        // A database without the column yet: the age still reads right this time.
      }
    }
    return profile;
  }

  async saveProfile(profile: BodyProfile): Promise<void> {
    const client = requireClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) throw new Error(t('Sign in before saving your profile.'));

    const payload = {
      age: profile.age,
      // Dropped and retried by saveDroppingMissingColumns before 20261022120000.
      birth_year: birthYearToSave(profile),
      sex: profile.sex,
      height_cm: profile.heightCm,
      height_unit: profile.heightUnit,
      weight_kg: profile.weightKg,
      weight_unit: profile.weightUnit,
      activity: profile.activity,
      goal: profile.goal,
      target_weight_kg: profile.targetWeightKg ?? null,
      goal_weeks: profile.goalWeeks ?? null,
      goal_pace: profile.goalPace,
      training_days_per_week: profile.trainingDaysPerWeek,
      training_style: profile.trainingStyle,
      focus_areas: profile.focusAreas,
      // Onboarding-v2 inputs. Dropped + retried by `saveDroppingMissingColumns`
      // on a database that has not run 20260910120000 yet, so the rest saves.
      goal_target_date: profile.goalTargetDate ?? null,
      step_goal: profile.stepGoal ?? null,
      // Dropped and retried by saveDroppingMissingColumns on a database that has
      // not run 20261009120000 yet.
      calorie_goal: profile.calorieGoal ?? null,
      // Dropped and retried by saveDroppingMissingColumns before 20261010120000.
      build_muscle: profile.buildMuscle ?? null,
      training_types: profile.trainingTypes ?? [],
      dietary_preference: profile.dietaryPreference ?? null,
      motivations: profile.motivations ?? [],
      // Dropped and retried by saveDroppingMissingColumns on a database that
      // has not run the screen-time migration yet, so the rest still saves.
      // `||` not `??`: zero means "no budget" everywhere else (engine, mapping),
      // and the column's CHECK (1..1440) would reject it and sink the whole save.
      screen_time_budget_minutes: profile.screenTimeBudgetMinutes || null,
      // Blank means "no name" (the partner then sees a fallback), never ''.
      display_name: profile.displayName?.trim() || null,
      // `username` is deliberately absent: it is claimed at sign-up and changed
      // on the Friends screen, which owns the uniqueness error. Saving it from
      // here would make two writers for one unique column.
      // Dropped and retried by saveDroppingMissingColumns on a database that has
      // not run 20260915120000 yet.
      bio: profile.bio?.trim() || null,
    };

    // Upsert rather than update: an update that matches no row is not an error
    // in PostgREST, so an account with no `profiles` row saved nothing at all and
    // was told it had worked. `id` is included so the row can be created, and is
    // what the table's RLS check tests, so this still only ever writes your own.
    await saveDroppingMissingColumns({ ...payload, id: user.id }, (row) =>
      client.from('profiles').upsert(row, { onConflict: 'id' }),
    );
  }

  private static toPetState(row: PetRow): PetState {
    return { ...row, userId: row.user_id, lastEventAt: row.last_event_at ?? undefined, pushingStrength: row.pushing_strength, pullingStrength: row.pulling_strength, legStrength: row.leg_strength, breed: row.breed ?? undefined, personality: (row.personality as PetState['personality']) ?? undefined, persona: row.persona ?? undefined, dials: row.personality_dials ?? undefined, voice: isPetVoice(row.voice) ? row.voice : undefined, careAreas: focusAreasOf(row.care_areas), recentMeals: sanitizeMeals(row.recent_meals), charge: row.charge ?? undefined, evolvedBuild: evolvedBuildOf(row.evolved_build), earnedBuilds: row.earned_builds?.map(evolvedBuildOf).filter((build): build is EvolvedBuild => Boolean(build)), chosenBuild: evolvedBuildOf(row.chosen_build), showBase: row.show_base || undefined, ownedBreeds: row.owned_breeds ?? undefined, roomTheme: isRoomTheme(row.room_theme) ? row.room_theme : undefined, ownedRoomThemes: row.owned_room_themes?.filter(isRoomTheme), coins: row.coins ?? 0, adoptedAt: resolveAdoptedAt(row.adopted_at, row.created_at), version: row.version ?? 0 };
  }

  /**
   * Every pet the signed-in user is an active member of — their own, and one
   * shared with a partner. RLS does the filtering, so this is a plain select.
   *
   * Ordered oldest first so the list is stable across loads: the UI keeps an
   * active pet by id, but anything falling back to "the first one" should not
   * get a different answer each time.
   */
  /**
   * The account's workout routines: null when it has never saved any here
   * (including before the table exists), so a phone's own routines can be
   * kept and uploaded on the first sign-in rather than replaced by nothing.
   */
  async loadWorkoutTemplates(): Promise<WorkoutTemplate[] | null> {
    const client = requireClient();
    const { data, error } = await client.from('workout_templates').select('templates').maybeSingle();
    if (error && missingTable(error)) return null;
    if (error) throw error;
    if (!data) return null;
    return Array.isArray(data.templates) ? (data.templates as WorkoutTemplate[]) : [];
  }

  /** Replaces the account's routines with this list. A no-op until the table exists. */
  async saveWorkoutTemplates(templates: readonly WorkoutTemplate[]): Promise<void> {
    const client = requireClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) throw new Error(t('Sign in before saving routines.'));
    const { error } = await client
      .from('workout_templates')
      .upsert({ user_id: user.id, templates, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
    if (error && missingTable(error)) return;
    if (error) throw error;
  }

  /**
   * The account's training rotation: null when there is none, undefined when
   * the account has no say (no routines row yet, or the column is not there),
   * so the phone's copy stands.
   */
  async loadTrainingSchedule(): Promise<TrainingSchedule | null | undefined> {
    const client = requireClient();
    const { data, error } = await client.from('workout_templates').select('schedule').maybeSingle();
    if (error && (missingTable(error) || missingColumn(error))) return undefined;
    if (error) throw error;
    if (!data) return undefined;
    return parseSchedule(data.schedule);
  }

  /**
   * Saves the rotation onto the routines row. An update, never an insert: a
   * rotation is made of routines, so the row already exists, and creating it
   * here would give an account an empty routine list that wins over a phone's.
   */
  async saveTrainingSchedule(schedule: TrainingSchedule | null): Promise<void> {
    const client = requireClient();
    const { data: { user } } = await client.auth.getUser();
    if (!user) throw new Error(t('Sign in before saving a rotation.'));
    const { error } = await client.from('workout_templates').update({ schedule }).eq('user_id', user.id);
    if (error && (missingTable(error) || missingColumn(error))) return;
    if (error) throw error;
  }

  async loadPets(): Promise<PetState[]> {
    const client = requireClient();
    const {
      data: { user },
    } = await client.auth.getUser();
    if (!user) return [];

    // Joined through `pet_members`, NOT a bare `select *`.
    //
    // RLS policies are OR'd, and `pets` carries two SELECT policies: one for
    // active members, and one letting an accepted FRIEND view their friend's
    // pet (20260904120000). A bare select therefore returned every friend's pet
    // as well as the caller's own, and the pet switcher showed them as extra
    // pets the user supposedly cared for. The inner join is the actual rule the
    // app wants: pets this user is an active member of.
    const { data, error } = await client
      .from('pets')
      .select('*, pet_members!inner(user_id, left_at)')
      .eq('pet_members.user_id', user.id)
      .is('pet_members.left_at', null)
      .order('created_at', { ascending: true });
    if (error) throw error;
    return (data as (PetRow & { pet_members?: unknown })[]).map(({ pet_members, ...row }) => {
      void pet_members; // The join is a filter; it is not part of the pet.
      return SupabaseRepository.toPetState(row as PetRow);
    });
  }

  /** One pet by id, for reloading the right row after a version conflict. */
  async loadPetById(petId: string): Promise<PetState | null> {
    const client = requireClient();
    const { data, error } = await client.from('pets').select('*').eq('id', petId).maybeSingle();
    if (error) throw error;
    return data ? SupabaseRepository.toPetState(data as PetRow) : null;
  }

  /**
   * The user's primary pet, kept for the single-pet callers (adoption, web).
   *
   * Deliberately NOT `.single()` any more: two pets made that fail with PGRST116,
   * which this class maps to "no pet at all" — so a user with a partner's pet as
   * well as their own would have been sent back through onboarding.
   */
  async loadPet(): Promise<PetState | null> {
    const pets = await this.loadPets();
    return pets[0] ?? null;
  }

  /**
   * Whole-row upsert. After the care-partners migration only the creator may
   * insert, so this is the adoption (and web) path; every later mobile write
   * goes through {@link savePetIfUnchanged}. `version` is never sent: the
   * database bumps it.
   */
  async savePet(pet: PetState): Promise<void> {
    const client = requireClient();
    await saveDroppingMissingColumns(petPayload(pet), (row) => client.from('pets').upsert(row));
  }

  async loadEvents(): Promise<HealthEvent[]> {
    const client = requireClient();
    const { data, error } = await client
      .from('health_events')
      .select('*')
      // The retired mind games' sessions: left in the table, never loaded.
      .neq('type', 'BRAIN_TRAINING')
      .order('occurred_at', { ascending: false })
      .limit(2000);
    if (error) throw error;
    // `userId` kept from `user_id`. Dropping it left every loaded row without
    // an owner, so re-saving one (the day's step row, updated on every sync)
    // sent no user_id and row-level security refused it: steps froze at the
    // count from before the app was last opened.
    return (data as HealthEventRow[])
      .filter((row) => isHealthEventType(row.type))
      .map(({ user_id: userId, occurred_at: occurredAt, ...event }) => ({
        ...event,
        userId,
        occurredAt,
      }));
  }

  /**
   * The workoutId of every workout brought in from another app's export, from
   * the whole history rather than the newest 2000 events `loadEvents` returns,
   * so importing the same file again never doubles an old session.
   */
  async loadImportedWorkoutIds(): Promise<Set<string>> {
    const client = requireClient();
    const ids = new Set<string>();
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      // eslint-disable-next-line no-await-in-loop
      const { data, error } = await client
        .from('health_events')
        .select('workout_id:metadata->>workoutId')
        .eq('type', 'WORKOUT')
        .like('metadata->>workoutId', 'import:%')
        .range(from, from + PAGE - 1);
      if (error) throw error;
      for (const row of (data ?? []) as { workout_id: string | null }[]) if (row.workout_id) ids.add(row.workout_id);
      if (!data || data.length < PAGE) return ids;
    }
  }

  /**
   * Bulk insert, for the dev seeder and history imports. Chunked because a single statement with a
   * few hundred rows is the kind of thing PostgREST rejects on payload size, and
   * a partial failure here is recoverable — seeded data is disposable.
   */
  async saveEvents(events: HealthEvent[]): Promise<void> {
    const client = requireClient();
    const CHUNK = 200;
    for (let index = 0; index < events.length; index += CHUNK) {
      const rows = events.slice(index, index + CHUNK).map((event) => ({
        id: event.id,
        user_id: event.userId,
        occurred_at: event.occurredAt,
        type: event.type,
        source: event.source,
        metadata: event.metadata,
      }));
      // eslint-disable-next-line no-await-in-loop
      const { error } = await client.from('health_events').insert(rows);
      if (error) throw error;
    }
  }

  /**
   * Removes every event from one source for the signed-in user. Used to sweep
   * seeded data back out; RLS scopes the delete to the caller's own rows, so this
   * cannot reach anyone else's history.
   */
  async deleteEventsBySource(source: HealthEvent['source']): Promise<void> {
    const client = requireClient();
    const { error } = await client.from('health_events').delete().eq('source', source);
    if (error) throw error;
  }

  async saveEvent(event: HealthEvent): Promise<void> {
    const client = requireClient();
    const { error } = await client.from('health_events').insert({
      id: event.id,
      user_id: event.userId,
      occurred_at: event.occurredAt,
      type: event.type,
      source: event.source,
      metadata: event.metadata,
    });
    if (error) throw error;
  }

  /** Upsert on the primary key — one step snapshot per day rather than a new
   *  row on every re-sync. */
  async replaceEvent(event: HealthEvent): Promise<void> {
    const client = requireClient();
    const { error } = await client.from('health_events').upsert({
      id: event.id,
      user_id: event.userId,
      occurred_at: event.occurredAt,
      type: event.type,
      source: event.source,
      metadata: event.metadata,
    });
    if (error) throw error;
  }

  // --- Care partners -------------------------------------------------------

  /**
   * Optimistic write: updates the row only if its `version` still equals
   * `expectedVersion`. `conflict` means reload, recompute, retry — never resend.
   *
   * On a database that has not run the care-partners migration there is no
   * `version` column to check, so the write degrades to the plain upsert: a
   * single writer cannot conflict there.
   */
  async savePetIfUnchanged(pet: PetState, expectedVersion: number): Promise<PetSaveResult> {
    const client = requireClient();
    const { id: _id, user_id: _userId, ...full } = petPayload(pet);
    let payload: Record<string, unknown> = full;
    // Like `saveDroppingMissingColumns`: a column from a migration that has not
    // run yet (evolved_build) is dropped and the write retried, not lost.
    for (;;) {
      const { data, error } = await client
        .from('pets')
        .update(payload)
        .eq('id', pet.id)
        .eq('version', expectedVersion)
        .select('version')
        .maybeSingle();
      if (!error) {
        if (!data) return { status: 'conflict' };
        return { status: 'saved', version: (data as { version: number }).version };
      }
      const column = missingColumn(error);
      if (column === 'version') {
        await this.savePet(pet);
        return { status: 'saved', version: expectedVersion };
      }
      if (!column || !(column in payload)) throw error;
      const { [column]: _absent, ...remaining } = payload;
      payload = remaining;
    }
  }

  /**
   * Switches the pet's animal through `switch_pet_breed`, which checks and
   * spends the coins on the server; an ordinary save cannot change the breed.
   * Returns what the server now holds. Throws `NotEnoughCoinsError` when the
   * pet cannot pay.
   */
  async switchBreed(petId: string, breed: string): Promise<{ breed: string; coins: number; version: number }> {
    const client = requireClient();
    const { data, error } = await client.rpc('switch_pet_breed', { p_pet_id: petId, p_breed: breed });
    if (error) {
      if (error.message?.includes('NOT_ENOUGH_COINS')) throw new NotEnoughCoinsError(Number(error.details) || 0);
      throw error;
    }
    const row = (Array.isArray(data) ? data[0] : data) as { breed: string; coins: number; version: number } | undefined;
    if (!row) throw new Error(t('Could not switch.'));
    return row;
  }

  /**
   * Puts the pet's rooms in `theme` through `switch_pet_room_theme`, which
   * checks and spends the coins on the server, like `switchBreed`. Throws
   * `NotEnoughCoinsError` when the pet cannot pay.
   */
  async switchRoomTheme(
    petId: string,
    theme: RoomTheme,
  ): Promise<{ roomTheme: RoomTheme; ownedRoomThemes: RoomTheme[]; coins: number; version: number }> {
    const client = requireClient();
    const { data, error } = await client.rpc('switch_pet_room_theme', { p_pet_id: petId, p_theme: theme });
    if (error) {
      if (error.message?.includes('NOT_ENOUGH_COINS')) throw new NotEnoughCoinsError(Number(error.details) || 0);
      throw error;
    }
    const row = (Array.isArray(data) ? data[0] : data) as
      | { room_theme: string | null; owned_room_themes: string[] | null; coins: number; version: number }
      | undefined;
    if (!row) throw new Error(t('Could not change the rooms.'));
    return {
      roomTheme: isRoomTheme(row.room_theme) ? row.room_theme : 'classic',
      ownedRoomThemes: (row.owned_room_themes ?? []).filter(isRoomTheme),
      coins: row.coins,
      version: row.version,
    };
  }

  /**
   * Personality changes this pet has left this calendar month (UTC), from the
   * server's own count (the limit is enforced by a trigger on `pets`). Null when
   * the database has no such function yet, or the caller does not care for the
   * pet: the app then simply does not show or apply a limit.
   */
  async personalityChangesLeft(petId: string): Promise<number | null> {
    const client = requireClient();
    const { data, error } = await client.rpc('personality_changes_left', { p_pet_id: petId });
    if (error || typeof data !== 'number') return null;
    return data;
  }

  /** All members, including ones who left, via `get_pet_members` (names already sanitised). */
  async loadPetMembers(petId: string): Promise<PetMember[]> {
    const client = requireClient();
    const { data, error } = await client.rpc('get_pet_members', { p_pet_id: petId });
    if (error) throw error;
    return ((data ?? []) as PetMemberRow[]).map(toPetMember);
  }

  /** Newest first; default limit 50. */
  async loadCareLog(petId: string, limit: number = CARE_LOG_DEFAULT_LIMIT): Promise<CareLogEntry[]> {
    const client = requireClient();
    const { data, error } = await client
      .from('pet_care_log')
      .select('*')
      .eq('pet_id', petId)
      .order('occurred_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    return ((data ?? []) as CareLogRow[]).filter((row) => isHealthEventType(row.type)).map(toCareLogEntry);
  }

  /** Best effort: callers must not let a failure here block the care moment. */
  async appendCareLog(entry: Omit<CareLogEntry, 'id'>): Promise<void> {
    const client = requireClient();
    const { error } = await client.from('pet_care_log').insert({
      pet_id: entry.petId,
      user_id: entry.userId,
      type: entry.type,
      occurred_at: entry.occurredAt,
    });
    if (error) throw error;
  }

  /** The newest invite that is unredeemed, unrevoked and unexpired, or null. */
  async loadOpenInvite(petId: string): Promise<PetInvite | null> {
    const client = requireClient();
    const { data, error } = await client
      .from('pet_invites')
      .select('*')
      .eq('pet_id', petId)
      .is('redeemed_at', null)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return data ? toPetInvite(data as PetInviteRow) : null;
  }

  /**
   * Made by the server (`create_pet_invite`): an 8-character code from
   * cryptographically random bytes and a fixed 7-day expiry, with any open
   * invite for the pet retired first, so exactly one code is ever live. The
   * client used to pick the code and expiry itself.
   */
  async createInvite(petId: string): Promise<PetInvite> {
    const client = requireClient();
    const { data, error } = await client.rpc('create_pet_invite', { p_pet_id: petId });
    if (error) throw error;
    if (!data) throw new Error(t('Could not create an invite.'));
    return toPetInvite(data as PetInviteRow);
  }

  async revokeInvite(inviteId: string): Promise<void> {
    const client = requireClient();
    const { error } = await client
      .from('pet_invites')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', inviteId);
    if (error) throw error;
  }

  /**
   * Returns the joined pet's id. Joining never costs the caller a pet: with the
   * joint slot already taken the RPC refuses (`HAS_JOINT_PET`) rather than
   * leaving anything on their behalf. `p_confirm_leave` still exists server-side
   * for older clients but is inert, so it is not sent.
   */
  async redeemInvite(code: string): Promise<string> {
    const client = requireClient();
    const { data, error } = await client.rpc('redeem_pet_invite', {
      p_code: normalizeInviteCode(code),
    });
    if (error) throw error;
    // Unknown, used and expired codes all come back empty, on purpose: the
    // server will not tell a guesser which codes are real.
    if (!data) throw new Error('INVITE_INVALID');
    return data as string;
  }

  /**
   * Leaves ONE pet, by id. The old zero-argument `leave_pet` closed whichever of
   * the caller's memberships the database happened to return first, which with
   * two pets could be the one they adopted.
   */
  /**
   * Deletes the signed-in user and everything that belongs to them.
   *
   * Irreversible, and not something the client can do itself: `auth.users` is
   * out of reach from an authenticated client. The pet the user adopted goes
   * with them, shared or not; a pet they only joined stays with its owner.
   */
  async deleteAccount(): Promise<void> {
    const client = requireClient();
    const { error } = await client.rpc('delete_my_account');
    if (error) throw error;
  }

  /** A fresh-start test account back to just-signed-up (see isFreshStartAccount). The server refuses any other account. */
  async resetTestAccount(): Promise<void> {
    const client = requireClient();
    const { error } = await client.rpc('reset_test_account');
    if (error) throw error;
  }

  async leavePet(petId: string): Promise<void> {
    const client = requireClient();
    const { error } = await client.rpc('leave_pet', { p_pet_id: petId });
    if (error) throw error;
  }

  /** The owner removes their care partner: the partner's seat closes, the pet stays. */
  async removePetMember(petId: string, userId: string): Promise<void> {
    const client = requireClient();
    const { error } = await client.rpc('remove_pet_member', { p_pet_id: petId, p_user_id: userId });
    if (error) throw error;
  }
}