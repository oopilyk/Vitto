import type { HealthEvent, SleepMetadata } from '../domain/health';
import { newId } from '../domain/ids';
import { toDateKey } from '../domain/streaks';
import type { WeightMetadata } from '../domain/weightLog';
import { SEED_SOURCE } from './seedEvents';

/**
 * What `generateSeedEvents` leaves out, for a dev account that should look
 * lived in: weigh-ins over the same 90 days (so the weight chart has a trend)
 * and last night's sleep (the seeder stops at yesterday, which left the Today
 * screen's Sleep card on "no sleep yet").
 *
 * Marked `mock` like the rest, so the dev panel's clear removes them too.
 */
export const generateSeedExtras = (
  userId: string,
  { weightKg, days = 90, now = new Date() }: { weightKg: number; days?: number; now?: Date },
): HealthEvent[] => {
  // Small and repeatable: the same history every time it is seeded.
  let state = 20261130;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const events: HealthEvent[] = [];
  const at = (daysBack: number, hour: number, minute = 0) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack, hour, minute);
    return date;
  };

  // A slow cut toward today's weight: about 3 kg over the span, every two to
  // four days, with the day-to-day water swing real scales show.
  const startKg = weightKg + 3;
  for (let back = days; back >= 1; back -= 2 + Math.floor(random() * 3)) {
    const progress = 1 - back / days;
    const kg = startKg - 3 * progress + (random() - 0.5) * 1.2;
    events.push({
      id: newId(),
      userId,
      occurredAt: at(back, 7, 10).toISOString(),
      type: 'BODY_WEIGHT',
      source: SEED_SOURCE,
      metadata: { kg: Math.round(kg * 10) / 10 } satisfies WeightMetadata,
    });
  }

  // Last night: a good one, ending this morning.
  events.push({
    id: newId(),
    userId,
    occurredAt: at(0, 7, 5).toISOString(),
    type: 'SLEEP',
    source: SEED_SOURCE,
    metadata: { asleepMinutes: 462, night: toDateKey(now) } satisfies SleepMetadata,
  });
  return events;
};
