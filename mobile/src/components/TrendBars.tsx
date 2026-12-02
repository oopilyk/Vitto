import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { FitText } from './FitText';
import { haptic } from './ui';
import { formatLocale, t } from '../i18n';
import { colors, fonts, themedStyles } from '../theme';

const CHART_HEIGHT = 150;
/** A day with anything in it shows at least this tall, so a small day still reads. */
const MIN_BAR = 4;
/** Every bar but the tapped one: soft, but still clear on a dark card. */
const SOFT = 0.45;
const DENSE_LABEL_WIDTH = 44;
/** Centred under its bar, except at either end, where it lines up with the chart's edge instead of overhanging it. */
const denseLabelAt = (index: number, count: number) => {
  const centre = ((index + 0.5) / count) * 100;
  if (index === count - 1) return { right: 0, textAlign: 'right' as const };
  if (index < 2) return { left: 0, textAlign: 'left' as const };
  return { left: `${centre}%` as const, marginLeft: -DENSE_LABEL_WIDTH / 2 };
};
const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

export interface TrendBar {
  date: Date;
  value: number;
  isToday?: boolean;
}

/**
 * One bar a day, with the goal as a dashed line across. Every bar is the same
 * soft shade of the chart's colour; the one tapped turns solid and reads out
 * that day above the chart. Whether a day reached the goal is the line's job.
 */
