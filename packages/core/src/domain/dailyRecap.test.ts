import { describe, expect, it } from 'vitest';
import type {
  HealthEvent,
  HealthEventType,
  MealMetadata,
  StepMetadata,
  WorkoutMetadata,
} from './health';
import { buildDailyRecap } from './dailyRecap';
import { PROFILE_SURVEY_DEFAULTS, type BodyProfile } from './macroTargets';
import type { PetState } from './pet';

// ---------------------------------------------------------------------------
// Event + fixture factories, in the style of insights.test.ts.
// ---------------------------------------------------------------------------

let nextId = 0;
const makeEvent = <T>(type: HealthEventType, occurredAt: string, metadata: T): HealthEvent<T> => ({
  id: `event-${(nextId += 1)}`,
  userId: 'user-1',
  occurredAt,
  type,
  source: 'manual',
  metadata,
});

const profile: BodyProfile = {
  age: 30,
  sex: 'male',
  heightCm: 178,
  heightUnit: 'cm',
  weightKg: 80,
  weightUnit: 'kg',
  activity: 'moderate',
  goal: 'maintain',
  ...PROFILE_SURVEY_DEFAULTS,
};

const pet: PetState = {
  id: 'pet-1',
  userId: 'user-1',
  name: 'Orion',
  species: 'dog',
  level: 3,
  xp: 42,
  health: 80,
  energy: 80,
  happiness: 80,
  nutrition: 80,
  strength: 20,
  pushingStrength: 10,
  pullingStrength: 10,
  legStrength: 10,
  endurance: 20,
  recovery: 20,
  mood: 'content',
  adoptedAt: '2026-01-01T00:00:00.000Z',
};

const day = new Date(2026, 8, 10); // 2026-09-10
// Local wall-clock times, like the day they are compared against: written as
// UTC, they fell on another local day for anyone far from it.
const localAt = (date: number, hour: number, minute: number) => new Date(2026, 8, date, hour, minute).toISOString();
const atTime = (date: number, time: string) => localAt(date, Number(time.slice(0, 2)), Number(time.slice(3, 5)));
const onDay = (time: string) => atTime(10, time);
const onOtherDay = (time: string) => atTime(9, time);

