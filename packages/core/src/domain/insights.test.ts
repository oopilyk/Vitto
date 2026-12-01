import { describe, expect, it } from 'vitest';
import type {
  HealthEvent,
  HealthEventType,
  MealMetadata,
  SleepMetadata,
  StepMetadata,
  WorkoutMetadata,
} from './health';
import {
  INSIGHT_LOOKBACK_DAYS,
  MIN_DAYS_PER_GROUP,
  MIN_PAIRED_DAYS,
  MIN_RELATIVE_EFFECT,
  aggregateDailyHealth,
  calculateInsights,
  compareProteinToVolume,
} from './insights';
import { toDateKey } from './streaks';

// ---------------------------------------------------------------------------
// Event factory. Every date is in August 2026 and `today` is 5 September, so the
// whole month sits inside the lookback window and strictly before today.
// ---------------------------------------------------------------------------

const today = new Date(2026, 8, 5);

/** `day(14)` -> '2026-08-14'. */
const day = (dayOfMonth: number): string => toDateKey(new Date(2026, 7, dayOfMonth));

let nextId = 0;

const makeEvent = <T>(type: HealthEventType, occurredAt: string, metadata: T): HealthEvent<T> => ({
  id: `event-${(nextId += 1)}`,
  userId: 'user-1',
  occurredAt,
  type,
  source: 'manual',
  metadata,
});

const sleep = (dateKey: string, asleepMinutes: number): HealthEvent<SleepMetadata> =>
  makeEvent('SLEEP', `${dateKey}T07:00:00`, { asleepMinutes, night: dateKey });

const stepsOn = (dateKey: string, steps: number): HealthEvent<StepMetadata> =>
  makeEvent('STEP_ACTIVITY', `${dateKey}T20:00:00`, { steps });

const workout = (dateKey: string, totalVolume: number): HealthEvent<WorkoutMetadata> =>
  makeEvent('WORKOUT', `${dateKey}T18:00:00`, {
    workoutType: 'strength',
    durationMinutes: 45,
    stats: {
      durationMinutes: 45,
      exerciseCount: 3,
      completedSets: 9,
      totalReps: 72,
      totalVolume,
      muscleGroups: ['chest'],
    },
  });

const meal = (dateKey: string, proteinGrams: number, flags: Partial<MealMetadata> = {}): HealthEvent<MealMetadata> =>
  makeEvent('MEAL', `${dateKey}T13:00:00`, {
    protein: proteinGrams > 0,
    vegetables: false,
    fruit: false,
    wholeGrains: false,
    fiber: false,
    treats: false,
    analysis: {
      grade: 'B',
      summary: 'A plate.',
      confidence: 0.9,
      detectedFoods: [],
      macros: { calories: 0, proteinGrams, carbsGrams: 40, fatGrams: 10 },
      nutrients: { protein: proteinGrams > 0, vegetables: false, fruit: false, wholeGrains: false, fiber: false, treats: false },
    },
    ...flags,
  });

/**
 * `lightDays` lighter-protein days (80g) then `heavyDays` higher-protein days (160g),
 * laid out consecutively from the 1st, each followed the next day by a workout of the
 * given volume. With no more light days than heavy ones, the median split puts every
 * light day in the under group.
 */
const proteinVolumeScenario = (
  lightDays: number,
  lightVolume: number,
  heavyDays: number,
  heavyVolume: number,
): HealthEvent[] => {
  const events: HealthEvent[] = [];
  for (let index = 0; index < lightDays + heavyDays; index += 1) {
    const isLight = index < lightDays;
    events.push(meal(day(index + 1), isLight ? 80 : 160), workout(day(index + 2), isLight ? lightVolume : heavyVolume));
  }
  return events;
};

const shuffle = <T>(items: T[]): T[] => {
  // Fixed permutation, not Math.random: the test itself has to be deterministic.
  const out = [...items];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = (index * 7 + 3) % (index + 1);
    [out[index], out[swap]] = [out[swap], out[index]];
  }
  return out;
};

