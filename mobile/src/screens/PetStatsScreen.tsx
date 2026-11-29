import { useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, Text, View } from 'react-native';
import {
  careMomentCount,
  type BrainTrainingMetadata,
  DECAY_PERIOD_MS,
  DECAY_PER_DAY,
  HUNGRY_NUTRITION_THRESHOLD,
  SLEEPY_ENERGY_THRESHOLD,
  SLUGGISH_VITALITY_THRESHOLD,
  PET_BUILD_LABEL,
  type HealthEvent,
  IS_TEST_DECAY_PERIOD,
  PET_STAT_DESCRIPTORS,
  type PetStatGroup,
  type PetState,
  calculateQualifyingStreaks,
  careCountsByType,
  daysWithPet,
  findWordPuzzleEventForDate,
  getActiveDateKeys,
  getPetBuild,
  wordPuzzleStreak,
  isSameDay,
  statValue,
  toDateKey,
  MOOD_WORD,
  type PetForm,
  coinsOf,
  tParts,
} from '@vitto/core';
import { ActivityCalendar } from '../components/ActivityCalendar';
import { EvolutionCard } from '../components/EvolutionCard';
import { FitText } from '../components/FitText';
import { SpriteFrame } from '../components/SpriteFrame';
import { StatBar } from '../components/StatBar';
import { sheetForPet, portraitFrame } from '../components/petSprites';
import { Kicker } from '../components/ui';
import { colors, fonts, layout, text, themedStyles } from '../theme';
import { SETTINGS_MAX_WIDTH } from '../components/settingsKit';
import { formatLocale, t, tn, tx, wordPuzzleAvailable } from '../i18n';

interface Props {
  /**
   * Already projected forward to now by App. This screen must NOT decay it again:
   * `applyTimeDecay` leaves `lastEventAt` alone, so a second pass would subtract
   * the same elapsed window twice.
   */
  pet: PetState;
  events: HealthEvent[];
  onClose: () => void;
  /** Opens the shareable card. Absent where there is nothing to share it with. */
  onShare?: () => void;
  /** Wears another form: the base look, or any evolution already earned. */
  onChooseForm?: (form: PetForm) => void;
  /** Today's word puzzle has guesses in it but is not finished. */
  wordPuzzleStarted?: boolean;
}

const HOME_INDICATOR_INSET = Platform.OS === 'ios' ? 24 : 12;

/** One colour per group, so a bar's tint says which part of the pet it belongs to. */
const GROUP_COLOR = (): Record<PetStatGroup, string> => ({
  condition: colors.coral,
  body: colors.mintDeep,
  mind: colors.lilacDeep,
});

const CARE_LABEL = [
  ['MEAL', t('Meals')],
  ['WORKOUT', t('Workouts')],
  ['STEP_ACTIVITY', t('Step days')],
  ['BRAIN_TRAINING', t('Mind sessions')],
] as const;

/**
 * The per-day pull on the needs-based stats, read straight off the engine's own
 * table. Hand-copying these numbers is how the copy drifts from the behaviour.
 * Health is deliberately absent — it is derived, not a rate.
 */
const DECAY_RATES = {
  vitality: DECAY_PER_DAY.energy,
  energy: DECAY_PER_DAY.charge,
  happiness: DECAY_PER_DAY.happiness,
  mind: DECAY_PER_DAY.mind,
};

/**
 * How long one "day" of decline actually lasts, in words. Derived rather than
 * written down, so the banner below cannot claim a rate the engine is not running.
 */
const DECAY_PERIOD_LABEL = (() => {
  const seconds = DECAY_PERIOD_MS / 1000;
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = seconds / 60;
  if (minutes < 60) return minutes === 1 ? 'minute' : `${minutes} minutes`;
  const hours = minutes / 60;
  return hours === 1 ? 'hour' : `${hours} hours`;
})();

