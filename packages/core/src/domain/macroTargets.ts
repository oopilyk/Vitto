import { MINIMUM_AGE } from './ageGate';
import { t } from '../i18n';
export type GoalPace = 'gentle' | 'steady' | 'focused';
export type TrainingStyle = 'strength' | 'cardio' | 'mixed';
export type FocusArea = 'nutrition' | 'training' | 'movement';

export const FOCUS_AREAS: FocusArea[] = ['nutrition', 'training', 'movement'];

/**
 * Stored focus or care areas, kept to the ones the app still has. Rows saved
 * before the mind games were retired can still say `mind`: it is dropped, and
 * a list left empty reads as nothing chosen (every area).
 */
export const focusAreasOf = (value: unknown): FocusArea[] | undefined => {
  if (!Array.isArray(value)) return undefined;
  const kept = FOCUS_AREAS.filter((area) => value.includes(area));
  return kept.length > 0 ? kept : undefined;
};

/** How the user actually trains. `trainingStyle` is derived from this. */
export type TrainingType =
  | 'weightlifting'
  | 'running'
  | 'cycling'
  | 'sports'
  | 'hiit'
  | 'classes'
  | 'other';

export type DietaryPreference = 'none' | 'vegetarian' | 'vegan' | 'pescatarian' | 'other';

export type Motivation =
  | 'progress'
  | 'streaks'
  | 'competition'
  | 'friends'
  | 'goals'
  | 'pet'
  | 'habits';

export interface BodyProfile {
  age: number;
  /** Year of birth, kept so `age` goes up on its own; see withCurrentAge. */
  birthYear?: number;
  sex: 'female' | 'male' | 'other';
  heightCm: number;
  heightUnit: 'cm' | 'ft';
  weightKg: number;
  weightUnit: 'kg' | 'lb';
  activity: 'low' | 'moderate' | 'high';
  goal: 'lose' | 'maintain' | 'gain';
  targetWeightKg?: number;
  goalWeeks?: number;
  goalPace: GoalPace;
  trainingDaysPerWeek: number;
  trainingStyle: TrainingStyle;
  focusAreas: FocusArea[];
  /**
   * The user's own daily screen-time budget, in minutes. Deliberately optional
   * with no default anywhere: a budget the app imposes is wrong for most people
   * (a courier and a programmer have nothing in common here), and without one
   * the engine treats a screen-time log as neutral rather than judging it.
   */
  screenTimeBudgetMinutes?: number;
  /**
   * What a care partner sees this user as. Optional and undefaulted: the
   * server-side fallback (`profiles.display_name`) is the sign-up email, which
   * must never be shown to the partner, so "unset" has to stay distinguishable.
   */
  displayName?: string;
  /**
   * The unique handle claimed at sign-up, shown as "@name".
   *
   * Read-only here: it is set during registration and changed on the Friends
   * screen, which owns the uniqueness check and the taken-name error. Loading it
   * onto the profile lets the Profile screen SHOW who you are without becoming a
   * second place that can write it.
   */
  username?: string;
  /** A short self-description, at most `MAX_BIO_LENGTH` characters. */
  bio?: string;
  /**
   * Onboarding-v2 fields. All optional and undefaulted: an account created
   * before onboarding-v2 has none of them, and "unset" is a real state the
   * flow can resume from.
   *
   * The goal is purely weight-based — `targetWeightKg` + a date. `goalTargetDate`
   * (ISO `YYYY-MM-DD`) is what the user picks; onboarding also writes
   * `goalWeeks` derived from it so `planForGoal` is unchanged. `goal`
   * (lose/maintain/gain) is derived from current vs target weight, and
   * `trainingStyle` from `trainingTypes` — see `onboarding.ts`.
   */
  goalTargetDate?: string;
  stepGoal?: number;
  /**
   * The daily calories the person chose themselves, over the one worked out
   * from their body and goal. Unset means "work it out" (the default); see
   * `calculateMacroTargets` and `CALORIE_GOAL_RANGE`.
   */
  calorieGoal?: number;
  /**
   * Building muscle alongside the weight goal: losing fat while building it,
   * or building it at the same weight (a "recomp"). Raises protein, and keeps
   * a fat-loss deficit gentle enough to build on. Unset means no.
   */
  buildMuscle?: boolean;
  trainingTypes?: TrainingType[];
  dietaryPreference?: DietaryPreference;
  motivations?: Motivation[];
}

