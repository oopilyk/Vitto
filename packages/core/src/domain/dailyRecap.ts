import { tracksArea } from './careAreas';
import type { BodyProfile } from './macroTargets';
import { calculateMacroTargets, measurementSystemOf } from './macroTargets';
import type { HealthEvent, MealMetadata, WorkoutMetadata } from './health';
import { XP_PER_LEVEL, xpToLevelUp, type PetState } from './pet';
import {
  type MacroTotals,
  caloriesBurnedForDay,
  getMealsForDay,
  isSameDay,
  stepsForDay,
  sumMealMacros,
} from './nutritionSummary';
import { toDateKey } from './streaks';
import { WATER_GOAL_ML, formatWater, waterMlForDay } from './hydration';
import { ZERO_CALORIE_LIMIT } from './macros';
import { formatLocale, t } from '../i18n';

/**
 * ONE derivation of the daily recap, from the real event log. Every number the
 * Today screen shows comes from here — no component recalculates calories, XP
 * or steps on its own. Pure: hand it the same `events` the rest of the app
 * holds and it folds them into the four pillars plus the day's XP.
 *
 * Day boundary: `isSameDay` (local calendar day of `occurredAt` vs `day`), the
 * same rule the rest of the nutrition layer uses, so "today" never disagrees
 * between the dashboard streak and this screen.
 */

export type Pillar = 'gym' | 'outdoors' | 'food';

/** The XP the engine actually granted an event, stamped onto its metadata at
 *  log time (see `recordEvent`). Absent on events logged before that existed. */
const xpOf = (event: HealthEvent): number =>
  Math.max(0, Math.round((event.metadata as { xpAwarded?: number }).xpAwarded ?? 0));

const PILLAR_OF: Partial<Record<HealthEvent['type'], Pillar>> = {
  WORKOUT: 'gym',
  STEP_ACTIVITY: 'outdoors',
  MEAL: 'food',
  HYDRATION: 'food',
};

export interface GymRecap {
  /** Any workout today, cardio included: what the activity list reports. */
  done: boolean;
  /**
   * A training session today: anything but cardio. This is what ticks the
   * Workout goal; a run or a walk is movement and counts there instead.
   */
  trainingDone: boolean;
  workoutCount: number;
  totalMinutes: number;
  exerciseCount: number;
  /** The last workout's name, if it had one — for the "Upper Body" style line. */
  lastName?: string;
  xp: number;
}

/**
 * How much cardio meets the day's movement in place of the step goal. Any
 * cardio at all did, so a one-minute session ticked it off.
 */
export const CARDIO_GOAL_MINUTES = 30;

export interface OutdoorsRecap {
  steps: number;
  goal: number;
  percent: number;
  goalReached: boolean;
  /**
   * Cardio today (runs, walks, rides) adding up to CARDIO_GOAL_MINUTES: it
   * meets the day's movement as surely as the steps do.
   */
  cardioDone: boolean;
  /** Minutes of cardio logged today, all sessions together. */
  cardioMinutes: number;
  xp: number;
  /** Calories burned today, from Apple Health when available. */
  caloriesBurned: number;
  /** Whether `caloriesBurned` is a real Apple Health reading rather than the workout+steps estimate. */
  caloriesBurnedFromHealth: boolean;
}

export interface FoodRecap {
  mealCount: number;
  consumed: MacroTotals;
  targets: MacroTotals;
  caloriePercent: number;
  /** At least one meal has no usable analysis — show the count honestly, not a
   *  falsely precise calorie figure. */
  someMealsUnanalyzed: boolean;
  /** Water drunk today and the day's aim, both in mL. */
  waterMl: number;
  waterGoalMl: number;
}

export interface RecapActivity {
  id: string;
  label: string;
}