function Card({
  title,
  hint,
  onInfo,
  children,
}: {
  title: string;
  hint?: string;
  /** Opens the card's explanations on a page of their own, so the card can stay just bars. */
  onInfo?: () => void;
  children: ReactNode;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Kicker>{title}</Kicker>
        {onInfo ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('About {title}', { title })}
            onPress={onInfo}
            hitSlop={10}
            style={({ pressed }) => [styles.infoButton, pressed && styles.sharePressed]}
          >
            <Text style={styles.infoMark}>i</Text>
          </Pressable>
        ) : null}
      </View>
      {hint ? <Text style={styles.cardHint}>{hint}</Text> : null}
      <View style={styles.cardBody}>{children}</View>
    </View>
  );
}

/** What each stat card's info page says above its stats, and under them. */
const GROUP_INFO = (petName: string): Record<PetStatGroup, { title: string; intro: string; outro?: string }> => ({
  condition: {
    title: t('Condition'),
    intro: t('How {pet} is doing right now. Hunger, vitality, energy, happiness and mind fade on their own; everything else only ever climbs.', { pet: petName }),
    outro: t(
      'Vitality −{vitality} · Energy −{energy} · Happiness −{happiness} · Mind −{mind}, every day without care. Hunger follows what you ate in the last 24 hours instead. Health has no timer of its own. Meals move it by what was on the plate, and beyond that it climbs while hunger, vitality and happiness are all comfortable and drains for each one you let bottom out.',
      DECAY_RATES,
    ),
  },
  body: { title: t('Body'), intro: t('Built up through training, and it stays built.') },
  mind: { title: t('Mind'), intro: t('How sharp {pet} is. It fades a little each day without a game.', { pet: petName }) },
});

/** One card's explanations, on their own page: the card itself only shows the bars. */
function StatInfoPage({ group, petName, onBack }: { group: PetStatGroup; petName: string; onBack: () => void }) {
  const info = GROUP_INFO(petName)[group];
  return (
    <View style={layout.screen}>
      <View style={styles.topbar}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('Back to stats')} onPress={onBack} hitSlop={8} style={styles.back}>
          <Text style={styles.backMark}>‹</Text>
          <Text style={styles.backLabel}>{t('Stats')}</Text>
        </Pressable>
        <Text style={styles.topTitle}>{info.title}</Text>
        <View style={styles.back} />
      </View>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 40 + HOME_INDICATOR_INSET }]} testID={`stat-info-${group}`}>
        <Text style={styles.infoIntro}>{info.intro}</Text>
        <View style={styles.card}>
          {PET_STAT_DESCRIPTORS.filter((descriptor) => descriptor.group === group).map((descriptor, index) => (
            <View key={descriptor.key} style={[styles.infoRow, index > 0 && styles.infoRowRule]}>
              <Text style={styles.infoName}>{descriptor.label}</Text>
              <Text style={styles.infoBody}>{descriptor.hint}</Text>
            </View>
          ))}
        </View>
        {info.outro ? <Text style={styles.infoOutro}>{info.outro}</Text> : null}
      </ScrollView>
    </View>
  );
}

/**
 * Which brain sessions count toward a given day. The timed games are stamped the
 * moment they finish, so their completion time is their day. WordPuzzle fixes its day
 * when the board opens, so it is keyed on `puzzleDate` instead — a puzzle carried
 * past midnight still belongs to the day it was set for.
 */
const mindEventsForDay = (
  events: HealthEvent[],
  day: Date,
): HealthEvent<BrainTrainingMetadata>[] => {
  const dayKey = toDateKey(day);
  return events.filter((event): event is HealthEvent<BrainTrainingMetadata> => {
    if (event.type !== 'BRAIN_TRAINING') return false;
    const { puzzleDate } = event.metadata as BrainTrainingMetadata;
    return puzzleDate ? puzzleDate === dayKey : isSameDay(event.occurredAt, day);
  });
};

/**
 * One stat tile. A single long word ("Balanced") used to break mid-word in the
 * narrow tile — "Balance / d" — so a value that is one word longer than the
 * numerals steps down a size and is pinned to one line, and FitText shrinks
 * anything still too wide. Web does not measure text, which is why the step
 * down is chosen here rather than left to the renderer.
 */
