import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, Platform, Pressable, ScrollView, Switch, Text, View, useWindowDimensions } from 'react-native';
import { companion as ai } from '@vitto/core';
import {
  billingService,
  LEGAL_LINKS,
  PLUS_PLANS,
  TRIAL_DAYS,
  TRIAL_REMINDER_DAY,
  type PlusPlan,
  type PlusStatus,
} from '../services/billingService';
import { cancelTrialReminder, scheduleTrialReminder } from '../services/pushService';
import { CloseButton, PrimaryButton, TextButton, Mark } from './ui';
import { FitText } from './FitText';
import { colors, fonts, text, themedStyles } from '../theme';
import { formatLocale, petSpeechAvailable, t, tx } from '../i18n';

/**
 * What opened the paywall: someone reaching for a Plus feature. The page leads
 * with that feature, because it is the one they wanted a second ago; with no
 * reason (Settings), it leads with Plus as a whole.
 */
export type PlusReason = 'photo' | 'chat' | 'personality' | 'lifts' | 'insights';

const REASON_PITCH: Record<PlusReason, () => { title: string; body: string }> = {
  photo: () => ({
    title: t('Log meals with a photo'),
    body: t('Snap your plate and Vitto works out the calories and macros.'),
  }),
  chat: () => ({
    title: t('Keep the conversation going'),
    body: t('{plus} messages a day instead of {free}, and your pet remembers what you tell it.', {
      plus: ai.TIER_LIMITS.plus.messagesPerDay,
      free: ai.TIER_LIMITS.free.messagesPerDay,
    }),
  }),
  personality: () => ({
    title: t('Choose who your pet is'),
    body: t('Pick a personality, or write them a whole character of your own.'),
  }),
  lifts: () => ({
    title: t('Watch your lifts climb'),
    body: t('Your estimated max for every lift, over time.'),
  }),
  insights: () => ({
    title: t('Let your pet spot the patterns'),
    body: t('What your logs say about your week, noticed for you.'),
  }),
};

interface Props {
  /** The dev account is Plus whatever the store says; the paywall says so instead of selling it. */
  isDevAccount?: boolean;
  /** The feature that opened it, shown first. */
  reason?: PlusReason;
  /** Called with the new tier after a purchase, restore or cancel, so the app unlocks at once. */
  onTierChange: (tier: 'free' | 'plus') => void;
  /** The close (X). In onboarding this is "not now". */
  onClose: () => void;
  /** After a successful purchase, e.g. to move onboarding on. */
  onPurchased?: () => void;
  /**
   * In onboarding the close becomes a labelled "Skip", and a "Continue with
   * Free" button sits under the purchase button: skipping has to be as easy to
   * see as buying, or the step reads as a wall.
   */
  skippable?: boolean;
}

/**
 * Free next to Plus, feature by feature. The numbers are read off the real
 * limits so the table cannot promise what the server does not enforce. Says
 * "your pet", never a name: onboarding shows this before the pet has one.
 */