export interface DailyRecap {
  dayKey: string;
  /**
   * Σ of every today event's stamped `xpAwarded` (see `recordEvent` in
   * App.tsx) — the actual xp the engine granted each event, not a
   * recomputation of it. Zero on an event logged before that stamp existed.
   *
   * A day-start "pet total xp minus a snapshot" diff was tried instead and
   * reverted: it silently folded any of today's activity that happened
   * before the snapshot was taken into the snapshot itself, so a workout and
   * a walk logged that morning vanished from the total and only what was
   * logged afterwards showed up. Per-event stamps can't do that —
   * every event that has one always counts.
   */
  xp: number;
  xpByPillar: Record<Pillar, number>;
  gym: GymRecap;
  outdoors: OutdoorsRecap;
  food: FoodRecap;
  /** Overall daily progress, 0–100: the mean of the three pillars' own progress. */
  dailyProgress: number;
  /** The meaningful, aggregated events — never one row per data update. */
  activity: RecapActivity[];
  /** For the pet-connection line: where the level bar sits after today. */
  levelProgress: { level: number; xpIntoLevel: number; xpForLevel: number };
}

export interface DailyRecapInput {
  events: HealthEvent[];
  profile: BodyProfile;
  pet: PetState;
  stepGoal: number;
  day?: Date;
}

