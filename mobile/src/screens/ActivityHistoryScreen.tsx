import { useState } from 'react';
import { ActionSheetIOS, Platform, Pressable, Text, View } from 'react-native';
import {
  careMomentCount,
  BRAIN_GAME_LABEL,
  formatWater,
  waterMlOf,
  type BrainTrainingMetadata,
  type HealthEvent,
  type HydrationMetadata,
  type MealMetadata,
  type MeasurementSystem,
  type ScreenTimeMetadata,
  type SleepMetadata,
  type StepMetadata,
  type WorkoutMetadata,
} from '@vitto/core';
import { MealDiaryRow } from '../components/MealDiaryRow';
import { SettingsPage } from '../components/settingsKit';
import { showAlert } from '../services/dialog';
import { formatMinutes } from '../services/minutes';
import { colors, fonts, themedStyles } from '../theme';
import { formatLocale, t, tn } from '../i18n';

const PAGE_SIZE = 20;

/** "Push day · 45 min", or the kind of session when it was never named. */
const describeWorkout = (workout: Partial<WorkoutMetadata>): string => {
  const kind = workout.workoutType?.trim();
  const fallback = !kind || kind === 'strength' ? t('Workout') : kind === 'cardio' ? t('Cardio') : `${kind[0].toUpperCase()}${kind.slice(1)}`;
  const named = workout.name?.trim();
  const title = named ? t(named) : fallback;
  return workout.durationMinutes ? `${title} · ${formatMinutes(workout.durationMinutes)}` : title;
};

export const describeEvent = (event: HealthEvent, system: MeasurementSystem = 'imperial'): string => {
  if (event.type === 'WORKOUT') return describeWorkout((event.metadata ?? {}) as Partial<WorkoutMetadata>);
  if (event.type === 'STEP_ACTIVITY') {
    // The day's count as of that sync.
    const steps = (event.metadata as Partial<StepMetadata> | undefined)?.steps;
    return typeof steps === 'number' ? t('Steps · {count}', { count: steps.toLocaleString(formatLocale()) }) : t('Steps');
  }
  if (event.type === 'BRAIN_TRAINING') {
    const session = event.metadata as Partial<BrainTrainingMetadata>;
    const name = (session.game && BRAIN_GAME_LABEL[session.game]) || t('Mind training');
    // Only the games with a points scale report one; a bare score means different things per game.
    return typeof session.points === 'number' ? t('{game} · {points} points', { game: name, points: session.points }) : name;
  }
  if (event.type === 'HYDRATION') {
    const ml = (event.metadata as Partial<HydrationMetadata> | undefined)?.ml;
    return typeof ml === 'number' ? t('Water · {amount}', { amount: formatWater(ml, system) }) : t('Water');
  }
  if (event.type === 'SLEEP') {
    const minutes = (event.metadata as Partial<SleepMetadata> | undefined)?.asleepMinutes;
    return typeof minutes === 'number' ? t('Sleep · {duration}', { duration: formatMinutes(minutes) }) : t('Sleep');
  }
  if (event.type === 'SCREEN_TIME') {
    const screen = event.metadata as ScreenTimeMetadata;
    const duration = formatMinutes(screen.minutes);
    if (screen.withinBudget === undefined) return t('Screen time · {duration}', { duration });
    return screen.withinBudget ? t('Screen time · {duration} · under budget', { duration }) : t('Screen time · {duration} · over budget', { duration });
  }
  if (event.type === 'BODY_WEIGHT') {
    const kg = (event.metadata as { kg?: number } | undefined)?.kg;
    if (typeof kg !== 'number') return t('Weigh-in');
    const lb = system === 'imperial';
    return t('Weigh-in · {weight} {unit}', { weight: Math.round((lb ? kg * 2.20462 : kg) * 10) / 10, unit: lb ? 'lb' : 'kg' });
  }
  return t('Activity');
};

/**
 * A day's events as rows. Water is logged a cup at a time, and taking a cup
 * back on Today's tracker logs a cup the other way (the log only ever grows),
 * so its entries listed one by one read as a run of identical rows and
 * phantom drinks. A day's water is one row instead, with the day's total as
 * Today counts it, where the latest drink was; a day whose cups were all taken
 * back has none.
 */