const COMPARISON: { feature: string; detail: string; free: string; plus: string }[] = [
  {
    feature: t('Photo meal tracking'),
    detail: t('Snap a plate, get the macros'),
    free: '—',
    plus: t('Included'),
  },
  {
    feature: t('Personality'),
    detail: t('Pick or write their character'),
    free: tx('the standard personality or voice, in the Free and Plus comparison', 'Default'),
    plus: tx('a personality you choose yourself, in the Free and Plus comparison', 'Yours'),
  },
  {
    feature: tx('talking with your pet, as the name of a feature', 'Chat'),
    detail: t('Messages to your pet'),
    // Both as numbers, read off the real caps: "5 a day" against "50 a day"
    // says how much more at a glance, and follows the caps if they change.
    free: t('{count} a day', { count: ai.TIER_LIMITS.free.messagesPerDay }),
    plus: t('{count} a day', { count: ai.TIER_LIMITS.plus.messagesPerDay }),
  },
  {
    feature: tx('the pet remembering what you tell it, as the name of a feature', 'Memory'),
    detail: t('Remembers what you tell it'),
    free: '—',
    plus: t('Included'),
  },
  {
    feature: t('Lift progress'),
    detail: t('Your estimated max over time'),
    free: '—',
    plus: t('Included'),
  },
  {
    feature: t('AI insights'),
    detail: t('Patterns your pet notices'),
    free: '—',
    plus: t('Included'),
  },
  // The spoken voice is English only: where the pet does not speak, the table does not offer it.
  ...(petSpeechAvailable()
    ? [
        {
          feature: t('Talks out loud'),
          detail: t('Hear your pet say its lines'),
          free: '—',
          plus: t('Included'),
        },
      ]
    : []),
  {
    feature: tx('how the pet words its replies, not sound', 'Voice'),
    detail: t('Their personality in every reply'),
    free: tx('the standard personality or voice, in the Free and Plus comparison', 'Default'),
    plus: t('In character'),
  },
  {
    feature: t('Check-ins'),
    detail: t('Your pet reaches out first'),
    free: t('{count} a day', { count: ai.TIER_LIMITS.free.proactivePerDay }),
    plus: t('{count} a day', { count: ai.TIER_LIMITS.plus.proactivePerDay }),
  },
];

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString(formatLocale(), { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * The Vitto Plus paywall, laid out the way paywalls that convert are:
 *
 *   * what you get, as a short checked list;
 *   * a free-trial toggle, on by default: a week of Plus is long enough to
 *     feel photo meals, the pet's voice and more chat;
 *   * Yearly preselected with its saving and its monthly price, beside a
 *     Monthly plan that makes the saving concrete;
 *   * a trial timeline -- today, the reminder two days before the end, then
 *     the charge (day 5 and day 7 for the week-long trial) --
 *     because knowing they will be reminded is what makes people start one;
 *   * the price and "cancel anytime" right under the button, and Restore, as
 *     the App Store requires.
 *
 * TEST MODE: purchases go through the mock `billing` function and nothing is
 * charged; the screen says so under the button. The reminder is real: starting
 * a trial schedules it as a local notification.
 */
export function PlusPaywall({ isDevAccount, reason, onTierChange, onClose, onPurchased, skippable = false }: Props) {
  const [status, setStatus] = useState<PlusStatus | null>(null);
  const [plan, setPlan] = useState<PlusPlan>('yearly');
  const [trial, setTrial] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setStatus(await billingService.status());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Could not load Plus.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (work: () => Promise<PlusStatus>, after?: (next: PlusStatus) => Promise<void> | void) => {
    setBusy(true);
    setError(null);
    try {
      const next = await work();
      setStatus(next);
      onTierChange(next.tier);
      await after?.(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('That did not go through.'));
    } finally {
      setBusy(false);
    }
  };

  // Store mode sells at the App Store's own prices; test mode at the intended ones.
  const store = status?.mode === 'store';
  const sellable = status?.plans ?? PLUS_PLANS;
  // Store mode: the trial Apple will actually give this person (first-time
  // subscribers only), or none. Test mode: always on offer.
  const trialDays = store ? (status?.trialDays ?? null) : TRIAL_DAYS;
  const reminderDay = trialDays === null ? null : store ? Math.max(1, trialDays - 2) : TRIAL_REMINDER_DAY;
  const chosen = sellable.find((option) => option.value === plan) ?? sellable[0]!;
  const yearlyPrice = sellable.find((option) => option.value === 'yearly')?.price ?? '';
  // The trial is a Yearly offer: turning it on picks Yearly, other plans turn it
  // off. In store mode it is not a choice: Yearly comes with it when eligible.
  const trialOn = trialDays !== null && plan === 'yearly' && (store || trial);
  const choosePlan = (next: PlusPlan) => {
    setPlan(next);
    if (next !== 'yearly') setTrial(false);
  };
  const toggleTrial = (next: boolean) => {
    setTrial(next);
    if (next) setPlan('yearly');
  };

  const buy = () =>
    run(
      () => billingService.purchase(plan, trialOn),
      async (next) => {
        if (next.tier !== 'plus') return;
        if (trialOn && trialDays !== null && reminderDay !== null) await scheduleTrialReminder(reminderDay, trialDays);
        onPurchased?.();
      },
    );

  const isPlus = status?.tier === 'plus';
  // Yearly first: it is the plan the page is built to sell.
  const plans = [...sellable].sort((a, b) => (a.value === 'yearly' ? -1 : b.value === 'yearly' ? 1 : 0));

  return (
    // The bar stays put above the scroll: inside it, the close button rode up
    // under the status bar and onto the clock, where taps missed it.
    <View style={styles.page} testID="plus-paywall">
      <View style={styles.bar}>
        {skippable ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('Skip')} onPress={onClose} hitSlop={10} style={styles.skip}>
            <Text style={styles.skipLabel}>{t('Skip')}</Text>
          </Pressable>
        ) : (
          <CloseButton onPress={onClose} />
        )}
        {status?.enabled && !isPlus ? (
          <Pressable accessibilityRole="button" onPress={() => void run(billingService.restore)} hitSlop={10} disabled={busy}>
            <Text style={styles.restore}>{tx('bring back an earlier purchase', 'Restore')}</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.wrap}>
      <View style={styles.hero}>
        <Image source={APP_ICON} style={styles.icon} accessibilityIgnoresInvertColors />
        <Text style={styles.title}>Vitto Plus</Text>
        <Text style={styles.subtitle}>{t('Everything your pet can be.')}</Text>
      </View>

      {reason && !isPlus ? (
        <View style={styles.reason} testID={`plus-reason-${reason}`}>
          <Text style={styles.reasonTitle}>{REASON_PITCH[reason]().title}</Text>
          <Text style={styles.reasonBody}>{REASON_PITCH[reason]().body}</Text>
        </View>
      ) : null}

      <PlusComparison />
      <Text style={styles.stillFree}>{t('Logging, workouts and steps stay free.')}</Text>

      {!status && !error ? <ActivityIndicator color={colors.coral} style={styles.loading} /> : null}

      {isDevAccount ? <Text style={styles.note}>Dev account: Plus is always on here, whatever the store says.</Text> : null}

      {status && isPlus ? (
        <View style={styles.card}>
          <Text style={styles.statusLine} testID="plus-active">
            {status.expiresAt ? t('Plus is on until {date}.', { date: formatDate(status.expiresAt) }) : t('Plus is on for good.')}
          </Text>
          {status.enabled ? (
            <TextButton
              label={store ? t('Manage subscription') : 'Cancel Plus (test mode)'}
              tone="coral"
              onPress={() =>
                void run(billingService.cancel, (next) => (next.tier === 'free' ? cancelTrialReminder() : undefined))
              }
              disabled={busy}
            />
          ) : null}
        </View>
      ) : null}

      {status && !isPlus && !status.enabled ? <Text style={styles.note}>{t("Plus isn't available to buy yet.")}</Text> : null}

      {status && !isPlus && status.enabled ? (
        <>
          {trialDays !== null ? (
          <View style={[styles.card, styles.trialRow]}>
            <View style={styles.trialText}>
              <Text style={styles.trialTitle}>{t('{days}-day free trial', { days: trialDays })}</Text>
              <Text style={styles.trialSub}>{trialOn ? t('Try everything. Pay nothing today.') : t('Yearly plan only')}</Text>
            </View>
            {store ? null : (
            <Switch
              value={trialOn}
              onValueChange={toggleTrial}
              trackColor={{ true: colors.mintDeep, false: colors.hairline }}
              thumbColor="#ffffff"
              ios_backgroundColor={colors.hairline}
              // react-native-web colours the "on" thumb from this instead.
              {...({ activeThumbColor: '#ffffff' } as object)}
              accessibilityLabel={t('Free trial')}
              testID="trial-toggle"
            />
            )}
          </View>
          ) : null}

          {trialOn ? (
            <View style={styles.card} testID="trial-timeline">
              <Text style={styles.timelineTitle}>{t('How your trial works')}</Text>
              <View style={styles.timeline}>
                <View style={styles.timelineRail} />
                {[
                  { day: t('Today'), what: t('Full access, free'), tint: colors.mintDeep },
                  { day: t('Day {day}', { day: reminderDay! }), what: t('A reminder, if you allow it'), tint: colors.lilacDeep },
                  { day: t('Day {day}', { day: trialDays! }), what: t('{price} / year, cancel anytime', { price: yearlyPrice }), tint: colors.inkSoft },
                ].map((step) => (
                  <View key={step.day} style={styles.stop}>
                    <View style={[styles.stopDot, { backgroundColor: step.tint }]} />
                    <Text style={styles.stopDay}>{step.day}</Text>
                    <Text style={styles.stopWhat}>{step.what}</Text>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

        </>
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {skippable ? (
        <Pressable accessibilityRole="button" onPress={onClose} style={styles.continueFree} testID="continue-free">
          <Text style={styles.continueFreeLabel}>{t('Continue with Free')}</Text>
        </Pressable>
      ) : null}
      </ScrollView>

      {/* What is being bought, pinned under the scroll as onboarding's offer
          is: the plans, the button, the price in words and the links the App
          Store asks for, on screen together however long the list above. */}
      {status && !isPlus && status.enabled ? (
        <View style={styles.footer} testID="plus-footer">
          <View style={styles.plans}>
            {plans.map((option) => {
              const selected = option.value === plan;
              const perWord = option.value === 'yearly' ? t('per year') : t('per month');
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={t('{plan}, {price} {per}', { plan: option.label, price: option.price, per: option.per })}
                  onPress={() => choosePlan(option.value)}
                  style={[styles.plan, selected && styles.planOn]}
                >
                  {option.badge ? (
                    <View style={styles.planBadge}>
                      <Text style={styles.planBadgeText} numberOfLines={1}>
                        {option.badge}
                      </Text>
                    </View>
                  ) : null}
                  <View style={styles.planTop}>
                    <Text style={[styles.planLabel, selected && styles.planLabelOn]} numberOfLines={1}>
                      {option.label}
                    </Text>
                    <View style={[styles.radio, selected && styles.radioOn]}>
                      {selected ? <Mark kind="check" size={10} weight={2.2} color="#fff" /> : null}
                    </View>
                  </View>
                  {/* A store price can run long ("US$49.99"): it shrinks rather than wrap. */}
                  <FitText style={styles.planPrice}>{option.price}</FitText>
                  <Text style={styles.planPer}>{perWord}</Text>
                  <Text style={[styles.planNote, selected && styles.planNoteOn]}>{option.note ?? t('Billed monthly')}</Text>
                  {/* The trial is Yearly's alone: said on both cards, so picking Monthly never surprises. */}
                  {trialDays !== null ? (
                    <Text style={[styles.planTrial, option.value === 'yearly' && styles.planTrialOn]} numberOfLines={1}>
                      {option.value === 'yearly' ? t('{days} days free', { days: trialDays }) : t('No free trial')}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>

          <View style={styles.cta}>
            <PrimaryButton label={trialOn ? t('Start Free Trial') : t('Continue')} onPress={() => void buy()} busy={busy} disabled={busy} />
            <Text style={styles.terms} testID="plus-terms">{chosen.terms(trialOn)}</Text>
            {store ? null : (
              <Text style={styles.testMode} testID="plus-test-mode">
                Test mode: no real payment is taken. This unlocks Plus exactly as a purchase will.
              </Text>
            )}
            {/* The App Store requires both next to a subscription. */}
            <View style={styles.legal}>
              <Text style={styles.legalLink} accessibilityRole="link" onPress={() => void Linking.openURL(LEGAL_LINKS.terms)}>
                {t('Terms of Use')}
              </Text>
              {LEGAL_LINKS.privacy ? (
                <>
                  <Text style={styles.legalDot}>·</Text>
                  <Text
                    style={styles.legalLink}
                    accessibilityRole="link"
                    onPress={() => void Linking.openURL(LEGAL_LINKS.privacy!)}
                  >
                    {t('Privacy Policy')}
                  </Text>
                </>
              ) : null}
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * What Plus adds, Free against Plus, a row a feature. Shared by this paywall
 * and onboarding's offer, so the two never describe Plus differently.
 */
/**
 * `fill`: the rows share whatever height the table is given (up to
 * FILL_ROW_MAX each), for a page laid out to fill the screen whatever the
 * phone: tall rows on a Pro Max, the compact ones on an SE.
 */
/** How many rows the full table has; a page short on room can show fewer (`maxRows`). */
export const PLUS_COMPARISON_ROWS = COMPARISON.length;

export function PlusComparison({ compact = false, fill = false, maxRows }: { compact?: boolean; fill?: boolean; maxRows?: number }) {
  // The first rows are the ones that sell it (photos, personality, chat,
  // memory), so a short screen keeps those and drops from the end.
  const rows = maxRows === undefined ? COMPARISON : COMPARISON.slice(0, Math.max(1, maxRows));
  // Big text: rows as tall as their feature's lines, not held to FILL_ROW_MAX.
  const big = useWindowDimensions().fontScale > 1.2;
  return (
    <View style={[styles.table, fill && styles.tableFill]} testID="plus-comparison">
      <View style={styles.tableHead}>
        <View style={styles.featureCol} />
        <Text maxFontSizeMultiplier={TABLE_CELL_SCALE} style={[styles.headCell, styles.freeCol, compact && styles.headCompact]}>{tx('the plan without a subscription', 'Free')}</Text>
        <View style={[styles.plusCol, styles.plusHead, compact && styles.headCompact]}>
          <Text maxFontSizeMultiplier={TABLE_CELL_SCALE} style={styles.plusHeadLabel}>Plus</Text>
        </View>
      </View>
      {rows.map((row, index) => (
        <View key={row.feature} style={[styles.tableRow, fill && (big ? styles.tableRowFillBig : styles.tableRowFill)]}>
          <View style={[styles.featureCol, compact && styles.featureColCompact, index > 0 && styles.rowRule]}>
            {/* Wraps rather than ends in "…", and shrinks rather than break a word ("Personalit / y" at the largest text sizes). */}
            <FitText maxFontSizeMultiplier={2} style={[styles.feature, compact && styles.featureCompact]} accessibilityHint={row.detail} lines={3}>
              {row.feature}
            </FitText>
          </View>
          <View style={[styles.freeCol, styles.valueCell, index > 0 && styles.rowRule]}>
            <FitText maxFontSizeMultiplier={TABLE_CELL_SCALE} style={[styles.freeValue, compact && styles.valueCompact]} minScale={0.85}>{row.free}</FitText>
          </View>
          <View style={[styles.plusCol, styles.valueCell, styles.plusCell, index === rows.length - 1 && styles.plusCellLast]}>
            {/* Fitted, never broken: "✓ In character" split over two lines in a 67pt cell at 320pt. */}
            <FitText maxFontSizeMultiplier={TABLE_CELL_SCALE} style={[styles.plusValue, compact && styles.valueCompact]} minScale={0.85}>{`✓ ${row.plus}`}</FitText>
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * The Free and Plus columns are narrow and fixed: their headings and values
 * grow with the phone's text only this far, or "Free" and "Plus" broke in two
 * ("FR / EE") at the largest sizes. The feature names grow further and wrap.
 */
const TABLE_CELL_SCALE = 1.3;

/** The tallest a row grows to in a filling table: past this it reads as gaps, not a list. */
const FILL_ROW_MAX = 64;

/** Bottom padding that clears the iPhone home indicator. */
export const PAYWALL_BOTTOM_INSET = Platform.OS === 'ios' ? 24 : 12;

const APP_ICON = require('../../assets/icon.png');

const styles = themedStyles(() => ({
  page: { flex: 1 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 62,
    paddingBottom: 10,
  },
  scroll: { flex: 1 },
  wrap: { gap: 14, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 24 },
  skip: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  skipLabel: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 15, color: colors.inkSoft },
  restore: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 15, color: colors.coral },
  legal: { flexDirection: 'row', justifyContent: 'center', gap: 8 },
  legalLink: { fontFamily: fonts.ui, fontSize: 13, color: colors.muted, textDecorationLine: 'underline' },
  legalDot: { fontFamily: fonts.ui, fontSize: 13, color: colors.faint },

  hero: { alignItems: 'center', paddingTop: 4, paddingBottom: 2 },
  icon: {
    width: 56,
    height: 56,
    borderRadius: 12,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.hairline,
  },
  title: { ...text.display, fontSize: 34, textAlign: 'center' },
  subtitle: { ...text.body, fontSize: 17, color: colors.muted, textAlign: 'center', marginTop: 2 },
  // What they reached for, first: a card the eye lands on before the table.
  reason: { marginTop: 16, padding: 16, borderRadius: 16, backgroundColor: colors.selectedFill, gap: 4 },
  reasonTitle: { ...text.body, fontWeight: '600', fontSize: 19, color: colors.ink, textAlign: 'center' },
  reasonBody: { ...text.body, fontSize: 15, color: colors.inkSoft, textAlign: 'center' },

  table: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.hairline,
    overflow: 'hidden',
  },
  tableHead: { flexDirection: 'row', alignItems: 'stretch' },
  headCell: {
    fontFamily: fonts.ui,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.faint,
    textAlign: 'center',
    paddingTop: 12,
    paddingBottom: 6,
    // The value cells' side padding (valueCell), so these columns are the same width as theirs.
    paddingHorizontal: 4,
  },
  plusHead: {
    backgroundColor: colors.mint,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingTop: 12,
    paddingBottom: 6,
  },
  plusHeadLabel: {
    fontFamily: fonts.ui, fontWeight: '600',
    fontSize: 12,
    
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.mintDeep,
  },
  tableRow: { flexDirection: 'row', alignItems: 'stretch' },
  tableFill: { flexGrow: 1 },
  tableRowFill: { flexGrow: 1, maxHeight: FILL_ROW_MAX },
  tableRowFillBig: { flexGrow: 1 },
  rowRule: { borderTopWidth: 1, borderTopColor: colors.hairline },
  // The feature column is the one that may wrap; the value columns hold a word or two each.
  featureCol: { flex: 1.6, paddingVertical: 9, paddingLeft: 14, paddingRight: 6, justifyContent: 'center' },
  freeCol: { flex: 0.9 },
  // Onboarding's offer: the same table, short enough to leave room under it.
  headCompact: { paddingTop: 7, paddingBottom: 4 },
  featureColCompact: { paddingVertical: 7 },
  featureCompact: { fontSize: 14 },
  valueCompact: { fontSize: 12 },
  plusCol: { flex: 1.2 },
  valueCell: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  plusCell: { backgroundColor: colors.mint },
  plusCellLast: { paddingBottom: 2 },
  feature: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 15, color: colors.ink },
  freeValue: { fontFamily: fonts.ui, fontSize: 13, color: colors.faint, textAlign: 'center' },
  plusValue: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 13, color: colors.mintDeep, textAlign: 'center' },
  stillFree: { fontFamily: fonts.ui, fontSize: 13, color: colors.muted, textAlign: 'center', marginTop: -4 },

  loading: { marginVertical: 12 },
  note: { ...text.body, color: colors.muted, lineHeight: 19, textAlign: 'center' },
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.hairline,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  statusLine: { ...text.body, color: colors.ink },

  plans: { flexDirection: 'row', gap: 10, paddingTop: 8 },
  footer: {
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: PAYWALL_BOTTOM_INSET,
    borderTopWidth: 1,
    borderTopColor: colors.hairline,
    backgroundColor: colors.paper,
  },
  planTrial: { fontFamily: fonts.ui, fontSize: 12, color: colors.faint, marginTop: 2 },
  planTrialOn: { fontWeight: '600', color: colors.mintDeep },
  plan: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.hairline,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
  },
  planOn: { borderColor: colors.mintDeep, borderWidth: 1, backgroundColor: colors.mint },
  planBadge: {
    position: 'absolute',
    top: -11,
    alignSelf: 'center',
    backgroundColor: colors.mintDeep,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  planBadgeText: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 12, letterSpacing: 0, color: '#fff' },
  planTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  planLabel: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 17, color: colors.inkSoft, flexShrink: 1 },
  planLabelOn: { color: colors.ink },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { backgroundColor: colors.mintDeep, borderColor: colors.mintDeep },
  radioTick: { fontFamily: fonts.ui, fontWeight: '600', color: '#fff', fontSize: 12, },
  planPrice: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 28, color: colors.ink, letterSpacing: 0 },
  planPer: { fontFamily: fonts.ui, fontSize: 13, color: colors.muted, marginTop: -2 },
  planNote: { fontFamily: fonts.ui, fontSize: 13, color: colors.faint, marginTop: 4 },
  planNoteOn: { color: colors.mintDeep, fontWeight: '600' },

  trialRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  trialText: { flex: 1 },
  trialTitle: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 17, color: colors.ink },
  trialSub: { fontFamily: fonts.ui, fontSize: 13, color: colors.muted, marginTop: 1 },

  timelineTitle: {
    fontFamily: fonts.ui,
    fontSize: 12,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: colors.faint,
    marginBottom: 10,
  },
  timeline: { flexDirection: 'row' },
  timelineRail: {
    position: 'absolute',
    top: 5,
    left: '16%',
    right: '16%',
    height: 2,
    backgroundColor: colors.hairline,
  },
  stop: { flex: 1, alignItems: 'center', paddingHorizontal: 2 },
  stopDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 1, borderColor: colors.card, marginBottom: 6 },
  stopDay: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 13, color: colors.ink },
  stopWhat: { fontFamily: fonts.ui, fontSize: 12, color: colors.muted, textAlign: 'center', lineHeight: 16, marginTop: 2 },

  cta: { gap: 8, marginTop: 2 },
  terms: { fontFamily: fonts.ui, fontSize: 13, color: colors.inkSoft, textAlign: 'center' },
  testMode: { fontFamily: fonts.ui, fontSize: 12, color: colors.faint, lineHeight: 18, textAlign: 'center' },
  error: { ...text.error, textAlign: 'center' },
  continueFree: {
    paddingVertical: 13,
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  continueFreeLabel: { fontFamily: fonts.ui, fontWeight: '600', fontSize: 17, color: colors.inkSoft },
}));