describe('aggregateDailyHealth', () => {
  it('leaves a field absent on a day with no measurement and writes 0 on a day that measured zero', () => {
    const rows = aggregateDailyHealth([
      workout(day(1), 0),
      sleep(day(2), 400),
    ]);

    const restDay = rows.find((row) => row.dateKey === day(2));
    const emptyLift = rows.find((row) => row.dateKey === day(1));
    expect(emptyLift?.workoutVolume).toBe(0);
    expect(restDay).toBeDefined();
    expect(restDay).not.toHaveProperty('workoutVolume');
    expect(emptyLift).not.toHaveProperty('asleepMinutes');
    expect(rows.find((row) => row.dateKey === day(3))).toBeUndefined();
  });

  it('attributes sleep to the morning it ended and everything else to when it happened', () => {
    const rows = aggregateDailyHealth([
      makeEvent<SleepMetadata>('SLEEP', `${day(10)}T23:30:00`, { asleepMinutes: 420, night: day(11) }),
      // A workout has no stamped day and stays with the day it happened.
      workout(day(12), 900),
    ]);

    expect(rows.map((row) => row.dateKey)).toEqual([day(11), day(12)]);
    expect(rows[0]).toMatchObject({ asleepMinutes: 420 });
    expect(rows[1]).toMatchObject({ workoutVolume: 900 });
    expect(rows[1]).not.toHaveProperty('asleepMinutes');
  });

  it('takes the highest step total of the day rather than adding syncs together', () => {
    const [row] = aggregateDailyHealth([stepsOn(day(5), 3000), stepsOn(day(5), 7200)]);
    expect(row.steps).toBe(7200);
  });

  it('sums meal macros and counts meal signals', () => {
    const [row] = aggregateDailyHealth([
      meal(day(6), 30, { vegetables: true }),
      meal(day(6), 25, { vegetables: true, treats: true }),
    ]);

    expect(row.macros?.proteinGrams).toBe(55);
    expect(row.mealSignals).toEqual({ protein: 2, vegetables: 2, fruit: 0, wholeGrains: 0, fiber: 0, treats: 1 });
  });
});