describe('buildDailyRecap', () => {
  it('returns an all-empty, encouraging recap for a day with no events', () => {
    const recap = buildDailyRecap({ events: [], profile, pet, stepGoal: 10000, day });

    expect(recap.xp).toBe(0);
    expect(recap.gym.done).toBe(false);
    expect(recap.outdoors.steps).toBe(0);
    expect(recap.food.mealCount).toBe(0);
    expect(recap.dailyProgress).toBe(0);
    expect(recap.activity).toEqual([]);
  });

  it("totals today's water into the food pillar and the activity list", () => {
    const events: HealthEvent[] = [
      makeEvent('HYDRATION', onDay('09:00'), { ml: 250, xpAwarded: 0 }),
      makeEvent('HYDRATION', onDay('11:00'), { ml: 250, xpAwarded: 5 }),
      makeEvent('HYDRATION', onOtherDay('11:00'), { ml: 250, xpAwarded: 5 }),
    ];
    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.food.waterMl).toBe(500);
    expect(recap.food.waterGoalMl).toBe(2000);
    expect(recap.xpByPillar.food).toBe(5);
    expect(recap.activity).toContainEqual({ id: 'water', label: 'Drank 500 mL of water' });
  });

  it('sums the XP the engine actually granted, split by pillar, and ignores other days', () => {
    const events: HealthEvent[] = [
      makeEvent<WorkoutMetadata & { xpAwarded: number }>('WORKOUT', onDay('08:00'), {
        workoutType: 'strength',
        durationMinutes: 40,
        xpAwarded: 15,
      }),
      makeEvent<StepMetadata & { xpAwarded: number }>('STEP_ACTIVITY', onDay('12:00'), {
        steps: 6000,
        xpAwarded: 8,
      }),
      // A previous day's workout must not leak into today's total.
      makeEvent<WorkoutMetadata & { xpAwarded: number }>('WORKOUT', onOtherDay('08:00'), {
        workoutType: 'strength',
        durationMinutes: 40,
        xpAwarded: 99,
      }),
    ];

    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.xp).toBe(23);
    expect(recap.xpByPillar).toEqual({ gym: 15, outdoors: 8, food: 0 });
  });

  it('treats an event with no stamped xpAwarded as zero XP rather than throwing', () => {
    const events: HealthEvent[] = [
      makeEvent<WorkoutMetadata>('WORKOUT', onDay('08:00'), {
        workoutType: 'strength',
        durationMinutes: 40,
      }),
    ];

    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.xp).toBe(0);
    expect(recap.gym.done).toBe(true);
  });

  it("reports the day's single HealthKit sync reading as-is", () => {
    // App.tsx's syncSteps keeps exactly one STEP_ACTIVITY event per day,
    // updating it in place as the day's cumulative reading grows -- so summing
    // "today's step events" never double-counts a re-sync in normal use.
    const events: HealthEvent[] = [makeEvent<StepMetadata>('STEP_ACTIVITY', onDay('20:00'), { steps: 6840 })];

    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.outdoors.steps).toBe(6840);
    expect(recap.outdoors.percent).toBe(68);
    expect(recap.outdoors.goalReached).toBe(false);
  });

  it('sums genuinely distinct step-activity entries for the same day', () => {
    // Two separate entries -- e.g. the HealthKit auto-sync plus a manually
    // logged walk -- are real additional activity and should add together.
    const events: HealthEvent[] = [
      makeEvent<StepMetadata>('STEP_ACTIVITY', onDay('09:00'), { steps: 6840 }),
      makeEvent<StepMetadata>('STEP_ACTIVITY', onDay('20:00'), { steps: 1200 }),
    ];

    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.outdoors.steps).toBe(8040);
  });

  it('shows real Apple Health calories burned when a step reading carries one', () => {
    const events: HealthEvent[] = [
      makeEvent<StepMetadata>('STEP_ACTIVITY', onDay('20:00'), { steps: 6840, caloriesBurned: 312 }),
    ];

    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.outdoors.caloriesBurned).toBe(312);
    expect(recap.outdoors.caloriesBurnedFromHealth).toBe(true);
  });

  it('falls back to the workout+steps estimate when nothing today reports real calories burned', () => {
    const events: HealthEvent[] = [makeEvent<StepMetadata>('STEP_ACTIVITY', onDay('20:00'), { steps: 6840 })];

    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.outdoors.caloriesBurned).toBeGreaterThan(0);
    expect(recap.outdoors.caloriesBurnedFromHealth).toBe(false);
  });

  it('adds every pillar into the daily xp total, not just one of them', () => {
    // A day-start "pet total minus a snapshot" diff was tried and reverted
    // here: it silently folded whichever pillars ran before the snapshot was
    // taken into the snapshot itself, so only the last thing logged (e.g. a
    // meal) ever showed up. Per-event stamps can't do that.
    const events: HealthEvent[] = [
      makeEvent<WorkoutMetadata & { xpAwarded: number }>('WORKOUT', onDay('07:00'), {
        workoutType: 'strength',
        durationMinutes: 40,
        xpAwarded: 20,
      }),
      makeEvent<StepMetadata & { xpAwarded: number }>('STEP_ACTIVITY', onDay('12:00'), {
        steps: 8500,
        xpAwarded: 16,
      }),
      makeEvent<MealMetadata & { xpAwarded: number }>('MEAL', onDay('13:00'), {
        protein: true,
        vegetables: true,
        fruit: false,
        wholeGrains: true,
        fiber: false,
        treats: false,
        xpAwarded: 10,
      }),
    ];

    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.xp).toBe(46);
    expect(recap.xpByPillar).toEqual({ gym: 20, outdoors: 16, food: 10 });
  });

  it('aggregates multiple workouts into one gym summary', () => {
    const events: HealthEvent[] = [
      makeEvent<WorkoutMetadata>('WORKOUT', onDay('07:00'), {
        workoutType: 'strength',
        durationMinutes: 30,
        name: 'Upper Body',
        stats: {
          durationMinutes: 30,
          exerciseCount: 2,
          completedSets: 6,
          totalReps: 60,
          totalVolume: 1200,
          muscleGroups: ['chest', 'back'],
        },
      }),
      makeEvent<WorkoutMetadata>('WORKOUT', onDay('18:00'), {
        workoutType: 'cardio',
        durationMinutes: 20,
        stats: {
          durationMinutes: 20,
          exerciseCount: 1,
          completedSets: 0,
          totalReps: 0,
          totalVolume: 0,
          muscleGroups: ['legs'],
        },
      }),
    ];

    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.gym.workoutCount).toBe(2);
    expect(recap.gym.totalMinutes).toBe(50);
    expect(recap.gym.exerciseCount).toBe(3);
    expect(recap.activity).toContainEqual({ id: 'gym', label: 'Completed 2 workouts' });
  });

  it('flags an approximate food total when a meal has no usable macro analysis', () => {
    const events: HealthEvent[] = [
      makeEvent<MealMetadata>('MEAL', onDay('12:00'), {
        protein: true,
        vegetables: true,
        fruit: false,
        wholeGrains: true,
        fiber: false,
        treats: false,
        analysis: {
          grade: 'B',
          summary: 'Chicken and rice',
          confidence: 0.9,
          detectedFoods: ['chicken', 'rice'],
          macros: { calories: 500, proteinGrams: 40, carbsGrams: 50, fatGrams: 10 },
          nutrients: {
            protein: true,
            vegetables: false,
            fruit: false,
            wholeGrains: true,
            fiber: false,
            treats: false,
          },
        },
      }),
      makeEvent<MealMetadata>('MEAL', onDay('19:00'), {
        protein: false,
        vegetables: false,
        fruit: false,
        wholeGrains: false,
        fiber: false,
        treats: false,
        // No analysis at all -- e.g. logged manually with no image.
      }),
    ];

    const recap = buildDailyRecap({ events, profile, pet, stepGoal: 10000, day });

    expect(recap.food.mealCount).toBe(2);
    expect(recap.food.consumed.calories).toBe(500);
    expect(recap.food.someMealsUnanalyzed).toBe(true);
    expect(recap.activity).toContainEqual({ id: 'food', label: 'Logged 2 meals' });
  });

  it('counts a glass of water, read as 0 kcal on purpose, as exact rather than incomplete', () => {
    const nutrients = { protein: false, vegetables: false, fruit: false, wholeGrains: false, fiber: false, treats: false };
    const water = (confidence: number) =>
      makeEvent<MealMetadata>('MEAL', onDay('09:00'), {
        ...nutrients,
        analysis: { grade: 'C', summary: 'Water', confidence, detectedFoods: ['water'], macros: { calories: 0, proteinGrams: 0, carbsGrams: 0, fatGrams: 0 }, nutrients },
      });
    expect(buildDailyRecap({ events: [water(1)], profile, pet, stepGoal: 10000, day }).food.someMealsUnanalyzed).toBe(false);
    // A failed photo comes back with nothing and no confidence: still flagged.
    expect(buildDailyRecap({ events: [water(0)], profile, pet, stepGoal: 10000, day }).food.someMealsUnanalyzed).toBe(true);
  });

  it('reports level progress straight from the pet, never a second copy', () => {
    const recap = buildDailyRecap({ events: [], profile, pet, stepGoal: 10000, day });
    expect(recap.levelProgress).toEqual({ level: 3, xpIntoLevel: 42, xpForLevel: 100 });
  });
});