/**
 * One choice that drives every unit in the app.
 *
 * `heightUnit` and `weightUnit` are still stored separately — they are what the
 * database has and what every screen reads — but nothing asks for them
 * independently any more. Picking pounds at sign-up means feet and inches too,
 * which is what someone choosing pounds expects; the old two-toggle version let
 * you end up on pounds-and-centimetres, which nobody wants and which read as a
 * bug.
 */
export type MeasurementSystem = 'metric' | 'imperial';

/**
 * What a new profile starts on, wherever the phone is: pounds and feet. The
 * app's people are in the US, and guessing from the phone's region went wrong
 * (see deviceLocale's history): a profile flipped to kilograms on its own.
 * Metric is one tap away, at sign-up and in Preferences.
 */
export const DEFAULT_MEASUREMENT_SYSTEM: MeasurementSystem = 'imperial';

/** The unit pair a system implies. The single source for "what does imperial mean". */
export const unitsFor = (
  system: MeasurementSystem,
): Pick<BodyProfile, 'heightUnit' | 'weightUnit'> =>
  system === 'imperial'
    ? { heightUnit: 'ft', weightUnit: 'lb' }
    : { heightUnit: 'cm', weightUnit: 'kg' };

/**
 * Which system a stored profile is in. Weight is the deciding field: it is the
 * one the user picks first and sees most, and a profile saved before this
 * existed can hold a mixed pair — this resolves that to one answer rather than
 * leaving the UI to show a toggle that matches neither.
 */
export const measurementSystemOf = (
  profile: Pick<BodyProfile, 'weightUnit'>,
): MeasurementSystem => (profile.weightUnit === 'kg' ? 'metric' : DEFAULT_MEASUREMENT_SYSTEM);

/**
 * Countries that weigh people in pounds and measure them in feet.
 *
 * Deliberately short. The US is the case that matters; Liberia and Myanmar are
 * the only other countries not on the metric system. The UK is NOT here: people
 * there do say stones and feet, but the app has no stones, so pounds-only would
 * be a worse default than kilograms.
 */
const IMPERIAL_REGIONS = new Set(['US', 'LR', 'MM']);

/**
 * The system a device in this locale should start on, so an American phone opens
 * on pounds without anyone touching the toggle.
 *
 * A default, never a lock: it seeds the sign-up survey and the user can change
 * it there or in Profile at any time. Anything unrecognised is metric, which is
 * what most of the world uses.
 */
export const measurementSystemForLocale = (locale: string | undefined | null): MeasurementSystem => {
  if (!locale) return 'metric';
  // Accepts 'en-US', 'en_US', 'en-US-u-ca-gregory', and a bare region 'US'.
  const parts = locale.replace(/_/g, '-').split('-');
  const region = parts.find((part) => /^[A-Za-z]{2}$/.test(part) && part === part.toUpperCase())
    ?? (parts.length === 1 ? parts[0] : undefined);
  return region && IMPERIAL_REGIONS.has(region.toUpperCase()) ? 'imperial' : 'metric';
};

/** A profile with both units moved to `system`. Values are untouched: they are stored in kg/cm regardless. */
export const withMeasurementSystem = <T extends Pick<BodyProfile, 'heightUnit' | 'weightUnit'>>(
  profile: T,
  system: MeasurementSystem,
): T => ({ ...profile, ...unitsFor(system) });

/**
 * Applied to anything loaded from before the survey existed. Optional fields
 * such as `screenTimeBudgetMinutes` are intentionally absent — undefined means
 * "not set", which is a real state, not a missing default.
 */
/** Matches the `bio` column's CHECK constraint, so the app cannot write a row the database rejects. */
export const MAX_BIO_LENGTH = 280;

/** Trimmed, collapsed, and capped — what actually gets stored. */
export const normalizeBio = (bio: string): string =>
  bio.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_BIO_LENGTH);

export const PROFILE_SURVEY_DEFAULTS = {
  goalPace: 'steady' as GoalPace,
  trainingDaysPerWeek: 3,
  trainingStyle: 'mixed' as TrainingStyle,
  focusAreas: FOCUS_AREAS,
};

