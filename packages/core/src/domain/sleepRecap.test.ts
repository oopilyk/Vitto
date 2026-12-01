import { describe, expect, it } from 'vitest';
import type { HealthEvent, SleepMetadata } from './health';
import { SLEEP_GOAL_MINUTES, sleepBand, sleepRecap } from './sleepRecap';

const night = (id: string, key: string, minutes: number, extra: Record<string, unknown> = {}): HealthEvent<SleepMetadata> => ({
  id,
  userId: 'u1',
  occurredAt: `${key}T07:00:00`,
  type: 'SLEEP',
  source: 'healthkit',
  metadata: { asleepMinutes: minutes, night: key, ...extra } as SleepMetadata,
});

const today = new Date(2026, 10, 30, 12);

describe('sleep recap', () => {
  it('is empty with no sleep', () => {
    expect(sleepRecap([], today)).toEqual({ lastNight: null, averageMinutes: null, nightsLogged: 0, nightsAtGoal: 0 });
  });

  it('reads last night, with its band and the XP the pet got, and averages the week', () => {
    const recap = sleepRecap(
      [
        night('a', '2026-11-30', 450, { xpAwarded: 16 }),
        night('b', '2026-11-29', 360),
        night('c', '2026-11-28', 300),
        // Eight days back: outside the week.
        night('d', '2026-11-22', 600),
      ],
      today,
    );
    expect(recap.lastNight).toEqual({ minutes: 450, band: 'full', xp: 16 });
    expect(recap.averageMinutes).toBe(370);
    expect(recap.nightsLogged).toBe(3);
    expect(recap.nightsAtGoal).toBe(1);
  });

  it('has no last night when this morning’s has not come in, but still the week', () => {
    const recap = sleepRecap([night('b', '2026-11-29', 480)], today);
    expect(recap.lastNight).toBeNull();
    expect(recap.averageMinutes).toBe(480);
  });

  it('counts a night once, ignores taken-back ones and nonsense', () => {
    const recap = sleepRecap(
      [
        night('a', '2026-11-30', 300),
        night('a2', '2026-11-30', 420),
        night('x', '2026-11-29', 480, { removedAt: '2026-11-29T09:00:00Z' }),
        night('n', '2026-11-28', Number.NaN),
      ],
      today,
    );
    expect(recap.lastNight?.minutes).toBe(420);
    expect(recap.nightsLogged).toBe(1);
  });

  it('bands match the pet engine: 7h full, 5.5h short', () => {
    expect(SLEEP_GOAL_MINUTES).toBe(420);
    expect(sleepBand(420)).toBe('full');
    expect(sleepBand(330)).toBe('short');
    expect(sleepBand(329)).toBe('little');
  });
});