function Fact({ label, value }: { label: string; value: string }) {
  const size = value.length <= 4 ? null : value.length <= 6 ? styles.factValueLong : styles.factValueLonger;
  return (
    <View style={styles.fact}>
      <FitText style={[styles.factValue, size]}>{value}</FitText>
      <Text style={styles.factLabel}>{label}</Text>
    </View>
  );
}

const FEELING_TINT = (): Record<PetState['mood'], { backgroundColor: string; borderColor: string }> => ({
  bright: { backgroundColor: colors.mint, borderColor: colors.mintDeep },
  content: { backgroundColor: colors.sageSoft, borderColor: colors.sage },
  sleepy: { backgroundColor: colors.lilac, borderColor: colors.lilacDeep },
  sluggish: { backgroundColor: colors.sageSoft, borderColor: colors.inkSoft },
  hungry: { backgroundColor: colors.coralWash, borderColor: colors.coral },
});
const FEELING_INK = (): Record<PetState['mood'], string> => ({
  bright: colors.mintDeep,
  content: colors.inkSoft,
  sleepy: colors.lilacDeep,
  sluggish: colors.inkSoft,
  hungry: colors.coralDeep,
});

const lastCaredFor = (days: number, date: string): string =>
  days === 0
    ? t('Last cared for today · {date}', { date })
    : days === 1
      ? t('Last cared for yesterday · {date}', { date })
      : t('Last cared for {days} days ago · {date}', { days, date });

const describeMood = (pet: PetState): string => {
  if (pet.mood === 'hungry') return t('The hunger bar is under {threshold}. A real meal will sort it.', { threshold: HUNGRY_NUTRITION_THRESHOLD });
  if (pet.mood === 'sleepy') return t('Energy is under {threshold}. Sleep or a good meal will sort it.', { threshold: SLEEPY_ENERGY_THRESHOLD });
  if (pet.mood === 'sluggish') return t('Vitality is under {threshold}. A walk or a workout will sort it.', { threshold: SLUGGISH_VITALITY_THRESHOLD });
  if (pet.mood === 'bright') return t('Vitality and happiness are both 65 or more.');
  return t('Fed and lively, not quite at 65 vitality and happiness together yet.');
};