export const withSurveyDefaults = (profile: Partial<BodyProfile>): BodyProfile => {
  const withDefaults = {
    ...profile,
    goalPace: profile.goalPace ?? PROFILE_SURVEY_DEFAULTS.goalPace,
    trainingDaysPerWeek: profile.trainingDaysPerWeek ?? PROFILE_SURVEY_DEFAULTS.trainingDaysPerWeek,
    trainingStyle: profile.trainingStyle ?? PROFILE_SURVEY_DEFAULTS.trainingStyle,
    focusAreas: profile.focusAreas?.length ? profile.focusAreas : PROFILE_SURVEY_DEFAULTS.focusAreas,
  } as BodyProfile;
  // Reconcile a mixed pair from before the single toggle existed (or from the
  // web, which writes cm/kg literals): weight decides, and height follows it.
  return withMeasurementSystem(withDefaults, measurementSystemOf(withDefaults));
};

/** The usual fiber guideline: 14 g for every 1,000 kcal eaten. */
export const FIBER_GRAMS_PER_1000_KCAL = 14;

export interface MacroTargets {
  calories: number;
  proteinGrams: number;
  carbsGrams: number;
  fatGrams: number;
  /** 14 g per 1,000 kcal, the usual dietary guideline. The only sub-macro with a target. */
  fiberGrams: number;
}

/**
 * What a body can plausibly be, wherever it is typed (onboarding, Your
 * preferences). Everything downstream (calorie and protein targets, hunger,
 * bodyweight lifts) takes these at face value, so an age of 999 or a weight
 * of 0 silently rewrote the day's targets. Ages follow the app's own minimum.
 */
export const BODY_LIMITS = {
  age: { min: MINIMUM_AGE, max: 100 },
  heightCm: { min: 90, max: 230 },
  weightKg: { min: 30, max: 300 },
} as const;

/** Why these body numbers can't be right, or null. */
export const bodyProblem = (profile: Pick<BodyProfile, 'age' | 'heightCm' | 'weightKg'>): string | null => {
  const outside = (value: number, range: { min: number; max: number }) =>
    !Number.isFinite(value) || value < range.min || value > range.max;
  if (outside(profile.age, BODY_LIMITS.age)) return t('Enter an age between {min} and {max}.', { min: BODY_LIMITS.age.min, max: BODY_LIMITS.age.max });
  if (outside(profile.heightCm, BODY_LIMITS.heightCm)) return t('That height doesn’t look right.');
  if (outside(profile.weightKg, BODY_LIMITS.weightKg)) return t('That weight doesn’t look right.');
  return null;
};

export const parseNumberInput = (value: string) => Number(value.replace(/^0+(?=\d)/, '')) || 0;

export const convertWeightValue = (
  value: number,
  from: BodyProfile['weightUnit'],
  to: BodyProfile['weightUnit'],
) => {
  if (from === to) return value;
  return from === 'kg' ? value * 2.20462 : value / 2.20462;
};

export const cmToFeetAndInches = (heightCm: number) => {
  const totalInches = Math.round(heightCm / 2.54);
  const feet = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  return { feet, inches };
};

export const convertHeightToFeetAndInches = (heightCm: number) => cmToFeetAndInches(heightCm);

export const feetAndInchesToCm = (feet: number, inches: number) => {
  const totalInches = feet * 12 + inches;
  return Math.round(totalInches * 2.54);
};

const finite = (value: number, fallback: number) => Number.isFinite(value) ? value : fallback;

/** Daily kcal moved away from maintenance, by how hard the goal is being pushed. */
const PACE_DEFICIT: Record<GoalPace, number> = { gentle: 250, steady: 450, focused: 650 };
const PACE_SURPLUS: Record<GoalPace, number> = { gentle: 150, steady: 300, focused: 450 };

const BASE_ACTIVITY_FACTOR = { low: 1.2, moderate: 1.35, high: 1.5 };
const TRAINING_DAY_FACTOR = 0.025;
const MAX_TRAINING_DAYS = 6;

export const activityFactorFor = (profile: BodyProfile): number => {
  const days = Math.max(0, Math.min(MAX_TRAINING_DAYS, finite(profile.trainingDaysPerWeek, 3)));
  return BASE_ACTIVITY_FACTOR[profile.activity] + days * TRAINING_DAY_FACTOR;
};

/**
 * A kilogram of body mass is worth roughly 7,700 kcal, so a kilo per week is about
 * 1,100 kcal per day. The caps keep an ambitious deadline from turning into an
 * unsafe deficit; a surplus is capped lower because excess turns to fat faster
 * than a deficit turns to loss.
 */
