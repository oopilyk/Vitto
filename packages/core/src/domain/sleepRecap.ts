import type { HealthEvent, SleepMetadata } from './health';
import { SLEEP_FULL_MINUTES, SLEEP_SHORT_MINUTES } from './petHealthEngine';
import { liveEvents } from './removedEvents';
import { toDateKey } from './streaks';

/**
 * Sleep for the Today screen: last night, and the week around it.
 *
 * A night belongs to the morning it ended (`SleepMetadata.night`), so "last
 * night" is the one keyed today. The bands are the pet engine's, so the card
 * and what the pet says about the night always agree.
 */

/** A full night, the goal the card measures against. */
export const SLEEP_GOAL_MINUTES = SLEEP_FULL_MINUTES;

export type SleepBand = 'full' | 'short' | 'little';

export interface SleepNightSummary {
  minutes: number;
  band: SleepBand;
  /** What the pet got for it. */
  xp: number;
}

export interface SleepRecap {
  /** The night that ended this morning, or null if none has come in. */
  lastNight: SleepNightSummary | null;
  /** Average over the nights logged in the seven ending this morning; null when there are none. */
  averageMinutes: number | null;
  nightsLogged: number;
  nightsAtGoal: number;
}

export const sleepBand = (minutes: number): SleepBand =>
  minutes >= SLEEP_FULL_MINUTES ? 'full' : minutes >= SLEEP_SHORT_MINUTES ? 'short' : 'little';

const nightOf = (event: HealthEvent<SleepMetadata>): string =>
  event.metadata.night ?? toDateKey(new Date(event.occurredAt));

/**
 * Minutes asleep by night (keyed by the morning it ended, YYYY-MM-DD): one
 * per night, the longest should a night ever have come in twice, leaving out
 * taken-back logs and nonsense.
 */
export const sleepByNight = (events: readonly HealthEvent[]): Map<string, HealthEvent<SleepMetadata>> => {
  const byNight = new Map<string, HealthEvent<SleepMetadata>>();
  for (const event of liveEvents(events)) {
    if (event.type !== 'SLEEP') continue;
    const sleep = event as HealthEvent<SleepMetadata>;
    const minutes = sleep.metadata?.asleepMinutes;
    if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) continue;
    const key = nightOf(sleep);
    const kept = byNight.get(key);
    if (!kept || minutes > kept.metadata.asleepMinutes) byNight.set(key, sleep);
  }
  return byNight;
};

export const sleepRecap = (events: readonly HealthEvent[], day: Date = new Date()): SleepRecap => {
  const byNight = sleepByNight(events);

  const week: number[] = [];
  for (let back = 0; back < 7; back += 1) {
    const date = new Date(day.getFullYear(), day.getMonth(), day.getDate() - back);
    const night = byNight.get(toDateKey(date));
    if (night) week.push(Math.round(night.metadata.asleepMinutes));
  }

  const last = byNight.get(toDateKey(day));
  const lastMinutes = last ? Math.round(last.metadata.asleepMinutes) : 0;
  return {
    lastNight: last
      ? {
          minutes: lastMinutes,
          band: sleepBand(lastMinutes),
          xp: Math.max(0, Math.round((last.metadata as { xpAwarded?: number }).xpAwarded ?? 0)),
        }
      : null,
    averageMinutes: week.length > 0 ? Math.round(week.reduce((sum, minutes) => sum + minutes, 0) / week.length) : null,
    nightsLogged: week.length,
    nightsAtGoal: week.filter((minutes) => minutes >= SLEEP_GOAL_MINUTES).length,
  };
};
