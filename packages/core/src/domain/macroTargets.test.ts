import { describe, expect, it } from 'vitest';
import { bodyProblem, FOCUS_AREAS, MAX_BIO_LENGTH, PROFILE_SURVEY_DEFAULTS, calculateMacroTargets, convertHeightToFeetAndInches, convertWeightValue, feetAndInchesToCm, measurementSystemForLocale, measurementSystemOf, normalizeBio, planForGoal, type BodyProfile, unitsFor, weightGoalProgress, withMeasurementSystem, withSurveyDefaults, recommendedCalories, customCalorieGoal, CALORIE_GOAL_RANGE, deficitCapFor, isMinor, maintenanceCalories } from './macroTargets';

const baseProfile: BodyProfile = {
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

describe('unit conversion helpers', () => {
  it('preserves the same value when converting between kg and lb', () => {
    const pounds = convertWeightValue(10, 'kg', 'lb');
    expect(pounds).toBeCloseTo(22.0462, 4);
    expect(convertWeightValue(pounds, 'lb', 'kg')).toBeCloseTo(10, 4);
  });

  it('preserves the same height when converting between cm and ft/in', () => {
    const feetAndInches = convertHeightToFeetAndInches(170);
    expect(feetAndInches).toEqual({ feet: 5, inches: 7 });
    expect(feetAndInchesToCm(feetAndInches.feet, feetAndInches.inches)).toBe(170);
  });
});

describe('survey answers change the targets', () => {
  it('widens the calorie gap as the pace gets more aggressive', () => {
    const cutting = { ...baseProfile, goal: 'lose' as const };
    const gentle = calculateMacroTargets({ ...cutting, goalPace: 'gentle' }).calories;
    const steady = calculateMacroTargets({ ...cutting, goalPace: 'steady' }).calories;
    const focused = calculateMacroTargets({ ...cutting, goalPace: 'focused' }).calories;

    expect(gentle).toBeGreaterThan(steady);
    expect(steady).toBeGreaterThan(focused);
    // Focused is 650 below, unless a quarter of maintenance is less.
    expect(gentle - focused).toBe(Math.min(650, deficitCapFor(cutting)) - 250);
  });

  it('reverses that direction when building muscle', () => {
    const bulking = { ...baseProfile, goal: 'gain' as const };
    expect(calculateMacroTargets({ ...bulking, goalPace: 'focused' }).calories).toBeGreaterThan(
      calculateMacroTargets({ ...bulking, goalPace: 'gentle' }).calories,
    );
  });

  it('leaves maintenance untouched by the pace answer', () => {
    expect(calculateMacroTargets({ ...baseProfile, goalPace: 'focused' }).calories).toBe(
      calculateMacroTargets({ ...baseProfile, goalPace: 'gentle' }).calories,
    );
  });

  it('raises calories for each extra training day', () => {
    const rest = calculateMacroTargets({ ...baseProfile, trainingDaysPerWeek: 0 }).calories;
    const busy = calculateMacroTargets({ ...baseProfile, trainingDaysPerWeek: 6 }).calories;
    expect(busy).toBeGreaterThan(rest);
  });

  it('stops crediting training days beyond six', () => {
    expect(calculateMacroTargets({ ...baseProfile, trainingDaysPerWeek: 7 }).calories).toBe(
      calculateMacroTargets({ ...baseProfile, trainingDaysPerWeek: 6 }).calories,
    );
  });

  it('asks more protein of someone lifting than someone only doing cardio', () => {
    const lifting = calculateMacroTargets({ ...baseProfile, trainingStyle: 'strength', trainingDaysPerWeek: 4 });
    const cardio = calculateMacroTargets({ ...baseProfile, trainingStyle: 'cardio', trainingDaysPerWeek: 4 });
    expect(lifting.proteinGrams).toBeGreaterThan(cardio.proteinGrams);
  });

  it('never drops below the calorie floor', () => {
    const tiny = calculateMacroTargets({
      ...baseProfile,
      weightKg: 40,
      heightCm: 150,
      age: 70,
      sex: 'female',
      activity: 'low',
      trainingDaysPerWeek: 0,
      goal: 'lose',
      goalPace: 'focused',
    });
    expect(tiny.calories).toBe(1200);
    expect(tiny.carbsGrams).toBeGreaterThanOrEqual(0);
  });
});

describe('weightGoalProgress', () => {
  it('reports the gap and whether it agrees with the stated goal', () => {
    const cutting = { ...baseProfile, goal: 'lose' as const, targetWeightKg: 74.5 };
    expect(weightGoalProgress(cutting)).toEqual({ direction: 'lose', remainingKg: 5.5, matchesGoal: true });

    const contradictory = { ...cutting, targetWeightKg: 86 };
    expect(weightGoalProgress(contradictory)?.matchesGoal).toBe(false);
  });

  it('is absent until a target is set', () => {
    expect(weightGoalProgress(baseProfile)).toBeNull();
  });
});

describe('withSurveyDefaults', () => {
  it('fills in answers for profiles saved before the survey existed', () => {
    const legacy = withSurveyDefaults({ age: 30, weightKg: 70 });
    expect(legacy.goalPace).toBe('steady');
    expect(legacy.trainingDaysPerWeek).toBe(3);
    expect(legacy.focusAreas.length).toBeGreaterThan(0);
  });

  it('keeps answers that are already there', () => {
    const answered = withSurveyDefaults({ goalPace: 'focused', focusAreas: ['training'] });
    expect(answered.goalPace).toBe('focused');
    expect(answered.focusAreas).toEqual(['training']);
  });

  it('never invents a screen-time budget, but keeps one the user set', () => {
    expect(withSurveyDefaults({ age: 30 }).screenTimeBudgetMinutes).toBeUndefined();
    expect(withSurveyDefaults({ screenTimeBudgetMinutes: 150 }).screenTimeBudgetMinutes).toBe(150);
  });
});

describe('planForGoal', () => {
  const cutting = { ...baseProfile, goal: 'lose' as const, targetWeightKg: 74, goalWeeks: 12 };

  it('turns a target and a deadline into a daily calorie gap', () => {
    const plan = planForGoal(cutting);
    expect(plan?.totalKg).toBe(6);
    expect(plan?.kgPerWeek).toBe(0.5);
    // 0.5 kg/week ≈ 550 kcal/day
    expect(plan?.dailyAdjustment).toBe(-550);
    expect(plan?.capped).toBe(false);
    expect(plan?.achievableWeeks).toBe(12);
  });

  it('drives the calorie target instead of the pace preset', () => {
    const fromTimeline = calculateMacroTargets(cutting).calories;
    const fromPace = calculateMacroTargets({ ...cutting, goalWeeks: undefined }).calories;
    expect(fromTimeline).not.toBe(fromPace);

    const slower = calculateMacroTargets({ ...cutting, goalWeeks: 24 }).calories;
    expect(slower).toBeGreaterThan(fromTimeline);
  });

  it('caps an unsafe deadline and says how long it would really take', () => {
    const crash = planForGoal({ ...cutting, targetWeightKg: 60, goalWeeks: 4 });
    expect(crash?.requestedDaily).toBeGreaterThan(1000);
    // The lower of 1,000 kcal and a quarter of what they burn.
    expect(crash?.dailyAdjustment).toBe(-deficitCapFor({ ...cutting, targetWeightKg: 60, goalWeeks: 4 }));
    expect(crash?.capped).toBe(true);
    expect(crash?.achievableWeeks).toBeGreaterThan(4);
  });

  it('caps a bulk lower than a cut', () => {
    const bulk = planForGoal({ ...baseProfile, goal: 'gain', targetWeightKg: 90, goalWeeks: 4 });
    expect(bulk?.dailyAdjustment).toBe(500);
  });

  it('falls back to the pace presets without both answers', () => {
    expect(planForGoal({ ...cutting, goalWeeks: undefined })).toBeNull();
    expect(planForGoal({ ...cutting, targetWeightKg: undefined })).toBeNull();
    expect(planForGoal({ ...cutting, goal: 'maintain' })).toBeNull();
    expect(planForGoal({ ...cutting, goalWeeks: 0 })).toBeNull();
  });

  it('still respects the calorie floor when the deadline is aggressive', () => {
    const targets = calculateMacroTargets({
      ...baseProfile,
      sex: 'female',
      weightKg: 55,
      heightCm: 160,
      goal: 'lose',
      targetWeightKg: 50,
      goalWeeks: 4,
    });
    expect(targets.calories).toBeGreaterThanOrEqual(1200);
  });
});

describe('measurement system', () => {
  const base = {
    age: 30,
    sex: 'male' as const,
    heightCm: 175,
    heightUnit: 'cm' as const,
    weightKg: 70,
    weightUnit: 'kg' as const,
    activity: 'moderate' as const,
    goal: 'maintain' as const,
    goalPace: 'steady' as const,
    trainingDaysPerWeek: 3,
    trainingStyle: 'mixed' as const,
    focusAreas: FOCUS_AREAS,
  };

  it('maps a system to both units at once', () => {
    expect(unitsFor('metric')).toEqual({ heightUnit: 'cm', weightUnit: 'kg' });
    expect(unitsFor('imperial')).toEqual({ heightUnit: 'ft', weightUnit: 'lb' });
  });

  it('reads the system off the weight unit', () => {
    expect(measurementSystemOf({ weightUnit: 'kg' })).toBe('metric');
    // A profile that never chose reads as the default, imperial.
    expect(measurementSystemOf({} as never)).toBe('imperial');
    expect(measurementSystemOf({ weightUnit: 'lb' })).toBe('imperial');
  });

  it('switches both units together, leaving the stored values alone', () => {
    const imperial = withMeasurementSystem(base, 'imperial');
    expect(imperial.heightUnit).toBe('ft');
    expect(imperial.weightUnit).toBe('lb');
    // Values are always stored metric; only the display unit moves.
    expect(imperial.heightCm).toBe(175);
    expect(imperial.weightKg).toBe(70);
  });

  it('reconciles a mixed pair from before the single toggle existed', () => {
    // Pounds with centimetres was reachable with the old two toggles; weight
    // decides, so this resolves to fully imperial rather than staying mixed.
    const mixed = withSurveyDefaults({ ...base, weightUnit: 'lb', heightUnit: 'cm' });
    expect(mixed.heightUnit).toBe('ft');
    expect(mixed.weightUnit).toBe('lb');
  });

  it('leaves a consistent metric profile untouched', () => {
    const metric = withSurveyDefaults(base);
    expect(metric.heightUnit).toBe('cm');
    expect(metric.weightUnit).toBe('kg');
  });
});


describe('measurementSystemForLocale', () => {
  it('starts an American phone on imperial', () => {
    expect(measurementSystemForLocale('en-US')).toBe('imperial');
    expect(measurementSystemForLocale('es-US')).toBe('imperial');
  });

  it('starts everywhere else on metric', () => {
    for (const locale of ['en-GB', 'en-AU', 'fr-FR', 'de-DE', 'ja-JP', 'en-CA']) {
      expect(measurementSystemForLocale(locale)).toBe('metric');
    }
  });

  it('covers the other two non-metric countries', () => {
    expect(measurementSystemForLocale('en-LR')).toBe('imperial');
    expect(measurementSystemForLocale('my-MM')).toBe('imperial');
  });

  it('reads the region out of the shapes a platform actually returns', () => {
    expect(measurementSystemForLocale('en_US')).toBe('imperial');
    expect(measurementSystemForLocale('en-US-u-ca-gregory')).toBe('imperial');
    expect(measurementSystemForLocale('US')).toBe('imperial');
  });

  it('falls back to metric when there is no locale, or none it recognises', () => {
    expect(measurementSystemForLocale(undefined)).toBe('metric');
    expect(measurementSystemForLocale(null)).toBe('metric');
    expect(measurementSystemForLocale('')).toBe('metric');
    expect(measurementSystemForLocale('en')).toBe('metric');
    expect(measurementSystemForLocale('nonsense')).toBe('metric');
  });

  it('is not fooled by a language subtag that looks like a region', () => {
    // 'us' lower-case is a language code, not the United States.
    expect(measurementSystemForLocale('us-DE')).toBe('metric');
  });
});

describe('normalizeBio', () => {
  it('tidies spacing without eating the shape of what was written', () => {
    expect(normalizeBio('  lifting   and   running  ')).toBe('lifting and running');
    // Paragraph breaks survive; a wall of blank lines does not.
    expect(normalizeBio('one\n\ntwo')).toBe('one\n\ntwo');
    expect(normalizeBio('one\n\n\n\n\ntwo')).toBe('one\n\ntwo');
  });

  it('never returns more than the column will accept', () => {
    const long = 'a'.repeat(MAX_BIO_LENGTH + 50);
    expect(normalizeBio(long)).toHaveLength(MAX_BIO_LENGTH);
    expect(normalizeBio('')).toBe('');
  });
});

describe('fiber target', () => {
  it("is 14 g for every 1,000 kcal of the day's target", () => {
    const targets = calculateMacroTargets(withSurveyDefaults({ age: 30, sex: 'male', heightCm: 180, weightKg: 80, activity: 'moderate', goal: 'maintain' } as never));
    expect(targets.fiberGrams).toBe(Math.round((targets.calories / 1000) * 14));
    expect(targets.fiberGrams).toBeGreaterThan(20);
  });
});

describe('a calorie goal of your own', () => {
  const profile = withSurveyDefaults({ age: 30, sex: 'male', heightCm: 180, heightUnit: 'cm', weightKg: 80, weightUnit: 'kg', activity: 'moderate', goal: 'maintain' });

  it('replaces the recommended calories, with carbs, fat and fiber following it', () => {
    const recommended = calculateMacroTargets(profile);
    expect(recommendedCalories(profile)).toBe(recommended.calories);
    const own = calculateMacroTargets({ ...profile, calorieGoal: 1800 });
    expect(own.calories).toBe(1800);
    expect(own.fatGrams).toBe(Math.round((1800 * 0.28) / 9));
    expect(own.fiberGrams).toBe(Math.round(1.8 * 14));
    expect(own.carbsGrams).toBe(Math.round((1800 - own.proteinGrams * 4 - own.fatGrams * 9) / 4));
    // Protein is about muscle, not the budget: it stays where body weight puts it.
    expect(own.proteinGrams).toBe(recommended.proteinGrams);
  });

  it('is ignored when unset or out of range, so the recommendation stands', () => {
    const recommended = calculateMacroTargets(profile).calories;
    for (const calorieGoal of [undefined, 0, 500, 9000, Number.NaN]) {
      expect(calculateMacroTargets({ ...profile, calorieGoal }).calories).toBe(recommended);
    }
    expect(customCalorieGoal({ calorieGoal: CALORIE_GOAL_RANGE.min })).toBe(1000);
    expect(customCalorieGoal({ calorieGoal: CALORIE_GOAL_RANGE.max + 1 })).toBeUndefined();
  });
});

describe('building muscle alongside the weight goal', () => {
  const base = withSurveyDefaults({ age: 30, sex: 'male', heightCm: 180, heightUnit: 'cm', weightKg: 80, weightUnit: 'kg', activity: 'moderate', goal: 'lose', goalPace: 'focused' });

  it('keeps a fat-loss deficit gentle enough to build on, and raises protein', () => {
    const cut = calculateMacroTargets(base);
    const recompCut = calculateMacroTargets({ ...base, buildMuscle: true });
    expect(recompCut.calories).toBeGreaterThan(cut.calories);
    expect(recompCut.calories).toBe(recommendedCalories({ ...base, goal: 'maintain' }) - 400);
    expect(recompCut.proteinGrams).toBe(Math.round(80 * 2.2));
  });

  it('builds at the same weight on maintenance calories and high protein', () => {
    const maintain = { ...base, goal: 'maintain' as const };
    expect(calculateMacroTargets({ ...maintain, buildMuscle: true }).calories).toBe(calculateMacroTargets(maintain).calories);
    expect(calculateMacroTargets({ ...maintain, buildMuscle: true }).proteinGrams).toBe(160);
  });
});

describe('safe limits on a calorie target', () => {
  const adult = withSurveyDefaults({ age: 30, sex: 'female', heightCm: 160, heightUnit: 'cm', weightKg: 55, weightUnit: 'kg', activity: 'low', goal: 'lose', goalPace: 'focused' });

  it('never cuts more than a quarter of what a small body burns', () => {
    const maintenance = maintenanceCalories(adult);
    expect(deficitCapFor(adult)).toBe(Math.round(maintenance * 0.25));
    expect(calculateMacroTargets(adult).calories).toBeGreaterThanOrEqual(Math.round(maintenance * 0.75) - 1);
  });

  it('gives someone under 18 no deficit and no weight-loss goal, whatever they ask for', () => {
    const teen = { ...adult, age: 15 };
    expect(isMinor(teen)).toBe(true);
    expect(calculateMacroTargets(teen).calories).toBe(maintenanceCalories(teen));
    // A number of their own below what they burn is not taken either.
    expect(calculateMacroTargets({ ...teen, calorieGoal: 1200 }).calories).toBe(maintenanceCalories(teen));
    expect(calculateMacroTargets({ ...teen, calorieGoal: 3000 }).calories).toBe(3000);
  });
});


describe('bodyProblem', () => {
  const body = { age: 30, heightCm: 175, weightKg: 75 };
  it('accepts a plausible body', () => expect(bodyProblem(body)).toBeNull());
  it('rejects an impossible age, height or weight', () => {
    expect(bodyProblem({ ...body, age: 999 })).toMatch(/age between 13 and 100/);
    expect(bodyProblem({ ...body, age: 12 })).toMatch(/age/);
    expect(bodyProblem({ ...body, heightCm: 20 })).toMatch(/height/);
    expect(bodyProblem({ ...body, weightKg: 0 })).toMatch(/weight/);
    expect(bodyProblem({ ...body, weightKg: Number.NaN })).toMatch(/weight/);
  });
});