export const DAILY_KCAL_PER_KG_PER_WEEK = 1100;
export const MAX_DAILY_DEFICIT = 1000;
export const MAX_DAILY_SURPLUS = 500;
/**
 * A deficit is also never more than this share of what the person burns: a
 * fixed 1,000 kcal is a gentle cut for a big body and a crash diet for a small
 * one. A quarter is the usual ceiling for a safe, sustainable cut.
 */
export const MAX_DEFICIT_SHARE = 0.25;
/** Under this age there is no weight-loss goal and no deficit: maintaining or building only. */
export const ADULT_AGE = 18;

export const isMinor = (profile: Pick<BodyProfile, 'age'>): boolean => finite(profile.age, 30) < ADULT_AGE;

/** Under 16: the pet's chat leaves weight-loss advice out for them (see the companion prompt). */
export const isUnder16 = (profile: Pick<BodyProfile, 'age'>): boolean => finite(profile.age, 30) < 16;

/** The largest daily deficit this person may be given. */
export const deficitCapFor = (profile: BodyProfile): number =>
  Math.round(Math.min(MAX_DAILY_DEFICIT, maintenanceCalories(profile) * MAX_DEFICIT_SHARE));

export interface GoalPlan {
  weeks: number;
  totalKg: number;
  kgPerWeek: number;
  dailyAdjustment: number;
  requestedDaily: number;
  capped: boolean;
  achievableWeeks: number;
  targetDate: string;
}

/**
 * Turns "8 kg by 12 weeks" into a daily calorie figure. Returns null when the
 * profile has not given both a target weight and a deadline — the pace presets
 * cover that case instead.
 */
export const planForGoal = (profile: BodyProfile): GoalPlan | null => {
  const weeks = finite(profile.goalWeeks ?? 0, 0);
  const target = profile.targetWeightKg;
  if (profile.goal === 'maintain' || !target || !Number.isFinite(target) || weeks <= 0) return null;

  const totalKg = Math.abs(target - profile.weightKg);
  const kgPerWeek = totalKg / weeks;
  const requestedDaily = kgPerWeek * DAILY_KCAL_PER_KG_PER_WEEK;
  const cap = profile.goal === 'lose' ? deficitCapFor(profile) : MAX_DAILY_SURPLUS;
  const capped = requestedDaily > cap;
  const dailyMagnitude = Math.round(Math.min(requestedDaily, cap));
  const cappedRatePerWeek = cap / DAILY_KCAL_PER_KG_PER_WEEK;

  const targetDate = new Date();
  targetDate.setDate(targetDate.getDate() + Math.round(weeks * 7));

  return {
    weeks,
    totalKg: Math.round(totalKg * 10) / 10,
    kgPerWeek: Math.round(kgPerWeek * 100) / 100,
    dailyAdjustment: profile.goal === 'lose' ? -dailyMagnitude : dailyMagnitude,
    requestedDaily: Math.round(requestedDaily),
    capped,
    achievableWeeks: capped ? Math.ceil(totalKg / cappedRatePerWeek) : weeks,
    // The local date, not the UTC one: after about 7pm in the Americas the
    // UTC date is already tomorrow, and the goal read a day late.
    targetDate: `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}-${String(targetDate.getDate()).padStart(2, '0')}`,
  };
};

/** The most a fat-loss day may fall short while also building muscle: past it, muscle stops growing. */
export const RECOMP_MAX_DEFICIT = 400;

export const calorieAdjustmentFor = (profile: BodyProfile): number => {
  const adjustment = (() => {
    const plan = planForGoal(profile);
    if (plan) return plan.dailyAdjustment;
    const pace = PACE_DEFICIT[profile.goalPace] ? profile.goalPace : 'steady';
    if (profile.goal === 'lose') return -Math.min(PACE_DEFICIT[pace], deficitCapFor(profile));
    if (profile.goal === 'gain') return PACE_SURPLUS[pace];
    return 0;
  })();
  // No deficit at all for someone under 18: they still grow, and a weight-loss
  // target is the wrong thing for an app to hand a teenager.
  if (adjustment < 0 && isMinor(profile)) return 0;
  return profile.goal === 'lose' && profile.buildMuscle ? Math.max(adjustment, -RECOMP_MAX_DEFICIT) : adjustment;
};