export const historyRows = (events: readonly HealthEvent[]): { key: string; events: HealthEvent[] }[] => {
  const rows: { key: string; events: HealthEvent[] }[] = [];
  let water: { key: string; events: HealthEvent[] } | null = null;
  for (const event of events) {
    if (event.type !== 'HYDRATION') {
      rows.push({ key: event.id, events: [event] });
    } else if (water) {
      water.events.push(event);
    } else {
      water = { key: event.id, events: [event] };
      rows.push(water);
    }
  }
  return rows.filter((row) => row.events[0]!.type !== 'HYDRATION' || waterTotal(row.events) > 0);
};

/** The water in a day's entries, oldest first, never below zero: the same sum Today shows. */
const waterTotal = (events: readonly HealthEvent[]): number =>
  [...events]
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))
    .reduce((total, event) => Math.max(0, total + waterMlOf(event)), 0);

export const describeRow = (events: readonly HealthEvent[], system: MeasurementSystem = 'imperial'): string =>
  events[0]!.type === 'HYDRATION' ? t('Water · {amount}', { amount: formatWater(waterTotal(events), system) }) : describeEvent(events[0]!, system);

/** "Today", "Yesterday", or "Mon, Sep 28". */
const dayHeading = (iso: string, now = new Date()): string => {
  const day = new Date(iso);
  const startOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(day)) / 86_400_000);
  if (diff === 0) return t('Today');
  if (diff === 1) return t('Yesterday');
  return day.toLocaleDateString(formatLocale(), { weekday: 'short', month: 'short', day: 'numeric' });
};

/**
 * What a log can be changed into from here. Steps are Apple Health's count
 * and would come straight back on the next sync; water has its own − on Today.
 */
const EDITABLE = new Set<HealthEvent['type']>(['MEAL', 'WORKOUT', 'BODY_WEIGHT']);
const FIXED = new Set<HealthEvent['type']>(['STEP_ACTIVITY', 'HYDRATION']);

/** The name of one kind of log, as a sheet's title says it. */
export const logName = (event: HealthEvent): string =>
  event.type === 'MEAL' ? 'meal' : event.type === 'WORKOUT' ? 'workout' : event.type === 'BODY_WEIGHT' ? 'weigh-in' : 'entry';

/**
 * Edit or Delete for one log, as iOS's own action sheet (the browser's boxes
 * on web). Shared by every list a log is shown in, so a log is changed the
 * same way wherever it is tapped.
 */
export const askEditOrDelete = (
  event: HealthEvent,
  { onEdit, onDelete }: { onEdit?: (event: HealthEvent) => void; onDelete?: (event: HealthEvent) => void },
) => {
  const edit = onEdit && EDITABLE.has(event.type) ? () => onEdit(event) : undefined;
  const remove = onDelete ? () => onDelete(event) : undefined;
  const title =
    event.type === 'MEAL' ? t('This meal') : event.type === 'WORKOUT' ? t('This workout') : event.type === 'BODY_WEIGHT' ? t('This weigh-in') : t('This entry');
  if (Platform.OS === 'ios') {
    // By place, not by label: the labels are translated.
    const editIndex = edit ? 0 : -1;
    const deleteIndex = remove ? (edit ? 1 : 0) : -1;
    const options = [...(edit ? [t('Edit')] : []), ...(remove ? [t('Delete')] : []), t('Cancel')];
    ActionSheetIOS.showActionSheetWithOptions(
      { title, options, cancelButtonIndex: options.length - 1, destructiveButtonIndex: remove ? deleteIndex : undefined },
      (index) => {
        if (index === editIndex) edit?.();
        if (index === deleteIndex) remove?.();
      },
    );
    return;
  }
  showAlert(title, undefined, [
    ...(edit ? [{ text: t('Edit'), onPress: edit }] : []),
    ...(remove ? [{ text: t('Delete'), style: 'destructive' as const, onPress: remove }] : []),
    { text: t('Cancel'), style: 'cancel' as const },
  ]);
};

/** Whether a log can be edited or deleted from a list. */
export const changeable = (event: HealthEvent) => !FIXED.has(event.type);

