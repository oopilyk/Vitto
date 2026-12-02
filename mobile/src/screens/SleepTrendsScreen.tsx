import { useMemo, useState } from 'react';
import { type HealthEvent, type TrendWindow, sleepTrends } from '@vitto/core';
import { SegmentedControl, SettingsPage, SettingsSection } from '../components/settingsKit';
import { StatGrid, StatTile, TrendBars } from '../components/TrendBars';
import { formatMinutes } from '../services/minutes';
import { formatLocale, t, tn } from '../i18n';
import { colors } from '../theme';

interface Props {
  events: HealthEvent[];
  petName: string;
  onClose: () => void;
}

const WINDOWS: { value: `${TrendWindow}`; label: string }[] = [
  { value: '7', label: t('7 days') },
  { value: '30', label: t('30 days') },
];

const shortDay = (date: Date) => date.toLocaleDateString(formatLocale(), { weekday: 'short', month: 'short', day: 'numeric' });

/**
 * Sleep over the last week or month, from the Today card's "Trends": each
 * night against the 7h goal, the average, the longest and shortest nights,
 * the run of full nights, and whether weekends are when the catching up is.
 * A night belongs to the morning it ended.
 */
export function SleepTrendsScreen({ events, petName, onClose }: Props) {
  const [window, setWindow] = useState<TrendWindow>(7);
  const trends = useMemo(() => sleepTrends(events, window), [events, window]);

  return (
    <SettingsPage title={t('Sleep trends')} backLabel={t('Today')} onBack={onClose}>
      <SegmentedControl options={WINDOWS} value={`${window}`} onChange={(value) => setWindow(Number(value) as TrendWindow)} />

      <SettingsSection
        first
        title={t('Sleep each night')}
        description={t('Against a full night of {goal}. Each night is shown on the morning it ended.', { goal: formatMinutes(trends.goal) })}
      >
        <TrendBars
          bars={trends.days.map((day) => ({ date: day.date, value: day.minutes }))}
          goal={trends.goal}
          format={formatMinutes}
          unit={t('asleep')}
          // The night's indigo, not the app's coral.
          color={colors.lilacDeep}
          valueLabels
        />
      </SettingsSection>

      <SettingsSection
        title={t('At a glance')}
        description={
          trends.average !== null
            ? tn(trends.countedNights, 'Averages over {count} night, not counting nights with no sleep data.', 'Averages over {count} nights, not counting nights with no sleep data.')
            : t('Once a few nights come in from Apple Health, your averages show up here.')
        }
      >
        <StatGrid>
          <StatTile
            value={trends.average === null ? '—' : formatMinutes(trends.average)}
            label={t('a night')}
            note={
              trends.changeMinutes === null
                ? undefined
                : Math.abs(trends.changeMinutes) < 5
                  ? t('Same as the {days} days before', { days: window })
                  : t('{change} vs the {days} days before', {
                      change: `${trends.changeMinutes > 0 ? '+' : '−'}${formatMinutes(Math.abs(trends.changeMinutes))}`,
                      days: window,
                    })
            }
          />
          <StatTile value={`${trends.goalNights}/${trends.countedNights}`} label={t('nights at 7h or more')} />
          <StatTile
            value={String(trends.streak)}
            label={tn(trends.streak, 'full night in a row', 'full nights in a row')}
            note={trends.streak > 0 ? t('{pet} wakes up rested', { pet: petName }) : t('A full night tonight starts one')}
          />
          <StatTile
            value={trends.longest ? formatMinutes(trends.longest.minutes) : '—'}
            label={t('longest night')}
            note={trends.longest ? shortDay(trends.longest.date) : undefined}
          />
          <StatTile
            value={trends.shortest ? formatMinutes(trends.shortest.minutes) : '—'}
            label={t('shortest night')}
            note={trends.shortest ? shortDay(trends.shortest.date) : undefined}
          />
          {trends.weekendAverage !== null && trends.weeknightAverage !== null ? (
            <StatTile
              value={formatMinutes(trends.weekendAverage)}
              label={t('a weekend night')}
              note={t('{duration} on weeknights', { duration: formatMinutes(trends.weeknightAverage) })}
            />
          ) : null}
        </StatGrid>
      </SettingsSection>
    </SettingsPage>
  );
}