export function TrendBars({
  bars,
  goal,
  format,
  unit,
  color = colors.coral,
  valueLabels = false,
}: {
  bars: readonly TrendBar[];
  goal?: number;
  format: (value: number) => string;
  unit: string;
  /** The chart's colour: each trend has its own (sleep indigo, steps green, food amber, water blue). */
  color?: string;
  /** Each bar's figure above it (`format`), on the week view; too crowded on the month's. */
  valueLabels?: boolean;
}) {
  // Picked by day, not by position: switching 7 → 30 days kept the 5th bar
  // picked, which was another day entirely (and often an empty one).
  const [picked, setPicked] = useState<string | null>(null);
  const dense = bars.length > 10;
  // Room above the tallest bar for its figure, when figures are shown.
  const top = Math.max(1, goal ?? 0, ...bars.map((bar) => bar.value)) * (valueLabels && !dense ? 1.2 : 1.08);
  const shown = bars.find((bar) => dayKey(bar.date) === picked) ?? null;
  return (
    <View>
      <Text style={styles.readout} accessibilityLiveRegion="polite">
        {shown
          ? `${shown.date.toLocaleDateString(formatLocale(), { weekday: 'short', month: 'short', day: 'numeric' })} · ${format(shown.value)} ${unit}`
          : t('Tap a day to see it')}
      </Text>
      <View style={styles.chart}>
        {goal ? (
          <View style={[styles.goal, { bottom: (goal / top) * CHART_HEIGHT }]} pointerEvents="none">
            {/* With each bar's figure shown, the word would sit on the last one's. */}
            {valueLabels && !dense ? null : <Text style={styles.goalLabel}>{t('goal')}</Text>}
          </View>
        ) : null}
        {bars.map((bar) => {
          const on = dayKey(bar.date) === picked;
          return (
            <Pressable
              key={bar.date.toISOString()}
              accessibilityRole="button"
              accessibilityLabel={`${bar.date.toLocaleDateString(formatLocale(), { weekday: 'long', month: 'long', day: 'numeric' })}: ${format(bar.value)} ${unit}`}
              onPress={() => {
                haptic('select');
                setPicked(on ? null : dayKey(bar.date));
              }}
              style={styles.column}
            >
              {valueLabels && !dense && bar.value > 0 ? (
                <Text style={[styles.valueLabel, on && styles.valueLabelOn]} numberOfLines={1} adjustsFontSizeToFit>
                  {format(bar.value)}
                </Text>
              ) : null}
              <View
                style={[
                  styles.bar,
                  { height: Math.max(bar.value > 0 ? MIN_BAR : 0, (bar.value / top) * CHART_HEIGHT), borderRadius: dense ? 2 : 5 },
                  { backgroundColor: color, opacity: on ? 1 : SOFT },
                ]}
              />
            </Pressable>
          );
        })}
      </View>
      {dense ? (
        // A date every seven days, centred on its bar and free to be wider
        // than it: squeezed into one bar's column, "10/14" showed as "1..".
        <View style={styles.denseLabels}>
          {bars.map((bar, index) =>
            index % 7 === (bars.length - 1) % 7 ? (
              <Text
                key={bar.date.toISOString()}
                style={[styles.denseLabel, denseLabelAt(index, bars.length), bar.isToday && styles.labelToday]}
                numberOfLines={1}
              >
                {bar.date.toLocaleDateString(formatLocale(), { month: 'numeric', day: 'numeric' })}
              </Text>
            ) : null,
          )}
        </View>
      ) : (
        <View style={styles.labels}>
          {bars.map((bar) => (
            <Text key={bar.date.toISOString()} style={[styles.label, bar.isToday && styles.labelToday]} numberOfLines={1}>
              {bar.date.toLocaleDateString(formatLocale(), { weekday: 'narrow' })}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

/** A figure in a tile: the number big, what it is under it, and a note under that. */
export function StatTile({ value, label, note }: { value: string; label: string; note?: string }) {
  return (
    <View style={styles.tile}>
      {/* Shrinks to fit a half-width tile on a small phone rather than ending in "…". */}
      <FitText style={styles.tileValue}>{value}</FitText>
      <Text style={styles.tileLabel}>{label}</Text>
      {note ? <Text style={styles.tileNote}>{note}</Text> : null}
    </View>
  );
}

export function StatGrid({ children }: { children: React.ReactNode }) {
  return <View style={styles.grid}>{children}</View>;
}

const styles = themedStyles(() => ({
  readout: { fontFamily: fonts.ui, fontSize: 13, color: colors.muted, marginBottom: 10, fontVariant: ['tabular-nums'] },
  chart: { height: CHART_HEIGHT, flexDirection: 'row', alignItems: 'flex-end', gap: 3 },
  column: { flex: 1, height: CHART_HEIGHT, justifyContent: 'flex-end' },
  bar: { width: '100%' },
  valueLabel: { fontFamily: fonts.ui, fontSize: 10, color: colors.muted, textAlign: 'center', marginBottom: 3, fontVariant: ['tabular-nums'] },
  valueLabelOn: { color: colors.ink, fontWeight: '600' },
  goal: {
    position: 'absolute',
    left: 0,
    right: 0,
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.muted,
    zIndex: 1,
  },
  goalLabel: { position: 'absolute', right: 0, top: -16, fontFamily: fonts.ui, fontSize: 11, color: colors.muted },
  labels: { flexDirection: 'row', gap: 3, marginTop: 6 },
  label: { flex: 1, textAlign: 'center', fontFamily: fonts.ui, fontSize: 11, color: colors.faint, overflow: 'visible' },
  denseLabels: { height: 16, marginTop: 6 },
  denseLabel: {
    position: 'absolute',
    width: DENSE_LABEL_WIDTH,
    textAlign: 'center',
    fontFamily: fonts.ui,
    fontSize: 11,
    color: colors.faint,
  },
  labelToday: { color: colors.ink, fontWeight: '600' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
    padding: 14,
    borderRadius: 14,
    borderCurve: 'continuous',
    backgroundColor: colors.card,
  },
  tileValue: { fontFamily: fonts.ui, fontSize: 22, fontWeight: '700', color: colors.ink, fontVariant: ['tabular-nums'] },
  tileLabel: { fontFamily: fonts.ui, fontSize: 13, color: colors.inkSoft, marginTop: 2 },
  tileNote: { fontFamily: fonts.ui, fontSize: 12, color: colors.faint, marginTop: 4 },
}));