/** Everything logged, newest first, under a heading per day (from Profile). */
export function ActivityHistoryScreen({
  events,
  system = 'imperial',
  onClose,
  onEdit,
  onDelete,
}: {
  events: HealthEvent[];
  /** For water amounts, in the person's own units. */
  system?: MeasurementSystem;
  onClose: () => void;
  /** Opens a meal, workout or weigh-in to change it. */
  onEdit?: (event: HealthEvent) => void;
  /** Takes a log back (with Undo, which App offers). */
  onDelete?: (event: HealthEvent) => void;
}) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const shown = events.slice(0, limit);
  const days: { heading: string; events: HealthEvent[] }[] = [];
  for (const event of shown) {
    const heading = dayHeading(event.occurredAt);
    if (days.at(-1)?.heading === heading) days.at(-1)!.events.push(event);
    else days.push({ heading, events: [event] });
  }

  return (
    <SettingsPage
      title={t('Activity history')}
      lead={events.length ? tn(careMomentCount(events), '{count} log, newest first.', '{count} logs, newest first.') : undefined}
      backLabel={t('Profile')}
      onBack={onClose}
    >
      {events.length === 0 ? <Text style={styles.empty}>{t('Nothing logged yet. Meals, workouts, walks and weigh-ins you log show up here.')}</Text> : null}
      {days.map((day) => (
        <View key={day.heading} style={styles.day}>
          <Text style={styles.dayHeading}>{day.heading}</Text>
          <View style={styles.list}>
            {historyRows(day.events).map(({ key, events: group }) => {
              const event = group[0]!;
              const tappable = Boolean(onDelete || onEdit) && changeable(event);
              const row =
                event.type === 'MEAL' ? (
                  <View style={styles.mealRow}>
                    <MealDiaryRow event={event as HealthEvent<MealMetadata>} />
                  </View>
                ) : (
                <View style={styles.row}>
                  <View style={styles.dot} />
                  <View style={styles.rowText}>
                    <Text style={styles.rowName} numberOfLines={2}>{describeRow(group, system)}</Text>
                    <Text style={styles.rowTime}>
                      {new Date(event.occurredAt).toLocaleTimeString(formatLocale(), { hour: 'numeric', minute: '2-digit' })}
                    </Text>
                  </View>
                </View>
              );
              return tappable ? (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  accessibilityHint={t('Edit or delete')}
                  onLongPress={() => askEditOrDelete(event, { onEdit, onDelete })}
                  onPress={() => askEditOrDelete(event, { onEdit, onDelete })}
                  style={({ pressed }) => pressed && styles.rowPressed}
                >
                  {row}
                </Pressable>
              ) : (
                <View key={key}>{row}</View>
              );
            })}
          </View>
        </View>
      ))}
      {events.length > limit ? (
        <Pressable accessibilityRole="button" onPress={() => setLimit((current) => current + PAGE_SIZE)} style={styles.more}>
          <Text style={styles.moreLabel}>{t('Load more')}</Text>
        </Pressable>
      ) : null}
    </SettingsPage>
  );
}

const styles = themedStyles(() => ({
  empty: { fontFamily: fonts.ui, fontSize: 15, color: colors.muted, marginTop: 20 },
  day: { marginTop: 22, gap: 8 },
  dayHeading: { fontFamily: fonts.ui, fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase', color: colors.faint, marginLeft: 4 },
  list: { borderRadius: 12, borderWidth: 1, borderColor: colors.hairline, backgroundColor: colors.card, paddingHorizontal: 16 },
  mealRow: {},
  rowPressed: { opacity: 0.6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  dot: { width: 8, height: 8, borderRadius: 12, backgroundColor: colors.coral },
  rowText: { flex: 1, minWidth: 0 },
  rowName: { fontFamily: fonts.ui, fontSize: 15, fontWeight: '500', color: colors.ink },
  rowTime: { fontFamily: fonts.ui, fontSize: 12, color: colors.faint, marginTop: 3 },
  more: {
    marginTop: 16,
    alignItems: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  moreLabel: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 15, color: colors.inkSoft },
}));