describe('calculateInsights', () => {
  // The scenarios below are written in literals on purpose: built from the constants
  // they would keep passing if a threshold were quietly loosened.
  it('pins the honesty thresholds', () => {
    expect(MIN_DAYS_PER_GROUP).toBe(5);
    expect(MIN_PAIRED_DAYS).toBe(12);
    expect(MIN_RELATIVE_EFFECT).toBe(0.1);
  });

  it('returns nothing when either group is below the per-group minimum', () => {
    // 4 lighter-protein days is one short of a group, however many higher ones there are.
    const events = proteinVolumeScenario(4, 500, 20, 900);
    expect(calculateInsights(events, today)).toEqual([]);
  });

  it('returns nothing when the paired days fall short of the overall minimum', () => {
    // Both groups clear 5, but 5 + 6 = 11 paired days is one short overall.
    const events = proteinVolumeScenario(5, 500, 6, 900);
    expect(calculateInsights(events, today)).toEqual([]);
  });

  it('speaks up at exactly the minimums', () => {
    // 5 + 7 = 12 paired days, smallest group 5, 30% gap.
    const insights = calculateInsights(proteinVolumeScenario(5, 700, 7, 1000), today);
    expect(insights).toHaveLength(1);
    expect(insights[0].sampleDays).toBe(12);
    expect(insights[0].under.days).toBe(5);
    expect(insights[0].effectSize).toBeCloseTo(-0.3, 3);
  });

  it('returns nothing when the effect is real but tiny', () => {
    // 800 vs 850 is a 6% relative gap, under the 10% floor.
    const events = proteinVolumeScenario(6, 800, 6, 850);
    expect(calculateInsights(events, today)).toEqual([]);
  });

  it('gates on the exact relative gap, not the rounded one', () => {
    // Lighter days 2000, higher days 1819: a 9.95% gap, which rounds to 10% at three
    // decimals but is still under the floor.
    expect(calculateInsights(proteinVolumeScenario(6, 2000, 6, 1819), today)).toEqual([]);

    // One more kilo off the higher days and the gap clears the floor.
    const [insight] = calculateInsights(proteinVolumeScenario(6, 2000, 6, 1818), today);
    expect(insight.direction).toBe('higher');
    expect(insight.effectSize).toBeCloseTo(0.1, 3);
  });

  it('finds a planted protein signal and reports direction, effect size and sample size', () => {
    const events = proteinVolumeScenario(6, 600, 8, 800);
    const insights = calculateInsights(events, today);

    expect(insights).toHaveLength(1);
    const [insight] = insights;
    expect(insight.kind).toBe('protein-volume');
    expect(insight.direction).toBe('lower');
    expect(insight.effectSize).toBeCloseTo(-0.25, 3);
    expect(insight.sampleDays).toBe(14);
    expect(insight.under).toEqual({ days: 6, mean: 600 });
    expect(insight.over).toEqual({ days: 8, mean: 800 });
    expect(insight.detail).toContain('under about 160g of protein');
    expect(insight.detail).toContain('25% lower');
    expect(insight.detail).toContain('14 days');
    expect(`${insight.headline} ${insight.detail}`).not.toMatch(/significant|p\s*[<=]|causes?|hurts?/i);
  });

  it('reports the higher direction when the lighter-protein group lifts more', () => {
    const [insight] = calculateInsights(proteinVolumeScenario(6, 900, 6, 600), today);
    expect(insight.direction).toBe('higher');
    expect(insight.effectSize).toBeCloseTo(0.5, 3);
    expect(insight.detail).toContain('50% higher');
  });

  it('leaves out days with no next-day workout instead of counting them as zero volume', () => {
    const events: HealthEvent[] = [];
    // Six lighter-protein days, each followed by a 1000 volume session.
    for (let index = 1; index <= 6; index += 1) {
      events.push(meal(day(index * 3), 80), workout(day(index * 3 + 1), 1000));
    }
    // Six higher-protein days followed by a 1200 session ...
    for (let index = 7; index <= 12; index += 1) {
      events.push(meal(day(index * 2 + 5), 160), workout(day(index * 2 + 6), 1200));
    }
    // ... and one more higher-protein day followed by nothing at all. Treated as a
    // zero it would drag the higher-protein mean below the lighter one.
    events.push(meal(day(31), 160));

    const rows = aggregateDailyHealth(events);
    const insight = compareProteinToVolume(rows);
    expect(insight).not.toBeNull();
    expect(insight?.sampleDays).toBe(12);
    expect(insight?.direction).toBe('lower');
    expect(insight?.under).toEqual({ days: 6, mean: 1000 });
    expect(insight?.over).toEqual({ days: 6, mean: 1200 });
    expect(insight?.effectSize).toBeCloseTo((1000 - 1200) / 1200, 3);
    // The median of six 80g and six 160g days is 120g.
    expect(insight?.detail).toContain('under about 120g of protein');
  });

  it('counts a logged workout with zero volume as a zero in the comparison', () => {
    const events: HealthEvent[] = [];
    for (let index = 1; index <= 6; index += 1) {
      events.push(meal(day(index * 2), 80), workout(day(index * 2 + 1), 1000));
    }
    for (let index = 7; index <= 12; index += 1) {
      // Every higher-protein day is followed by a session that moved no weight.
      events.push(meal(day(index * 2), 160), workout(day(index * 2 + 1), 0));
    }

    const insight = compareProteinToVolume(aggregateDailyHealth(events));
    // Baseline (higher-protein) mean is 0, so there is no relative figure to report.
    expect(insight).toBeNull();
  });

  it('is deterministic across repeated calls and reorderings of the input', () => {
    const events = [
      ...proteinVolumeScenario(6, 600, 8, 800),
      ...Array.from({ length: 14 }, (_, index) => stepsOn(day(index + 1), index < 6 ? 2000 : 12000)),
    ];

    const first = calculateInsights(events, today);
    const second = calculateInsights(events, today);
    const reordered = calculateInsights(shuffle(events), today);

    expect(first).toHaveLength(1);
    expect(first.map((insight) => insight.kind)).toEqual(['protein-volume']);
    expect(second).toEqual(first);
    expect(reordered).toEqual(first);
    expect(calculateInsights([...events].reverse(), today)).toEqual(first);
  });

  it('ignores data outside the lookback window and today itself', () => {
    const old = new Date(2026, 8, 5);
    old.setDate(old.getDate() - INSIGHT_LOOKBACK_DAYS - 20);
    const staleEvents = proteinVolumeScenario(6, 600, 8, 800).map((event) => {
      const shifted = new Date(event.occurredAt);
      shifted.setDate(shifted.getDate() - INSIGHT_LOOKBACK_DAYS - 40);
      const key = toDateKey(shifted);
      const metadata =
        event.type === 'SLEEP' ? { ...(event.metadata as SleepMetadata), night: key } : event.metadata;
      return { ...event, occurredAt: `${key}T${event.occurredAt.slice(11)}`, metadata };
    });
    expect(calculateInsights(staleEvents, today)).toEqual([]);

    // The same signal inside the window, plus a contradicting day stamped today, which
    // must not be read while today is still being written.
    const todayKey = toDateKey(today);
    const yesterdayKey = toDateKey(new Date(2026, 8, 4));
    const live = [...proteinVolumeScenario(6, 600, 8, 800), meal(yesterdayKey, 80), workout(todayKey, 5000)];
    const [insight] = calculateInsights(live, today);
    expect(insight.sampleDays).toBe(14);
    expect(compareProteinToVolume(aggregateDailyHealth(live))?.sampleDays).toBe(15);
  });
});