export function PetStatsScreen({ pet, events, onClose, onShare, onChooseForm, wordPuzzleStarted = false }: Props) {
  const now = new Date();
  const sheet = sheetForPet(pet);
  const streaks = calculateQualifyingStreaks(events, now);
  const last7 = careCountsByType(events, 7, now);
  const last30 = careCountsByType(events, 30, now);

  const todaysMind = mindEventsForDay(events, now);
  const bestMindScore = todaysMind.reduce((best, event) => Math.max(best, event.metadata.score), 0);

  const todaysWordPuzzle = findWordPuzzleEventForDate(events, toDateKey(now));
  const wordPuzzleDays = wordPuzzleStreak(events, now);

  const lastEventAt = pet.lastEventAt ? new Date(pet.lastEventAt) : null;
  const daysSinceCare = lastEventAt
    ? Math.max(0, Math.floor((now.getTime() - lastEventAt.getTime()) / 86400000))
    : null;

  const [info, setInfo] = useState<PetStatGroup | null>(null);

  const groupOf = (group: PetStatGroup) =>
    PET_STAT_DESCRIPTORS.filter((descriptor) => descriptor.group === group);

  const renderGroup = (group: PetStatGroup) =>
    groupOf(group).map((descriptor) => (
      <StatBar
        key={descriptor.key}
        label={descriptor.label}
        value={statValue(pet, descriptor.key)}
        color={GROUP_COLOR()[group]}
      />
    ));

  if (info) return <StatInfoPage group={info} petName={pet.name} onBack={() => setInfo(null)} />;

  return (
    <View style={layout.screen}>
      <View style={styles.topbar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Back to your pet')}
          onPress={onClose}
          hitSlop={8}
          style={styles.back}
        >
          <Text style={styles.backMark}>‹</Text>
          <Text style={styles.backLabel}>{t('Pet')}</Text>
        </Pressable>
        <Text style={styles.topTitle}>{t('Stats')}</Text>
        {onShare ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Share {pet}', { pet: pet.name })}
            onPress={onShare}
            hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}
            style={({ pressed }) => [styles.back, styles.shareButton, pressed && styles.sharePressed]}
          >
            <Text style={styles.shareLabel}>{t('Share')}</Text>
          </Pressable>
        ) : (
          <View style={styles.back} />
        )}
      </View>

      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: 40 + HOME_INDICATOR_INSET }]}>
        {/* Only shows when EXPO_PUBLIC_DECAY_FAST is set. Production cadence is the
            default now, so a normal build never renders this — but a QA build on
            the compressed clock must be impossible to mistake for the real one. */}
        {IS_TEST_DECAY_PERIOD ? (
          <View style={styles.testBanner}>
            <Text style={styles.testBannerTitle}>
              TEST MODE — one day of decline per {DECAY_PERIOD_LABEL}
            </Text>
            <Text style={styles.testBannerBody}>
              Decline is running on the compressed QA clock. Unset EXPO_PUBLIC_DECAY_FAST
              (or set it to 0) and rebuild for real one-day-per-day cadence.
            </Text>
          </View>
        ) : null}

        <View style={styles.identity}>
          <View style={styles.portrait}>
            <SpriteFrame sheet={sheet} frame={portraitFrame(sheet)} size={96} />
          </View>
          <View style={styles.identityText}>
            <Kicker>{t(PET_BUILD_LABEL[getPetBuild(pet)]).toUpperCase()}</Kicker>
            {/* Beside a 96pt portrait an 18-letter name at 38pt broke mid-word
                on a 320-375pt phone: it shrinks first, onto two lines at most. */}
            <FitText style={styles.petName} lines={2} minScale={0.5}>
              {pet.name}
            </FitText>
            {/* The breed is the animal. `pet.species` predates the breed picker and was
                defaulted for every pet, which is how a bunny read as "Bunny · Cat". */}
            <Text style={styles.identityMeta}>{`${sheet.label} · ${t('Day {day} together', { day: daysWithPet(pet, now) })}`}</Text>
            {/* How they are doing, beside the face it belongs to and before any
                number: it is the one thing a person opens this screen to know. */}
            <View style={[styles.feeling, FEELING_TINT()[pet.mood]]} accessibilityRole="summary">
              <View style={[styles.feelingDot, { backgroundColor: FEELING_INK()[pet.mood] }]} />
              {/* Two pieces, so a long name is what gives way ("Sir Wigglesw… is
                  hungry"), never the mood: one line ended "Biscuit is doing f…"
                  on a 375pt phone. One sentence all the same: the name sits
                  wherever the translation puts it. */}
              <View style={styles.feelingWords}>
                {tParts('{pet} is {mood}', { mood: MOOD_WORD[pet.mood] }).map((part, index) =>
                  'slot' in part ? (
                    <Text key={index} style={[styles.feelingText, styles.feelingName, { color: FEELING_INK()[pet.mood] }]} numberOfLines={1}>
                      {pet.name}
                    </Text>
                  ) : (
                    <Text key={index} style={[styles.feelingText, styles.feelingMood, index === 0 && styles.feelingLead, { color: FEELING_INK()[pet.mood] }]} numberOfLines={1}>
                      {part.text.trim()}
                    </Text>
                  ),
                )}
              </View>
            </View>
            <Text style={styles.feelingWhy}>{describeMood(pet)}</Text>
          </View>
        </View>

        <Card title={t('Level & XP')}>
          <View style={styles.facts}>
            <Fact label={t('level')} value={String(pet.level)} />
            <Fact label={t('XP this level')} value={`${pet.xp}/100`} />
            <Fact label={t('build')} value={t(PET_BUILD_LABEL[getPetBuild(pet)])} />
          </View>
          <StatBar label={t('XP')} value={pet.xp} color={colors.coral} />
          <View style={styles.coinsRow} testID="coins">
            <Text style={styles.coinsValue}>{tn(coinsOf(pet), '{count} coin', '{count} coins')}</Text>
          </View>
        </Card>

        <EvolutionCard pet={pet} onChooseForm={onChooseForm} />

        <Card title={t('Condition')} onInfo={() => setInfo('condition')}>
          {renderGroup('condition')}
        </Card>

        <Card title={t('Body')} onInfo={() => setInfo('body')}>
          {renderGroup('body')}
        </Card>

        <Card title={t('Mind')} onInfo={() => setInfo('mind')}>
          {renderGroup('mind')}
          <View style={styles.moodRow}>
            <Text style={styles.moodValue}>
              {t("Today's best mind score: {score}", { score: bestMindScore || '—' })}
            </Text>
          </View>
          {/* Only where the puzzle is offered (see wordPuzzleAvailable). */}
          {wordPuzzleAvailable() ? (
          <View style={styles.moodRow}>
            <Text style={styles.moodValue}>
              {todaysWordPuzzle
                ? t("Today's word puzzle: {score}", { score: todaysWordPuzzle.metadata.score })
                : wordPuzzleStarted
                  ? t("Today's word puzzle: in progress")
                  : t("Today's word puzzle: not played yet")}
            </Text>
            {todaysWordPuzzle ? (
              <Text style={styles.moodHint}>
                {todaysWordPuzzle.metadata.correct > 0
                  ? t('Solved in {guesses} guesses.', { guesses: todaysWordPuzzle.metadata.roundOutcomes?.[0]?.guessesUsed ?? '?' })
                  : t('Not solved today.')}
              </Text>
            ) : null}
            <View style={styles.facts}>
              <Fact label={t('word puzzle streak')} value={String(wordPuzzleDays.currentStreak)} />
              <Fact label={tx('the longest streak of days', 'longest run')} value={String(wordPuzzleDays.longestStreak)} />
            </View>
          </View>
          ) : null}
        </Card>

        <Card title={t('Consistency')}>
          <View style={styles.facts}>
            <Fact label={t('day streak')} value={String(streaks.currentStreak)} />
            <Fact label={tx('the longest streak of days', 'longest run')} value={String(streaks.longestStreak)} />
            <Fact label={t('streak freezes')} value={String(streaks.freezes)} />
            <Fact label={t('logs')} value={String(careMomentCount(events))} />
          </View>
          <ActivityCalendar activeDateKeys={getActiveDateKeys(events)} frozenDateKeys={streaks.frozenDateKeys} />
        </Card>

        <Card title={t('Care breakdown')}>
          <View style={styles.tableHead}>
            <Text style={[styles.tableLabel, styles.tableLabelHead]}>{tx('column heading: the kind of care', 'Type')}</Text>
            <Text style={styles.tableCount}>{t('7d')}</Text>
            <Text style={styles.tableCount}>{t('30d')}</Text>
          </View>
          {CARE_LABEL.map(([type, label]) => (
            <View key={type} style={styles.tableRow}>
              <Text style={styles.tableLabel}>{label}</Text>
              <Text style={styles.tableValue}>{last7[type]}</Text>
              <Text style={styles.tableValue}>{last30[type]}</Text>
            </View>
          ))}
          <Text style={styles.lastCare}>
            {lastEventAt
              ? lastCaredFor(daysSinceCare ?? 0, lastEventAt.toLocaleString(formatLocale(), { dateStyle: 'medium', timeStyle: 'short' }))
              : t('{pet} has not been cared for yet.', { pet: pet.name })}
          </Text>
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = themedStyles(() => ({
  coinsRow: { marginTop: 12, gap: 2 },
  coinsValue: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 15, color: colors.yellowDeep },
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingTop: 62,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.hairline,
  },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, minWidth: 64 },
  backMark: { fontFamily: fonts.ui, fontSize: 34, lineHeight: 36, marginTop: -4, color: colors.coral },
  backLabel: { fontFamily: fonts.ui, fontSize: 17, color: colors.coral },
  topTitle: { ...text.heading, fontSize: 21 },
  // One readable column on a tablet, as Settings has; no change on a phone.
  body: { padding: 16, gap: 14, width: '100%', maxWidth: SETTINGS_MAX_WIDTH, alignSelf: 'center' },
  identity: { flexDirection: 'row', alignItems: 'flex-start', gap: 16, paddingHorizontal: 2, paddingTop: 6 },
  portrait: {
    width: 96,
    height: 96,
    borderRadius: 12,
    backgroundColor: colors.sageSoft,
    overflow: 'hidden',
  },
  identityText: { flex: 1, minWidth: 0 },
  petName: { ...text.title, marginTop: 6 },
  identityMeta: { fontFamily: fonts.ui, fontSize: 12, color: colors.muted, marginTop: 5 },
  card: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.hairline,
    borderRadius: 12,
    padding: 18,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  infoButton: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoMark: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 13, color: colors.muted, marginTop: -1 },
  infoIntro: { fontFamily: fonts.ui, fontSize: 17, lineHeight: 25, color: colors.muted, marginBottom: 14 },
  infoRow: { paddingVertical: 12 },
  infoRowRule: { borderTopWidth: 1, borderTopColor: colors.hairline },
  infoName: { ...text.heading, fontSize: 20 },
  infoBody: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 23, color: colors.muted, marginTop: 4 },
  infoOutro: { fontFamily: fonts.ui, fontSize: 15, lineHeight: 23, color: colors.muted, marginTop: 14 },
  cardHint: { fontFamily: fonts.ui, fontSize: 13, color: colors.faint, marginTop: 6, lineHeight: 18 },
  cardBody: { marginTop: 4 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  fact: {
    flexGrow: 1,
    flexBasis: '28%',
    minWidth: 0,
    backgroundColor: colors.cardSoft,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  factValue: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 22, color: colors.ink },
  factValueLong: { fontFamily: fonts.ui, fontSize: 18 },
  factValueLonger: { fontFamily: fonts.ui, fontSize: 15 },
  factLabel: { fontFamily: fonts.ui, fontSize: 11, color: colors.faint, marginTop: 3 },
  // A pill, not a card: it hugs its words and sits under the name like a status.
  feeling: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 10,
    paddingHorizontal: 13,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  feelingDot: { width: 8, height: 8, borderRadius: 12, flexShrink: 0 },
  feelingWords: { flexDirection: 'row', flexShrink: 1, minWidth: 0 },
  feelingName: { flexShrink: 1 },
  // A leading space in its own block is dropped on the web, so the gap is a margin.
  feelingMood: { flexShrink: 0, marginLeft: 5 },
  feelingLead: { marginLeft: 0, marginRight: 5 },
  feelingText: { fontFamily: fonts.ui, fontSize: 17, fontWeight: '500', letterSpacing: 0 },
  feelingWhy: { fontFamily: fonts.ui, fontSize: 12, color: colors.muted, marginTop: 7, lineHeight: 17 },
  shareButton: { justifyContent: 'flex-end' },
  sharePressed: { opacity: 0.6 },
  // Matches the back label opposite it: the two nav-bar buttons read as a pair.
  shareLabel: { fontFamily: fonts.ui, fontSize: 17, color: colors.coral },
  moodRow: { marginTop: 18 },
  moodValue: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 15, color: colors.ink },
  moodHint: { fontFamily: fonts.ui, fontSize: 13, color: colors.muted, marginTop: 5, lineHeight: 20 },
  tableHead: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.hairline,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  tableLabel: { fontFamily: fonts.ui, flex: 1, fontSize: 13, color: colors.ink },
  tableLabelHead: { fontFamily: fonts.ui, fontSize: 11, color: colors.faint, letterSpacing: 0 },
  tableCount: {
    width: 46,
    textAlign: 'right',
    fontFamily: fonts.ui,
    fontSize: 11,
    color: colors.faint,
    letterSpacing: 0,
  },
  tableValue: {
    width: 46,
    textAlign: 'right',
    fontFamily: fonts.ui,
    fontSize: 13,
    color: colors.ink,
  },
  lastCare: { fontFamily: fonts.ui, fontSize: 12, color: colors.muted, marginTop: 14, lineHeight: 19 },
  testBanner: {
    backgroundColor: colors.coral,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  testBannerTitle: {
    fontFamily: fonts.ui, fontWeight: '600',
    fontSize: 13,
    letterSpacing: 0,
    color: colors.card,
    
  },
  testBannerBody: { fontFamily: fonts.ui, fontSize: 13, color: colors.card, marginTop: 6, lineHeight: 18 },
}));
