/**
 * Every kind of care moment, as a runtime list so tables keyed by type (care-log
 * labels, the `pet_care_log.type` CHECK in the migration) can be checked for
 * completeness in tests rather than drifting silently when a type is added.
 */
export const CARE_EVENT_TYPES = [
  'STEP_ACTIVITY',
  'WORKOUT',
  'MEAL',
  'BRAIN_TRAINING',
  'SLEEP',
  'SCREEN_TIME',
  'HYDRATION',
  'MANUAL_ACTIVITY',
] as const;

export type CareEventType = (typeof CARE_EVENT_TYPES)[number];

/**
 * Every kind of log: the care moments, and a weigh-in. A weigh-in is private
 * body data, not care for the pet: it never goes through the pet engine, a
 * care partner's log or a friend's view (see weightLog).
 */
export const HEALTH_EVENT_TYPES = [...CARE_EVENT_TYPES, 'BODY_WEIGHT'] as const;

export type HealthEventType = (typeof HEALTH_EVENT_TYPES)[number];

/**
 * Where an event came from. `device` is the phone itself rather than a health
 * store — Android's UsageStatsManager or an iOS DeviceActivity threshold — and
 * is only used by SCREEN_TIME, whose metadata says which of the two it was.
 */
export type HealthEventSource = 'manual' | 'mock' | 'healthkit' | 'health_connect' | 'device' | 'ai';

export interface HealthEvent<TMetadata = unknown> {
  id: string;
  userId: string;
  occurredAt: string;
  type: HealthEventType;
  source: HealthEventSource;
  metadata: TMetadata;
}

export interface WorkoutMetadata {
  workoutType: string;
  durationMinutes: number;
  /**
   * How far a cardio session went, in kilometres. Optional: strength sessions
   * have none, and runs logged before this field existed carry none either.
   * Brought in by the Apple Health import, or typed in on the workout screen.
   */
  distanceKm?: number;
  intensity?: 'easy' | 'moderate' | 'hard';
  workoutId?: string;
  name?: string;
  exercises?: WorkoutExercise[];
  notes?: string;
  stats?: WorkoutStats;
  /**
   * Brought over from another app's export (see workoutImport). History, not
   * care: saved straight to the log, never run through the pet engine.
   */
  importedFrom?: 'strong' | 'hevy' | 'csv';
}

/** What a set's `weight` number means. Matches `BodyProfile['weightUnit']`. */
export type WeightUnit = 'kg' | 'lb';
export interface WorkoutSet { id: string; reps: number; weight?: number; unit?: WeightUnit; rpe?: number; completed: boolean; previous?: { reps: number; weight?: number; unit?: WeightUnit }; }
export interface WorkoutExercise {
  id: string;
  name: string;
  muscleGroup: string;
  bodyweight?: boolean;
  /**
   * Logged as ground covered and time rather than as sets — a run, a ride, a
   * swim. Such an exercise carries no sets at all; the session's `distanceKm`
   * and `durationMinutes` are its whole record. Absent means it is counted in
   * sets, which is everything else including burpees and jump rope.
   */
  distance?: boolean;
  sets: WorkoutSet[];
}
export interface WorkoutStats {
  durationMinutes: number;
  exerciseCount: number;
  completedSets: number;
  totalReps: number;
  totalVolume: number;
  muscleGroups: string[];
  /**
   * Loaded training volume (Σ weight×reps) split by muscle group. Optional
   * because events stored before this field existed will not carry it — read it
   * with a `?? {}` fallback. The sum can differ from `totalVolume` when a
   * group's exercises were all bodyweight (those reps live in the next field).
   */
  volumeByMuscleGroup?: Record<string, number>;
  /** Completed reps of bodyweight (unweighted) sets, split by muscle group. Optional for the same reason. */
  bodyweightRepsByMuscleGroup?: Record<string, number>;
}

export interface StepMetadata {
  steps: number;
  /**
   * The highest count already paid XP for today. Steps follow Apple Health down
   * as well as up, so XP is only paid for ground beyond this.
   */
  rewardedSteps?: number;
  date?: string;
  /**
   * Active energy burned today (kcal), from Apple Health's own reading —
   * queried alongside steps, not derived from them. Absent on Android, before
   * HealthKit authorization, or for a manual/mock step log; callers fall back
   * to the workout+steps estimate in `nutritionSummary.ts` when it's missing.
   */
  caloriesBurned?: number;
  /**
   * The total xp the engine has granted for this event so far — stamped at
   * log time (`recordEvent`) and topped up in place on a later re-sync that
   * crosses a threshold the first sync's count hadn't reached (`syncSteps`'s
   * `stepSyncTopUp`). `dailyRecap.ts` reads this back to total the day's xp.
   */
  xpAwarded?: number;
}

/** Water drunk, logged from the Food card on Today. */
export interface HydrationMetadata {
  /** How much, in mL, whatever unit it was typed in. */
  ml: number;
}

export interface SleepMetadata {
  /**
   * Minutes actually asleep, summed across the night's asleep segments. Time
   * merely `inBed`, and `awake` stretches in the middle of the night, are both
   * excluded: lying down is not rest, and the pet's energy should reflect sleep
   * the user actually got.
   */
  asleepMinutes: number;
  /**
   * The date key of the morning the night ended, so a night that crosses
   * midnight is attributed to the day the user wakes into rather than split in
   * two. Also what makes "one night per day" checkable.
   */
  night?: string;
  /**
   * HealthKit id of the night's last segment. Nights arrive as many segments and
   * are stitched together here, so one representative id is what dedupe keys on
   * -- see `getKnownHealthKitExternalIds`.
   */
  externalId?: string;
}