/**
 * Protein per kg of bodyweight. Lifting and cutting both raise the requirement —
 * a deficit is when protein matters most for holding on to lean mass.
 */
export const proteinPerKgFor = (profile: BodyProfile): number => {
  const days = finite(profile.trainingDaysPerWeek, 3);
  const lifts = profile.trainingStyle !== 'cardio' && days >= 3;
  // Building muscle wants the top of the range, on a deficit most of all.
  if (profile.buildMuscle && profile.goal === 'lose') return 2.2;
  if (profile.buildMuscle && profile.goal === 'maintain') return 2;
  if (profile.goal === 'lose') return lifts ? 2 : 1.8;
  if (profile.goal === 'gain') return 1.8;
  return lifts ? 1.8 : 1.5;
};

/** Resting burn (Mifflin-St Jeor). */
const baseCaloriesFor = (profile: BodyProfile): number => {
  const sexOffset = profile.sex === 'male' ? 5 : profile.sex === 'female' ? -161 : -78;
  const age = finite(profile.age, 30);
  const heightCm = finite(profile.heightCm, 170);
  const weightKg = finite(profile.weightKg, 70);
  return 10 * weightKg + 6.25 * heightCm - 5 * age + sexOffset;
};

/**
 * What this body burns in a day: the calories that hold weight steady, before
 * any goal moves it. The pet's hunger is measured against this, so someone
 * eating to a deficit is never told their pet is starving for following it.
 */
export const maintenanceCalories = (profile: BodyProfile): number =>
  Math.max(1200, Math.round(baseCaloriesFor(profile) * activityFactorFor(profile)));

/** The range a chosen calorie goal may take. The same bounds as the database's CHECK. */
export const CALORIE_GOAL_RANGE = { min: 1000, max: 6000 } as const;

/** A chosen calorie goal, or undefined when it is unset or out of range (and so ignored). */
export const customCalorieGoal = (profile: Pick<BodyProfile, 'calorieGoal'>): number | undefined => {
  const goal = profile.calorieGoal;
  return typeof goal === 'number' && Number.isFinite(goal) && goal >= CALORIE_GOAL_RANGE.min && goal <= CALORIE_GOAL_RANGE.max
    ? Math.round(goal)
    : undefined;
};

/** The daily calories worked out from body, activity and goal: what Vitto recommends. */
export const recommendedCalories = (profile: BodyProfile): number =>
  Math.max(1200, Math.round(baseCaloriesFor(profile) * activityFactorFor(profile) + calorieAdjustmentFor(profile)));

/**
 * The day's targets. Calories are the person's own goal when they set one,
 * otherwise the recommendation; carbs, fat and fiber follow from whichever it
 * is. Protein stays tied to body weight either way, since it is about muscle,
 * not the calorie budget.
 */
export const calculateMacroTargets = (profile: BodyProfile): MacroTargets => {
  const weightKg = finite(profile.weightKg, 70);
  // A number of their own, except that someone under 18 is not taken below
  // what they burn (see calorieAdjustmentFor).
  const own = customCalorieGoal(profile);
  const calories =
    own !== undefined && !(isMinor(profile) && own < maintenanceCalories(profile)) ? own : recommendedCalories(profile);
  const proteinGrams = Math.round(weightKg * proteinPerKgFor(profile));
  const fatGrams = Math.round((calories * 0.28) / 9);
  const carbsGrams = Math.max(0, Math.round((calories - proteinGrams * 4 - fatGrams * 9) / 4));
  const fiberGrams = Math.round((calories / 1000) * FIBER_GRAMS_PER_1000_KCAL);
  return { calories, proteinGrams, carbsGrams, fatGrams, fiberGrams };
};

export interface WeightGoalProgress {
  direction: 'lose' | 'gain' | 'maintain';
  remainingKg: number;
  matchesGoal: boolean;
}

/** Describes the gap to the target weight, and whether it agrees with the stated goal. */
export const weightGoalProgress = (profile: BodyProfile): WeightGoalProgress | null => {
  const target = profile.targetWeightKg;
  if (!target || !Number.isFinite(target)) return null;
  const difference = target - profile.weightKg;
  const direction = Math.abs(difference) < 0.5 ? 'maintain' : difference < 0 ? 'lose' : 'gain';
  return {
    direction,
    remainingKg: Math.round(Math.abs(difference) * 10) / 10,
    matchesGoal: direction === 'maintain' || direction === profile.goal,
  };
};