export function buildDailyRecap({
  events,
  profile,
  pet,
  stepGoal,
  day = new Date(),
}: DailyRecapInput): DailyRecap {
  const dayKey = toDateKey(day);
  const todays = events.filter((event) => isSameDay(event.occurredAt, day));

  const xpByPillar: Record<Pillar, number> = { gym: 0, outdoors: 0, food: 0 };
  let xp = 0;
  for (const event of todays) {
    const earned = xpOf(event);
    xp += earned;
    const pillar = PILLAR_OF[event.type];
    if (pillar) xpByPillar[pillar] += earned;
  }

  // --- Gym --------------------------------------------------------------
  const workouts = todays.filter(
    (event): event is HealthEvent<WorkoutMetadata> => event.type === 'WORKOUT',
  );
  const cardio = workouts.filter((event) => event.metadata.workoutType === 'cardio');
  // The workout screen tags a whole session cardio when any one exercise is, so
  // lifts with a burpee finisher arrive as "cardio". The lifts still count.
  const lifted = (event: HealthEvent<WorkoutMetadata>): boolean =>
    event.metadata.workoutType !== 'cardio' ||
    (event.metadata.exercises ?? []).some((exercise) => exercise.muscleGroup !== 'cardio');
  const gym: GymRecap = {
    done: workouts.length > 0,
    trainingDone: workouts.some(lifted),
    workoutCount: workouts.length,
    totalMinutes: workouts.reduce(
      (total, event) =>
        total + (event.metadata.stats?.durationMinutes ?? event.metadata.durationMinutes ?? 0),
      0,
    ),
    exerciseCount: workouts.reduce(
      (total, event) =>
        total + (event.metadata.stats?.exerciseCount ?? event.metadata.exercises?.length ?? 0),
      0,
    ),
    lastName: workouts[0]?.metadata.name,
    xp: xpByPillar.gym,
  };

  // --- Outdoors --------------------------------------------------------
  const steps = stepsForDay(todays);
  const burned = caloriesBurnedForDay(todays);
  const cardioMinutes = cardio.reduce(
    (total, event) => total + (event.metadata.stats?.durationMinutes ?? event.metadata.durationMinutes ?? 0),
    0,
  );
  const outdoors: OutdoorsRecap = {
    steps,
    goal: stepGoal,
    percent: stepGoal > 0 ? Math.round((steps / stepGoal) * 100) : 0,
    goalReached: steps >= stepGoal && stepGoal > 0,
    cardioDone: cardioMinutes >= CARDIO_GOAL_MINUTES,
    cardioMinutes,
    xp: xpByPillar.outdoors,
    caloriesBurned: burned.calories,
    caloriesBurnedFromHealth: burned.fromHealth,
  };

  // --- Food --------------------------------------------------------
  const meals = getMealsForDay(events, day);
  const consumed = sumMealMacros(meals);
  const targets = calculateMacroTargets(profile);
  const someMealsUnanalyzed = meals.some((event) => {
    const analysis = (event.metadata as MealMetadata).analysis;
    const macros = analysis?.macros;
    if (!macros) return true;
    // No macros at all is a failed analysis, unless there was nothing to have
    // them: a glass of water read as zero on purpose is exact, not missing.
    const noMacros = macros.proteinGrams === 0 && macros.carbsGrams === 0 && macros.fatGrams === 0;
    const knownZero = macros.calories < ZERO_CALORIE_LIMIT && (analysis?.confidence ?? 0) > 0;
    return noMacros && !knownZero;
  });
  const food: FoodRecap = {
    mealCount: meals.length,
    consumed,
    targets,
    caloriePercent:
      targets.calories > 0 ? Math.round((consumed.calories / targets.calories) * 100) : 0,
    someMealsUnanalyzed,
    waterMl: waterMlForDay(events, day),
    waterGoalMl: WATER_GOAL_ML,
  };

  // --- Overall progress: mean of the three pillars' own daily progress --
  const gymProgress = gym.trainingDone ? 100 : 0;
  const outdoorsProgress = outdoors.cardioDone ? 100 : Math.min(100, outdoors.percent);
  const foodProgress = meals.length > 0 ? Math.min(100, food.caloriePercent) : 0;
  // Only the pillars this pet's owner chose (see careAreas.ts): someone who
  // doesn't track food must be able to reach 100% without logging a meal.
  const counted = (
    [
      ['training', gymProgress],
      ['movement', outdoorsProgress],
      ['nutrition', foodProgress],
    ] as const
  ).filter(([area]) => tracksArea(pet.careAreas, area));
  const dailyProgress = Math.round(counted.reduce((total, [, progress]) => total + progress, 0) / counted.length);

  // --- Meaningful activity, aggregated ------------------------------
  const activity: RecapActivity[] = [];
  if (gym.done) {
    activity.push({
      id: 'gym',
      label:
        gym.workoutCount > 1
          ? t('Completed {count} workouts', { count: gym.workoutCount })
          : gym.lastName
            ? t('Completed {workout}', { workout: t(gym.lastName) })
            : t('Completed a workout'),
    });
  }
  if (meals.length > 0) {
    activity.push({
      id: 'food',
      label: meals.length > 1 ? t('Logged {count} meals', { count: meals.length }) : t('Logged a meal'),
    });
  }
  if (food.waterMl > 0) {
    activity.push({ id: 'water', label: t('Drank {amount} of water', { amount: formatWater(food.waterMl, measurementSystemOf(profile)) }) });
  }
  if (steps > 0) {
    activity.push({
      id: 'steps',
      label: outdoors.goalReached
        ? t('Reached the {steps}-step goal', { steps: stepGoal.toLocaleString(formatLocale()) })
        : t('Walked {steps} steps', { steps: steps.toLocaleString(formatLocale()) }),
    });
  }
  // Also surface meaningful non-pillar events (sleep, screen time) if the engine
  // gave them XP — they still count toward "how I took care of myself".
  for (const event of todays) {
    if (event.type === 'SLEEP' && xpOf(event) > 0)
      activity.push({ id: event.id, label: t('Logged sleep') });
    if (event.type === 'SCREEN_TIME' && xpOf(event) > 0)
      activity.push({ id: event.id, label: t('Logged screen time') });
  }

  return {
    dayKey,
    xp,
    xpByPillar,
    gym,
    outdoors,
    food,
    dailyProgress,
    activity,
    // In earned xp, so "60/190 to level 16" matches the +XP each log shows.
    levelProgress: { level: pet.level, xpIntoLevel: Math.round((pet.xp / XP_PER_LEVEL) * xpToLevelUp(pet.level)), xpForLevel: xpToLevelUp(pet.level) },
  };
}