/**
 * One day of screen use.
 *
 * Privacy rule: this stores a total and a budget flag, nothing else. Never add
 * per-app breakdowns, app names, package ids or categories — the pet only needs
 * to know whether the day stayed under the user's own budget, and anything
 * finer would turn a companion app into a surveillance log.
 */
export interface ScreenTimeMetadata {
  /**
   * Total minutes on the screen for the day. On iOS this is typed in by hand
   * (the system never exposes it to apps); on Android it is summed from
   * UsageStatsManager; from a threshold callback it is only a floor. `source`
   * says which, so a reader knows how much to trust it.
   */
  minutes: number;
  /**
   * The day the total is for, as a date key. Screen time is a whole-day figure
   * logged at some point during or after that day, so `occurredAt` alone would
   * misattribute a total typed in after midnight. Also what makes "one log per
   * day" checkable.
   */
  date?: string;
  /**
   * `manual`: read off the OS Screen Time settings and typed in. `thresholds`:
   * an iOS DeviceActivity threshold was crossed, so `minutes` is a floor, not a
   * total. `usage_stats`: summed from Android's UsageStatsManager.
   */
  source: 'manual' | 'thresholds' | 'usage_stats';
  /**
   * The user's own daily budget at the time of logging, copied in so the event
   * still reads correctly after the budget is changed. Absent when no budget
   * was set — the engine then treats the day as a neutral log.
   */
  budgetMinutes?: number;
  /**
   * `minutes <= budgetMinutes`, precomputed so diaries and the engine agree
   * without each re-deriving it. Undefined whenever `budgetMinutes` is.
   */
  withinBudget?: boolean;
}

export interface WordPuzzleRoundOutcome {
  length: number;
  solved: boolean;
  guessesUsed: number;
}

export interface CountryGuessRoundOutcome {
  /** ISO 3166-1 alpha-2 code of the country that was the answer. */
  code: string;
  solved: boolean;
  guessesUsed: number;
}

export interface BrainTrainingMetadata {
  /** `spellingBee` is the word garden's former name, kept so old events still read. */
  game:
    | 'math'
    | 'reading'
    | 'wordPuzzle'
    | 'wordGarden'
    | 'spellingBee'
    | 'countryGuess'
    | 'fourCorners'
    | 'petJeopardy';
  /**
   * How well it went, 0..`total`. For the question games this is answers right; for
   * the word garden it is points earned towards the "full bloom" bar, so that
   * `correct / total` reads as progress for every game alike.
   */
  correct: number;
  total: number;
  durationSeconds: number;
  score: number;
  bestStreak?: number;
  passageId?: string;
  passageTitle?: string;
  puzzleDate?: string;
  generatorVersion?: number;
  roundOutcomes?: WordPuzzleRoundOutcome[];
  /** Word garden: the six letters played, seed letter first. */
  letters?: string;
  wordsFound?: number;
  points?: number;
  maxPoints?: number;
  /** Word garden: the growth stage reached. */
  rank?: string;
  /** Word garden: the highest run multiplier hit in the session. */
  bestMultiplier?: number;
  countryOutcomes?: CountryGuessRoundOutcome[];
  /**
   * An exact xp figure for this session, overriding the accuracy-and-duration
   * formula in `brainTrainingXp`. Absent for every game whose reward really is a
   * function of how well it went — which is all of them but one.
   *
   * Pet Jeopardy needs it because its reward is not derivable from `correct` and
   * `total`: the player *chooses* the stake on the final question, so two
   * sessions with identical accuracy can be worth legitimately different
   * amounts. Stating the number here keeps the pet engine the only thing that
   * awards xp (it still reads this through `brainTrainingXp`) while letting the
   * game decide the figure. Follows the precedent `StepMetadata.xpAwarded`
   * already set for stamping a granted amount onto an event.
   *
   * Clamped by `brainTrainingXp`; never negative — see `jeopardyNetXp` for why a
   * negative xp delta must never reach `applyDelta`.
   */
  xpAwarded?: number;
}

export interface MealMetadata {
  protein: boolean;
  vegetables: boolean;
  fruit: boolean;
  wholeGrains: boolean;
  fiber: boolean;
  treats: boolean;
  imageUrl?: string;
  analysis?: MealAnalysis;
  loggedVia?: 'ai' | 'barcode' | 'manual' | 'healthkit';
  /** Dedup key for entries imported from an external source (e.g. a HealthKit sample UUID). */
  externalId?: string;
  /** Breakfast, lunch, dinner or a snack (see mealSlots); read off the time when absent. */
  slot?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
}

export interface MealAnalysis {
  foodDescription?: string;
  /**
   * The pet's own one-line reaction to this plate, in its voice, written by the
   * same model call that graded it. Only a photographed meal has one; a searched
   * or scanned meal gets the engine's stock line instead.
   */
  petReaction?: string;
  grade: 'A' | 'B' | 'C' | 'D';
  summary: string;
  confidence: number;
  detectedFoods: string[];
  macros: MacroNutrients;
  nutrients: {
    protein: boolean;
    vegetables: boolean;
    fruit: boolean;
    wholeGrains: boolean;
    fiber: boolean;
    treats: boolean;
  };
}

export interface MacroNutrients {
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  /**
   * The sub-macros, where the source gives them: fiber and sugar sit inside
   * the carbs, saturated fat inside the fat. Absent on meals logged before they
   * were kept, and on sources that do not report them.
   */
  fiberGrams?: number;
  sugarGrams?: number;
  saturatedFatGrams?: number;
  sodiumMg?: number;
}
