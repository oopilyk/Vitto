import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  Easing,
  Keyboard,
  Image,
  LayoutAnimation,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  measurementSystemOf,
  type MeasurementSystem,
  MATURE_PERSONALITY_AGE,
  PERSONA_MAX_LENGTH,
  PERSONALITY_PREVIEW,
  companion,
  isValidPersona,
  petPersonalityOptionsFor,
  STEP_GOAL_PRESETS,
  TRAINING_TYPE_OPTIONS,
  calculateMacroTargets,
  createPet,
  deriveEnergyGoal,
  deriveTrainingStyle,
  feetAndInchesToCm,
  hasCompletedQuestionnaire,
  INVITE_CODE_LENGTH,
  INVITE_CODE_LENGTHS,
  normalizeInviteCode,
  CARE_AREAS,
  type CareArea,
  normalizeUsername,
  usernameError,
  petSurvivalGuidance,
  suggestStepGoal,
  weeksUntil,
  type BodyProfile,
  type PetBreed,
  type PetPersonality,
  type TrainingType,
  isMinor,
  BODY_LIMITS,
  bodyProblem,
  hasBlockedTerm,
  BLOCKED_PERSONA_MESSAGE,
  BLOCKED_NAME_MESSAGE,
} from '@vitto/core';
import { companion as ai } from '@vitto/core';
import { FitText } from '../components/FitText';
import { PLUS_COMPARISON_ROWS, PlusComparison } from '../components/PlusPaywall';
import { PetAvatar } from '../components/PetAvatar';
import { PET_SHEETS, sheetByBreed, portraitFrame } from '../components/petSprites';
import { SpriteFrame } from '../components/SpriteFrame';
import { IDLE_ACTIVITY } from '../petWorld/toPetAvatarActivityProps';
import {
  billingService,
  LEGAL_LINKS,
  PLUS_PLANS,
  TRIAL_DAYS,
  TRIAL_REMINDER_DAY,
  type PlusPlan,
  type PlusStatus,
} from '../services/billingService';
import type { OnboardingProgress } from '../services/onboardingDraft';
import { scheduleTrialReminder } from '../services/pushService';
import { colors, getColorScheme, themedStyles, fonts } from '../theme';
import { ONB_FONT as FONT, ONB_TEXT_SCALE, ONB_TITLE_SCALE, OnbButton as FButton, OnbInput as FInput, onboardingPalette as palette } from '../components/onboardingKit';
import { formatLocale, isCjk, t, tn, tRich, tx } from '../i18n';
import { initialWindowMetrics } from 'react-native-safe-area-context';
import { useReducedMotion } from '../hooks/useReducedMotion';

interface Props {
  name: string;
  onNameChange: (value: string) => void;
  breed: PetBreed;
  onBreedChange: (breed: PetBreed) => void;
  /**
   * Whether they may choose a personality at all. Personalities are Plus; a
   * free pet is adopted in the default voice. Defaults to true.
   */
  canCustomise?: boolean;
  personality: PetPersonality;
  onPersonalityChange: (value: PetPersonality) => void;
  /** Their own notes on the character. Shown for "Your own", from MATURE_PERSONALITY_AGE. */
  persona?: string;
  onPersonaChange?: (value: string) => void;
  /** The five sliders. Set to the base's positions when a base is picked; fine-tuned later in Settings. */
  dials?: companion.PersonalityDials;
  onDialsChange?: (value: companion.PersonalityDials) => void;
  stepGoal: number;
  onStepGoalChange: (value: number) => void;
  profile: BodyProfile;
  onUpdate: <K extends keyof BodyProfile>(key: K, value: BodyProfile[K]) => void;
  onAdopt: () => Promise<void> | void;
  error: string | null;
  /** Sets weight and height units together, in one write — see `setMeasurementSystem`. */
  onSetUnits: (system: MeasurementSystem) => void;
  onSignOut?: () => void;
  onRedeemInvite?: (code: string) => Promise<boolean>;
  /**
   * The Vitto Plus offer, shown to anyone without Plus once they have seen
   * their plan (the point it is worth most). Absent: no Plus pages.
   */
  paywall?: { onTierChange: (tier: 'free' | 'plus') => void; isDevAccount?: boolean };
  /**
   * Claims a username (unique, how friends find you); rejects with a readable
   * message, e.g. when it is taken. Absent offline, which skips the step.
   */
  onClaimUsername?: (username: string) => Promise<void>;
  /**
   * Their age from the sign-up age check, when there was one: filled in for
   * them, and the age question skipped. Absent for an account made before.
   */
  knownAge?: number;
  /** Asks the OS for notifications; resolves to whether they are on. Absent where push cannot work. */
  onEnableNotifications?: () => Promise<boolean>;
  /** Asks for Apple Health access; resolves to whether it was given. Absent off iOS. */
  onConnectHealth?: () => Promise<boolean>;
  /** Where a previous visit got to, to pick up from (see onboardingDraft). */
  resume?: OnboardingProgress | null;
  /** Called as they go, with where they are, so it can be kept for next time. */
  onProgress?: (progress: OnboardingProgress) => void;
}

/** The longest code with its dash, 'ABCD-EFGH'. */

const INVITE_INPUT_MAX_LENGTH = INVITE_CODE_LENGTH + 1;
const LB_PER_KG = 2.20462;

/** Goal-weight bounds, per unit: the same human range either way. */
const GOAL_BOUNDS = { kg: { min: 30, max: 300 }, lb: { min: 66, max: 660 } } as const;

/** The care areas as onboarding asks about them: what each one means for the pet. */
/**
 * The care areas as onboarding asks about them: what you do, what happens if
 * you don't, and which of the pet's stats it raises (as the engine applies them;
 * happiness rises with everything, so it is left off every line).
 */
const CARE_AREA_CHOICE: Record<CareArea, { label: string; detail: (pet: string) => string; stats: string }> = {
  nutrition: { label: t('Food'), detail: (pet) => t('Log your meals. Skip them and {pet} gets hungry.', { pet }), stats: t('+ Hunger · Energy · Health') },
  training: { label: t('Workouts'), detail: () => t('Log your training sessions.'), stats: t('+ Strength · Endurance · Vitality') },
  movement: { label: t('Steps'), detail: () => t('Sync your daily steps.'), stats: t('+ Vitality · Endurance') },
};

/** Ages as ranges, the way you would say it out loud; each lands on a representative age. */
const AGE_OPTIONS = [
  { label: t('Under 18'), age: 15 },
  { label: t('18-24'), age: 21 },
  { label: t('25-34'), age: 29 },
  { label: t('35-44'), age: 39 },
  { label: t('45-54'), age: 49 },
  { label: t('55-64'), age: 59 },
  { label: t('65 and over'), age: 68 },
];

/**
 * The weight goal, and whether to build muscle alongside it: losing fat while
 * building it, or building it at the same weight (a recomp). `goal` drives the
 * calories and the steps that follow; `buildMuscle` raises protein and keeps a
 * deficit gentle (see calculateMacroTargets).
 */
const GOAL_OPTIONS = [
  { key: 'lose', goal: 'lose' as const, buildMuscle: false, label: t('Lose fat') },
  { key: 'loseBuild', goal: 'lose' as const, buildMuscle: true, label: t('Lose fat & build muscle') },
  { key: 'maintain', goal: 'maintain' as const, buildMuscle: false, label: t('Stay where I am') },
  { key: 'recomp', goal: 'maintain' as const, buildMuscle: true, label: t('Build muscle, same weight') },
  { key: 'gain', goal: 'gain' as const, buildMuscle: true, label: t('Build muscle & size') },
];

const ACTIVITY_OPTIONS = [
  { value: 'low' as const, label: t('Mostly sitting'), detail: t('Desk job, not much walking') },
  { value: 'moderate' as const, label: t('On my feet some'), detail: t('Walking through the day') },
  { value: 'high' as const, label: t('Always moving'), detail: t('A physical job, rarely sitting') },
];

const TRAINING_DAY_OPTIONS = [
  { value: 0, label: t('Not yet') },
  { value: 2, label: tn(2, '{count} day', '{count} days') },
  { value: 3, label: tn(3, '{count} day', '{count} days') },
  { value: 4, label: tn(4, '{count} day', '{count} days') },
  { value: 5, label: tn(5, '{count} day', '{count} days') },
  { value: 6, label: t('6+ days') },
];

const STEP_LABEL: Record<number, string> = { 5000: t('Easing in'), 7500: t('Steady'), 10000: t('The classic'), 12500: t('Ambitious') };

const NAME_IDEAS = [
  'Miso',
  'Mochi',
  'Biscuit',
  'Pip',
  'Tofu',
  'Nugget',
  'Bean',
  'Waffles',
  'Peanut',
  'Juniper',
  'Pickles',
  'Clover',
  'Dumpling',
];

/** The pets that greet you before you have picked one. */
const WELCOME_PETS: PetBreed[] = ['bichon', 'bear', 'shiba'];

/** The month options for the goal date: the next 15 months. */
const monthChoices = () => {
  const out: { value: string; label: string }[] = [];
  const base = new Date();
  base.setDate(1);
  for (let i = 1; i <= 15; i += 1) {
    const d = new Date(base.getFullYear(), base.getMonth() + i, 1);
    out.push({
      value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`,
      label: d.toLocaleDateString(formatLocale(), { month: 'short', year: 'numeric' }),
    });
  }
  return out;
};

const formatMonth = (iso: string | undefined) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(formatLocale(), { month: 'long', year: 'numeric' }) : '';

type StepId =
  | 'welcome'
  | 'choosePet'
  | 'namePet'
  | 'yourName'
  | 'username'
  | 'careAreas'
  | 'age'
  | 'sex'
  | 'body'
  | 'goal'
  | 'target'
  | 'activity'
  | 'trainingDays'
  | 'trainingTypes'
  | 'steps'
  | 'plan'
  | 'plusPerks'
  | 'plusOffer'
  | 'personality'
  | 'notifications'
  | 'health'
  | 'dayOne';

const FULL_SEQUENCE: StepId[] = [
  'welcome',
  // Meet the pet first: attachment before questions.
  'choosePet',
  'namePet',
  'yourName',
  // The handle friends find you by: unique, so the server has the last word.
  'username',
  // What the pet runs on: chosen before the questions, so someone who doesn't
  // track food knows from the start it won't be held against their pet.
  'careAreas',
  // Then, gently, about you. One question a screen. (No "let's learn about
  // you" page first, nor a "you chose the dog!" one before naming, nor a
  // streak promise at the end that was never kept anywhere: three taps of
  // Next that asked nothing, cut after testers counted 20 steps.)
  'age',
  'sex',
  'body',
  'goal',
  'target',
  'activity',
  'trainingDays',
  'trainingTypes',
  'steps',
  // What it adds up to, and then the offer, while the plan is fresh: one
  // page of what Plus gives, then the offer itself. (It was three pages, one
  // a perk: testers counted them as the onboarding dragging on.)
  'plan',
  'plusPerks',
  'plusOffer',
  'personality',
  'notifications',
  // After reminders: the other thing iOS asks permission for, while the person
  // is already saying yes to the phone.
  'health',
  'dayOne',
];

/**
 * Where a saved onboarding picks up. Pages since retired send it to the page
 * that now follows them, rather than back to the start.
 */
const resumeAt = (saved: string, ageKnown: boolean): StepId => {
  switch (saved) {
    case 'motivation':
      return 'plan';
    case 'meetPet':
      return 'namePet';
    case 'aboutIntro':
      return ageKnown ? 'sex' : 'age';
    case 'commit':
      return 'dayOne';
    // The three Plus pages, now one.
    case 'plusPersonality':
    case 'plusMeals':
    case 'plusChat':
      return 'plusPerks';
    default:
      return saved as StepId;
  }
};

/** The questions about you; skipped on a resume once they are answered (they persist per answer). */
/** Everything onboardingDraft keeps of this screen; see `resume` / `onProgress`. */
interface SavedProgress extends OnboardingProgress {
  stepId: StepId;
  picked: Partial<Record<StepId, true>>;
  goalChoice: 'lose' | 'maintain' | 'gain' | null;
  ageChoice: number | null;
  sexChoice: BodyProfile['sex'] | null;
  trainingTypes: TrainingType[];
  body: { feet: string; inches: string; cm: string; weight: string };
  goalText: string;
  careAreas: CareArea[];
  handle: string;
  answeredAtStart: boolean;
  offerPlus: boolean;
  hadUsername: boolean;
}

const QUESTION_STEPS = new Set<StepId>([
  'age',
  'sex',
  'body',
  'goal',
  'target',
  'activity',
  'trainingDays',
  'trainingTypes',
  'steps',
]);

/** Screens that move on by themselves once something is tapped: no button. */
const TAP_TO_ADVANCE = new Set<StepId>(['age', 'sex', 'goal', 'activity', 'trainingDays', 'steps']);

/** Screens without the back button and progress bar. */
/** What Apple Health brings in on its own, as the health page lists it. */
const HEALTH_FEEDS = [
  { label: t('Steps'), detail: t('Counted all day, no logging') },
  { label: t('Workouts'), detail: t('From your Apple Watch or other apps') },
  { label: t('Sleep'), detail: t('How well you rested last night') },
  { label: t('Meals'), detail: t('From apps like MyFitnessPal') },
] as const;

const BARE = new Set<StepId>(['welcome', 'plusOffer', 'dayOne']);

/** The Plus pages, shown together or not at all. */
const PLUS_STEPS = new Set<StepId>(['plusPerks', 'plusOffer']);

/** A haptic that never gets in the way: skipped on web, and silent wherever it is unavailable. */
const buzz = (fire: () => Promise<unknown> | undefined) => {
  if (Platform.OS === 'web') return;
  try {
    void fire()?.catch(() => {});
  } catch {
    // No haptics engine here; the tap still works.
  }
};
const tick = () => buzz(() => Haptics.selectionAsync?.());
const thump = () => buzz(() => Haptics.impactAsync?.(Haptics.ImpactFeedbackStyle?.Light));
/** How long a page takes to slide in. */
const STEP_ENTER_MS = 240;
const cheer = () => buzz(() => Haptics.notificationAsync?.(Haptics.NotificationFeedbackType?.Success));



/** The smallest pet worth showing; with less room than this the pet steps aside. */
const MIN_PET = 72;
/** The page height (between header and footer) above which the pet grows with the screen. */
const TALL_AREA_FROM = 560;
/** An answer button shrinks to this on a long list in a small space, and no further. */
const MIN_CHOICE = 46;
/** A choice with one line of detail: 23pt label, 19pt detail, 8pt padding each side, the border. */
const DETAILED_CHOICE = 62;
const CHOICE_GAP = 10;
/**
 * Text in the small fixed-size pills (feet, inches, training chips), six to a
 * row on a phone: they grow with the phone's text only this far, or "10″" ran
 * past its pill's edge.
 */
const PILL_SCALE = 1.35;
/**
 * The Plus offer's footer (price, monthly option, the renewal terms) and its
 * "Not now": pinned under the page, they grow only this far. At 2x they took
 * all but two lines of an SE, leaving the trial's title cut off and the
 * Free/Plus table out of sight above them.
 */
const OFFER_FOOTER_SCALE = 1.35;

/**
 * Whether the phone's text is set big enough that answers can no longer be
 * squeezed to fit the page. Past it they take the height their words need and
 * the page scrolls (see `choiceBigText`): squeezed, the largest sizes ran the
 * words over the answer's border or cut them off with "…".
 */
const bigText = (fontScale: number) => fontScale > 1.2;
/** Where iOS's accessibility text sizes begin (its "AX1" is about 1.65x). */
const ACCESSIBILITY_TEXT = 1.6;

/**
 * Onboarding, the way the best pet apps do it: one small thing per screen,
 * your pet on screen and talking the whole way once you have picked them,
 * taps that answer and move on by themselves, and a little haptic for every
 * choice. Nothing is chosen for you: every answer waits for your tap.
 *
 * Nothing scrolls at everyday text sizes. Each page is laid out in the space
 * it actually has (which the keyboard shrinks): answers shrink towards
 * MIN_CHOICE, long lists sit in two columns, and the pet takes whatever room
 * is left, stepping aside if there is not enough of it. With the phone's text
 * set big (see `bigText`), answers keep their full height and a page that
 * runs long scrolls.
 */
export function OnboardingScreen({
  name,
  onNameChange,
  breed,
  onBreedChange,
  canCustomise = true,
  personality,
  onPersonalityChange,
  persona = '',
  onPersonaChange = () => {},
  onDialsChange = () => {},
  stepGoal,
  onStepGoalChange,
  profile,
  onUpdate,
  onAdopt,
  error,
  onSetUnits,
  onSignOut,
  onRedeemInvite,
  paywall,
  onClaimUsername,
  knownAge,
  onEnableNotifications,
  onConnectHealth,
  resume,
  onProgress,
}: Props) {
  // Decided once: answers persist as they are given, so a returning user skips
  // the questions, and buying Plus mid-flow must not reshuffle the steps behind them.
  // A resumed visit keeps the first visit's decisions, so the step it stopped
  // on is still in the sequence.
  const saved = useRef((resume ?? null) as SavedProgress | null).current;
  const answeredAtStart = useRef(saved ? saved.answeredAtStart : hasCompletedQuestionnaire(profile)).current;
  const offerPlus = useRef(saved ? saved.offerPlus : Boolean(paywall) && !canCustomise).current;
  const hadUsername = useRef(saved ? saved.hadUsername : Boolean(profile.username)).current;

  // What they have actually picked. The props carry the app's starting values
  // (a breed, a name, 10,000 steps...); none of those count as an answer, so
  // none of them shows as chosen until it is tapped.
  const [picked, setPicked] = useState<Partial<Record<StepId, true>>>(saved?.picked ?? {});
  const pick = (step: StepId) => setPicked((current) => (current[step] ? current : { ...current, [step]: true }));
  const [goalChoice, setGoalChoice] = useState<'lose' | 'maintain' | 'gain' | null>(saved?.goalChoice ?? null);
  const [ageChoice, setAgeChoice] = useState<number | null>(saved?.ageChoice ?? null);
  // Sign-up's answer stands in for the question it would have asked.
  useEffect(() => {
    if (knownAge !== undefined) onUpdate('age', knownAge);
    // Once, on arrival: the answer does not change during onboarding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [sexChoice, setSexChoice] = useState<BodyProfile['sex'] | null>(saved?.sexChoice ?? null);
  const [trainingTypes, setTrainingTypes] = useState<TrainingType[]>(saved?.trainingTypes ?? []);
  const [body, setBody] = useState(saved?.body ?? { feet: '', inches: '', cm: '', weight: '' });
  const [goalText, setGoalText] = useState(saved?.goalText ?? '');

  /** What should affect the pet. Nothing preselected; carried on the profile until the pet is adopted. */
  const [careAreas, setCareAreas] = useState<CareArea[]>(saved?.careAreas ?? []);
  /** Whether they chose this area (nothing chosen yet counts as all of them, as it does for the pet). */
  const cares = (area: CareArea) => careAreas.length === 0 || careAreas.includes(area);

  const sequenceFor = (goal: typeof goalChoice) =>
    FULL_SEQUENCE.filter((step) => {
      if (answeredAtStart && QUESTION_STEPS.has(step)) return false;
      // No step goal asked of someone who has just left Steps out.
      if (step === 'steps') return cares('movement');
      if (step === 'target') return goal !== 'maintain';
      if (PLUS_STEPS.has(step)) return offerPlus;
      // After the offer, so buying Plus there opens it up.
      if (step === 'personality') return canCustomise;
      if (step === 'notifications') return Boolean(onEnableNotifications);
      if (step === 'health') return Boolean(onConnectHealth);
      // Asked once: someone who already has one is not asked again.
      if (step === 'username') return Boolean(onClaimUsername) && !hadUsername;
      // Sign-up already settled the age (see checkBirthYear).
      if (step === 'age') return knownAge === undefined;
      return true;
    });
  const sequence = sequenceFor(goalChoice);

  // A draft left on a page that has since been removed picks up at the next one.
  const [stepId, setStepId] = useState<StepId>(
    resumeAt((saved?.stepId as string | undefined) ?? 'welcome', knownAge !== undefined),
  );
  const [stepError, setStepError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const [notificationsBusy, setNotificationsBusy] = useState(false);
  /** A trial bought on the offer page, whose reminder waits for notifications to be on. */
  const trialReminder = useRef<{ reminderDay: number; trialDays: number } | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);
  const [handle, setHandle] = useState(saved?.handle ?? '');
  const [claiming, setClaiming] = useState(false);
  const [plusBusy, setPlusBusy] = useState<PlusPlan | null>(null);
  /** How Plus is sold here (store or test) and at what price, read once the offer is on screen. */
  const [plusStatus, setPlusStatus] = useState<PlusStatus | null>(null);

  // The room the page has (the keyboard takes its share), measured, so every
  // page can be laid out to fit it instead of scrolling.
  const [area, setArea] = useState({ width: 0, height: 0 });
  /**
   * The Plus offer's table, trimmed to fit: null shows every row. On a short
   * phone (an SE) the full table pushed the trial timeline under the price;
   * the page measures how far it runs over and drops rows from the end until
   * it fits, on every iPhone, at any text size.
   */
  const [offerRows, setOfferRows] = useState<number | null>(null);
  const offerViewport = useRef(0);
  const offerTableHeight = useRef(0);
  const offerContentHeight = useRef(0);
  // Each page opens at its top. A page long enough to scroll (big text, the
  // keyboard) left the next one scrolled as far, its question out of sight.
  const pageScroll = useRef<ScrollView>(null);
  useEffect(() => pageScroll.current?.scrollTo({ y: 0, animated: false }), [stepId]);
  useEffect(() => setOfferRows(null), [area.height]);
  // Run from each measurement as it lands (they come in either order).
  const fitOffer = () => {
    if (offerViewport.current <= 0 || offerTableHeight.current <= 0 || offerContentHeight.current <= 0) return;
    const over = offerContentHeight.current - offerViewport.current;
    if (over <= 1) return;
    const shown = offerRows ?? PLUS_COMPARISON_ROWS;
    // The heading row counts too: rows share the table's height about evenly.
    const perRow = offerTableHeight.current / (shown + 1);
    // Never fewer than three: past that it scrolls (huge text sizes), as before.
    const next = Math.max(3, shown - Math.ceil(over / perRow));
    if (next < shown) setOfferRows(next);
  };
  const onAreaLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setArea((current) => (Math.abs(current.width - width) < 1 && Math.abs(current.height - height) < 1 ? current : { width, height }));
  };
  const short = area.height > 0 && area.height < 520;

  /**
   * How much of the screen's bottom the keyboard covers while it is up, kept clear at the bottom of the
   * screen on iOS (Android resizes the window itself, so it stays 0 there).
   *
   * Done here rather than with KeyboardAvoidingView, which on iPhone could keep
   * its keyboard-sized padding after the keyboard closed when the text field
   * went away with it (Next on the name page): every page after that was
   * squeezed into the top half of the screen.
   */
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [keyboardUp, setKeyboardUp] = useState(false);
  /** When the page last changed, so the keyboard's layout animation can stay out of its way. */
  const stepChangedAt = useRef(0);
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const ease = (duration?: number) => {
      // Not while a page is sliding in: Next both changes the page and closes
      // the keyboard, and the layout animation on that same commit cancelled
      // the slide-in, leaving the new page at no opacity -- a blank screen
      // until Back and Next again (after height and weight, the name pages).
      if (Date.now() - stepChangedAt.current < STEP_ENTER_MS + 120) return;
      if (ios && duration) LayoutAnimation.configureNext({ duration, update: { type: LayoutAnimation.Types.keyboard } });
    };
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', (event) => {
      setKeyboardUp(true);
      if (ios) {
        ease(event.duration);
        // Only what the keyboard actually covers, measured up from the bottom of
        // the screen: a floating iPad keyboard covers none of it, and a hardware
        // keyboard's bar only its own strip, whatever height iOS reports.
        const screen = Dimensions.get('screen').height;
        const { height, screenY } = event.endCoordinates;
        const reachesBottom = screenY + height >= screen - 1;
        setKeyboardHeight(reachesBottom ? Math.max(0, screen - screenY) : 0);
      }
    });
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', (event) => {
      setKeyboardUp(false);
      if (ios) {
        ease(event.duration);
        setKeyboardHeight(0);
      }
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const index = Math.max(0, sequence.indexOf(stepId));
  const isLast = index === sequence.length - 1;

  // Each screen slides in from the side it is coming from. On the JS driver: a
  // native-driven fade could be dropped by a layout animation landing in the
  // same frame (the keyboard closing on Next), and a dropped fade is a page
  // stuck invisible. If it is ever cut short anyway, the page is shown whole.
  const enter = useRef(new Animated.Value(1)).current;
  const direction = useRef(1);
  useEffect(() => {
    stepChangedAt.current = Date.now();
    enter.setValue(0);
    Animated.timing(enter, { toValue: 1, duration: STEP_ENTER_MS, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(({ finished }) => {
      if (!finished) enter.setValue(1);
    });
  }, [stepId, enter]);

  // Meeting your pet gets the big buzz, the moment its naming page opens.
  useEffect(() => {
    if (stepId === 'namePet') cheer();
  }, [stepId]);

  const celebrateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (celebrateTimer.current) clearTimeout(celebrateTimer.current);
    },
    [],
  );

  const F = palette();
  const months = useMemo(monthChoices, []);
  const metric = profile.weightUnit === 'kg';
  const fromDisplayWeight = (value: number) => (metric ? value : value / LB_PER_KG);
  const toDisplayWeight = (kg: number) => (metric ? Math.round(kg) : Math.round(kg * LB_PER_KG));
  const bounds = GOAL_BOUNDS[profile.weightUnit];
  const displayedWeight = toDisplayWeight(profile.weightKg);
  const goalNumber = goalText === '' ? undefined : Number(goalText);
  const targets = calculateMacroTargets(profile);
  const named = Boolean(picked.namePet && name.trim());
  const petName = named ? name.trim() : tx('stands in for the pet’s name inside a sentence, before it has one', 'your pet');
  const PetName = named ? name.trim() : tx('stands in for the pet’s name at the start of a sentence, before it has one', 'Your pet');
  const you = picked.yourName ? profile.displayName?.trim() : undefined;
  const survival = petSurvivalGuidance(petName);
  const animal = sheetByBreed(breed).label.toLowerCase();

  const previewPet = useMemo(
    () => createPet('preview', named ? name.trim() : tx('stands in for the pet’s name before it has one', 'Pet'), 'dog', breed, personality, undefined, persona),
    [named, name, breed, personality, persona],
  );

  /** A happy little hop, for tapping the pet or a moment worth one. */
  const celebrate = (ms = 1200) => {
    setCelebrating(true);
    if (celebrateTimer.current) clearTimeout(celebrateTimer.current);
    celebrateTimer.current = setTimeout(() => setCelebrating(false), ms);
  };

  /**
   * How big the pet can be on this page: what is left of the measured height
   * once `reserved` (everything else on the page) is set aside, capped at
   * `wanted`. Zero, and the pet steps aside, when that is less than MIN_PET.
   * Before the first measurement, the wanted size.
   */
  const { fontScale } = useWindowDimensions();
  const petRoom = (wanted: number, reserved: number) => {
    if (area.height === 0) return wanted;
    // Each page's size is right for an everyday phone; a tall one (a Pro Max)
    // gets a bigger pet rather than a band of empty screen. Still never more
    // than the page has left, so a short phone is just as it was.
    const tall = Math.min(1.5, Math.max(1, area.height / TALL_AREA_FROM));
    // `reserved` is counted at the standard text size. With the phone's text
    // set bigger, the words and answers take more of the page, so the pet gets
    // less of it (and steps aside sooner) rather than pushing them off screen.
    // Not all of a page is type, hence not the full multiple.
    const textGrowth = 1 + (Math.min(Math.max(fontScale, 1), ONB_TEXT_SCALE) - 1) * 0.6;
    const room = Math.floor(Math.min(wanted * tall, area.height - reserved * textGrowth - 16));
    return room >= MIN_PET ? room : 0;
  };

  /** The space a list of `count` answers needs at its smallest. */
  const listNeeds = (count: number, columns = 1) => {
    const rows = Math.ceil(count / columns);
    return rows * MIN_CHOICE + (rows - 1) * CHOICE_GAP + 16;
  };

  const setGoalWeight = (display: number | undefined) => {
    const kg = display === undefined ? undefined : fromDisplayWeight(display);
    onUpdate('targetWeightKg', kg);
    onUpdate('goal', deriveEnergyGoal(profile.weightKg, kg));
  };

  const setGoalDate = (iso: string) => {
    tick();
    pick('target');
    onUpdate('goalTargetDate', iso);
    const weeks = weeksUntil(iso);
    if (weeks !== undefined) onUpdate('goalWeeks', weeks);
  };

  const digits = (value: string) => value.replace(/[^0-9]/g, '');
  /** Weights take a decimal point (72.5 kg), one of them, with a comma read as one. */
  const decimal = (value: string) => value.replace(',', '.').replace(/[^0-9.]/g, '').replace(/\.(?=.*\.)/g, '');
  const updateBody = (next: typeof body) => {
    // A complaint about the old number goes once the number changes.
    setStepError(null);
    setBody(next);
    if (metric) {
      if (next.cm) onUpdate('heightCm', Number(next.cm));
    } else if (next.feet) {
      onUpdate('heightCm', feetAndInchesToCm(Number(next.feet), Number(next.inches || 0)));
    }
    if (next.weight) onUpdate('weightKg', fromDisplayWeight(Number(next.weight)));
  };
  const bodyComplete = Boolean((metric ? body.cm : body.feet) && body.weight);

  const validate = (): string | null => {
    // The pet's name is shown to friends, and their own to a care partner.
    if (stepId === 'namePet' && hasBlockedTerm(name)) return BLOCKED_NAME_MESSAGE;
    if (stepId === 'yourName' && hasBlockedTerm(profile.displayName ?? '')) return BLOCKED_NAME_MESSAGE;
    if (stepId === 'body') {
      // Age is asked on its own step; only height and weight are checked here.
      const problem = bodyProblem({ ...profile, age: BODY_LIMITS.age.min });
      if (problem) return problem;
    }
    if (stepId === 'target' && goalNumber !== undefined && (goalNumber < bounds.min || goalNumber > bounds.max))
      return t('Pick a goal between {min} and {max} {unit}.', { min: bounds.min, max: bounds.max, unit: profile.weightUnit });
    // The goal's direction has to match the choice before it. It used to be
    // quietly read off the number instead, so 300 lb for someone at 160 who
    // chose "Lose fat" was relabelled "Build muscle" without a word.
    if (stepId === 'target' && goalNumber !== undefined && goalChoice !== 'maintain' && goalChoice !== null) {
      const heading = deriveEnergyGoal(profile.weightKg, fromDisplayWeight(goalNumber));
      if (heading !== goalChoice) {
        return goalChoice === 'lose'
          ? t('To lose fat, pick a goal under {weight} {unit}, or go back and change your goal.', { weight: displayedWeight, unit: profile.weightUnit })
          : t('To build size, pick a goal over {weight} {unit}, or go back and change your goal.', { weight: displayedWeight, unit: profile.weightUnit });
      }
    }
    if (stepId === 'careAreas' && careAreas.length === 0) return t('Pick at least one.');
    // They can go back and lower their age after choosing an age-gated one.
    if (stepId === 'personality' && !petPersonalityOptionsFor(profile.age).some((option) => option.value === personality))
      return t('Pick a personality.');
    if (stepId === 'personality' && personality === 'custom' && !isValidPersona(persona)) return t('Tell us who they are.');
    if (stepId === 'personality' && personality === 'custom' && hasBlockedTerm(persona)) return BLOCKED_PERSONA_MESSAGE;
    return null;
  };

  /** Moves to the step after `from`, in `upcoming` (the sequence as it stands after any answer just given). */
  const goNext = (from: StepId = stepId, upcoming: StepId[] = sequence) => {
    const next = upcoming[upcoming.indexOf(from) + 1];
    if (!next) return;
    direction.current = 1;
    setStepError(null);
    Keyboard.dismiss();
    setStepId(next);
  };

  const advance = async () => {
    const failure = validate();
    setStepError(failure);
    if (failure) return;
    thump();
    if (stepId === 'username' && onClaimUsername) {
      setClaiming(true);
      try {
        await onClaimUsername(normalizeUsername(handle));
      } catch (cause) {
        setStepError(cause instanceof Error ? cause.message : t('Could not save that username.'));
        return;
      } finally {
        setClaiming(false);
      }
    }
    if (!isLast) {
      goNext();
      return;
    }
    setBusy(true);
    try {
      cheer();
      await onAdopt();
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    setStepError(null);
    tick();
    direction.current = -1;
    if (index > 0) setStepId(sequence[index - 1]!);
  };

  /** A tap that answers the question and moves on: a tick now, the next screen a beat later. */
  const answer = (apply: () => void, upcoming: StepId[] = sequence) => {
    tick();
    apply();
    pick(stepId);
    const from = stepId;
    setTimeout(() => goNext(from, upcoming), 220);
  };

  const join = async () => {
    if (!onRedeemInvite) return;
    const code = normalizeInviteCode(joinCode);
    if (!INVITE_CODE_LENGTHS.includes(code.length)) {
      setStepError(t('Enter the code your partner shared.'));
      return;
    }
    setJoining(true);
    try {
      await onRedeemInvite(code);
    } catch (cause) {
      setStepError(cause instanceof Error && cause.message ? cause.message : t('Could not join that pet.'));
    } finally {
      setJoining(false);
    }
  };

  // Where they are, handed up as it changes, so closing the app is not starting over.
  useEffect(() => {
    if (!onProgress) return;
    const progress: SavedProgress = {
      stepId, picked, goalChoice, ageChoice, sexChoice, trainingTypes, body, goalText, careAreas, handle,
      answeredAtStart, offerPlus, hadUsername,
    };
    onProgress(progress);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepId, picked, goalChoice, ageChoice, sexChoice, trainingTypes, body, goalText, careAreas, handle]);
  const toggleCareArea = (value: CareArea) => {
    tick();
    const next = careAreas.includes(value)
      ? careAreas.filter((area) => area !== value)
      : CARE_AREAS.filter((area) => area === value || careAreas.includes(area));
    setCareAreas(next);
    if (next.length > 0) onUpdate('focusAreas', next);
  };

  const toggleTraining = (value: TrainingType) => {
    tick();
    const next = trainingTypes.includes(value) ? trainingTypes.filter((v) => v !== value) : [...trainingTypes, value];
    setTrainingTypes(next);
    onUpdate('trainingTypes', next);
    const style = deriveTrainingStyle(next);
    if (style) onUpdate('trainingStyle', style);
  };


  // The App Store's own prices once known, the intended ones until then.
  const sellable = plusStatus?.plans ?? PLUS_PLANS;
  const yearly = sellable.find((plan) => plan.value === 'yearly') ?? PLUS_PLANS.find((plan) => plan.value === 'yearly')!;
  const monthly = sellable.find((plan) => plan.value === 'monthly') ?? PLUS_PLANS.find((plan) => plan.value === 'monthly')!;
  const plusStore = plusStatus?.mode === 'store';
  // Store mode: the trial Apple will give this person (first-time subscribers
  // only), or none. Test mode: always. Until the store answers, neither: the
  // page waits rather than promise a trial and take it back a second later.
  const plusLoading = plusStatus === null;
  const trialDays = plusLoading ? null : plusStore ? (plusStatus.trialDays ?? null) : TRIAL_DAYS;
  const reminderDay = trialDays === null ? null : plusStore ? Math.max(1, trialDays - 2) : TRIAL_REMINDER_DAY;

  useEffect(() => {
    // Asked from the Plus intro pages on, so the answer is in by the offer.
    if (!PLUS_STEPS.has(stepId) || plusStatus !== null) return;
    void billingService
      .status()
      .then(setPlusStatus)
      .catch(() => setPlusStatus({ enabled: false, tier: 'free', expiresAt: null }));
  }, [stepId, plusStatus]);

  /** Buys Plus (Yearly comes with the trial), unlocks it at once, and carries on. */
  const buyPlus = async (plan: PlusPlan) => {
    if (!paywall) return;
    thump();
    setPlusBusy(plan);
    setStepError(null);
    try {
      const trial = plan === 'yearly' && trialDays !== null;
      const next = await billingService.purchase(plan, trial);
      paywall.onTierChange(next.tier);
      if (next.tier === 'plus') {
        cheer();
        // The reminder is a courtesy: if it cannot be scheduled, the purchase still stands.
        // Not asked for here: the notifications step a few pages on asks, and
        // schedules it then (see trialReminder).
        if (trial && trialDays !== null && reminderDay !== null) {
          trialReminder.current = { reminderDay, trialDays };
          await Promise.resolve(scheduleTrialReminder(reminderDay, trialDays, { ask: false })).catch(() => {});
        }
        goNext('plusOffer');
      }
    } catch (cause) {
      setStepError(cause instanceof Error ? cause.message : t('That did not go through.'));
    } finally {
      setPlusBusy(null);
    }
  };

  /** The pet you chose at `size` (nothing at 0), tappable for a hop and a little buzz, with what they have to say above. */
  const pet = (size: number, bubble?: string, partying = false) => (
    <View style={styles.petArea}>
      {/* With no room for the pet, its words still show (they are often the
          question), but with no tail pointing at a pet that is not there. */}
      {bubble ? <Bubble tail={size > 0}>{bubble}</Bubble> : null}
      {size > 0 ? (
        <Pressable
          style={styles.petPress}
          accessibilityRole="button"
          accessibilityLabel={named ? t('Say hi to {pet}', { pet: petName }) : t('Say hi to your pet')}
          onPress={() => {
            thump();
            celebrate();
          }}
        >
          <PetAvatar
            {...IDLE_ACTIVITY}
            pet={previewPet}
            isCelebrating={partying || celebrating}
            size={size}
            hideStatusCaption
            stageStyle={[styles.petStage, { height: size + 4 }]}
          >
            {null}
          </PetAvatar>
        </Pressable>
      ) : null}
    </View>
  );

  /** A question page: label, pet if it fits, the question, then answers laid out to fit what is left. */
  const question = (
    {
      eyebrow,
      title,
      sub,
      count,
      columns = 1,
      wanted = 110,
      extraRoom = 0,
    }: { eyebrow: string; title: string; sub?: string; count: number; columns?: number; wanted?: number; extraRoom?: number },
    answers: ReactNode,
  ) => {
    // Characters a line holds: 26 of the question and 44 of the sub from 375pt
    // up, fewer on a 320pt phone, where "Your height and weight" already wraps.
    const inside = area.width > 0 ? Math.min(MAX_WIDTH, area.width - 40) : Infinity;
    const titleLine = Math.min(26, Math.floor(inside / ((short ? 20 : 23) * 0.55)));
    const subLine = Math.min(44, Math.floor(inside / (16 * 0.55)));
    // A Chinese character is as wide as two of the Latin ones these lines are counted in.
    const wide = isCjk() ? 2 : 1;
    const header = 26 + (title.length * wide > titleLine ? 64 : 34) + (sub && !short ? 8 + 22 * Math.ceil((sub.length * wide) / subLine) : 0);
    const size = petRoom(wanted, header + listNeeds(count, columns) + extraRoom);
    // Centred on the page: a short list (three answers and no Next button) sat
    // at the top over a band of empty screen. A long one still shrinks to fit.
    return (
      <View style={[styles.fill, styles.questionPage]}>
        <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.eyebrow}>{eyebrow}</Text>
        {pet(size)}
        {/* Two lines at most, as `header` reserves: a long pet name shrinks the question a little rather than adding a line the answers lose. */}
        <FitText maxFontSizeMultiplier={ONB_TITLE_SCALE} style={[styles.question, short && styles.questionShort]} lines={2} minScale={0.7}>
          {title}
        </FitText>
        {sub && !short ? <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.sub}>{sub}</Text> : null}
        <View style={[styles.questionChoices, bigText(fontScale) && styles.choicesBigText]}>{answers}</View>
      </View>
    );
  };

  const footer: { label: string; disabled?: boolean } | null = (() => {
    if (TAP_TO_ADVANCE.has(stepId) || stepId === 'plusOffer' || stepId === 'notifications' || stepId === 'health') return null;
    switch (stepId) {
      case 'welcome':
        return { label: t('Get started') };
      case 'choosePet':
        return picked.choosePet ? { label: t('Choose the {breed}', { breed: animal }) } : { label: t('Choose your companion'), disabled: true };
      case 'namePet':
        return { label: t('Next'), disabled: !named };
      case 'yourName':
        return { label: t('Next'), disabled: !profile.displayName?.trim() || !picked.yourName };
      case 'username':
        return { label: t('Next'), disabled: usernameError(handle) !== null };
      case 'body':
        return { label: t('Next'), disabled: !bodyComplete };
      case 'target':
        return { label: t('Next'), disabled: goalNumber === undefined || !picked.target || !profile.goalTargetDate };
      case 'careAreas':
        return { label: t('Next'), disabled: careAreas.length === 0 };
      case 'personality':
        return { label: t('Next'), disabled: !picked.personality };
      case 'plan':
        return { label: t('Let’s do it!') };
      case 'dayOne':
        return { label: t('Start today') };
      default:
        return { label: t('Next') };
    }
  })();

  const translateX = enter.interpolate({ inputRange: [0, 1], outputRange: [24 * direction.current, 0] });
  const progress = Math.max(0.05, index / (sequence.length - 1));
  const personalities = petPersonalityOptionsFor(profile.age);
  const preview = picked.personality && personality !== 'custom' ? PERSONALITY_PREVIEW[personality] : undefined;
  /** The yearly price, set strong inside the offer's price line. */
  const yearlyPrice = <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE} style={styles.offerPriceStrong}>{t('{price} per year', { price: yearly.price })}</Text>;

  // Pet tiles: five across, square, from the measured width.
  // `area` is measured outside its 20pt side padding, and the page caps at MAX_WIDTH.
  const inner = Math.min(MAX_WIDTH, area.width - 40);
  const tile = area.width > 0 ? Math.floor((inner - 4 * 8) / 5) : 64;

  return (
    <View style={[styles.screen, { backgroundColor: F.bg, paddingBottom: keyboardHeight }]}>
      {!BARE.has(stepId) ? (
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Back')} onPress={back} hitSlop={12} style={styles.backButton}>
            <Text maxFontSizeMultiplier={1} style={styles.backMark}>‹</Text>
          </Pressable>
          <View style={styles.progressTrack} accessibilityLabel={t('Step {step} of {total}', { step: index + 1, total: sequence.length })}>
            <View style={[styles.progressFill, { width: `${progress * 100}%` }]}>
              <View style={styles.progressShine} />
            </View>
          </View>
          <View style={styles.headerBalance} />
        </View>
      ) : stepId === 'welcome' && onSignOut ? (
        <View style={[styles.header, styles.headerEnd]}>
          <Pressable accessibilityRole="button" onPress={onSignOut} hitSlop={8}>
            <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.link}>{t('Log out')}</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.headerSpacer} />
      )}

      <View style={styles.area} onLayout={onAreaLayout}>
        {/* Scrolls only when a page does not fit: with the keyboard up the area
            is what is left above it, and a page that was laid out to fit the
            whole screen was cut off (the area clips) rather than reachable. */}
        <ScrollView
          testID="onboarding-page-scroll"
          ref={pageScroll}
          style={styles.fill}
          contentContainerStyle={styles.pageScroll}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          // Pages are laid out to fit, and one that fits does not move (no
          // bounce). One that does not, with the keyboard up, at the largest
          // text sizes, or the Plus offer's table and timeline, scrolls, rather
          // than leaving the answers and the pets out of reach below the screen.
          scrollEnabled
          onLayout={(event) => {
            offerViewport.current = event.nativeEvent.layout.height;
            if (stepId === 'plusOffer') fitOffer();
          }}
          onContentSizeChange={(_, height) => {
            offerContentHeight.current = height;
            if (stepId === 'plusOffer') fitOffer();
          }}
          showsVerticalScrollIndicator={stepId === 'plusOffer' || fontScale > 1.5}
          alwaysBounceVertical={false}
        >
        <Animated.View style={[styles.page, stepId === 'plusOffer' && styles.grows, { opacity: enter, transform: [{ translateX }] }]}>
          {stepId === 'welcome' ? (
            <View style={[styles.fill, styles.centred]}>
              <View style={styles.welcomePets}>
                {WELCOME_PETS.map((option, n) => {
                  const size = Math.min(n === 1 ? 150 : 112, Math.max(0, petRoom(n === 1 ? 150 : 112, showJoin ? 360 : 230)));
                  return size > 0 ? (
                    <View key={option} style={[styles.welcomePet, n === 1 && styles.welcomePetMiddle]}>
                      <SpriteFrame sheet={sheetByBreed(option)} frame={portraitFrame(sheetByBreed(option))} size={size} />
                    </View>
                  ) : null;
                })}
              </View>
              <Text maxFontSizeMultiplier={ONB_TITLE_SCALE} style={styles.title}>{t('A companion that grows with you.')}</Text>
              <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.sub}>{t('Every workout, meal and step keeps them going. Let’s meet yours!')}</Text>
              {onRedeemInvite ? (
                showJoin ? (
                  <View style={styles.join}>
                    <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.fieldLabel}>{t('Invite code from your care partner')}</Text>
                    <FInput
                      value={joinCode}
                      onChangeText={(value) => {
                        setJoinCode(value);
                        setStepError(null);
                      }}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      maxLength={INVITE_INPUT_MAX_LENGTH}
                      placeholder="ABCD-EFGH"
                      accessibilityLabel={t('Invite code')}
                    />
                    <FButton
                      label={t('Join their pet')}
                      busy={joining}
                      disabled={!INVITE_CODE_LENGTHS.includes(normalizeInviteCode(joinCode).length)}
                      onPress={() => void join()}
                    />
                  </View>
                ) : (
                  <Pressable accessibilityRole="button" onPress={() => setShowJoin(true)} style={styles.linkRow}>
                    <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.link}>{t('Have an invite code? Join a partner’s pet')}</Text>
                  </Pressable>
                )
              ) : null}
            </View>
          ) : null}

          {stepId === 'choosePet' ? (
            <View style={styles.fill}>
              <Text maxFontSizeMultiplier={ONB_TITLE_SCALE} style={styles.title}>{t('Choose your companion!')}</Text>
              {!short ? <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.sub}>{t('Pick the one that feels right.')}</Text> : null}
              <View style={[styles.fill, styles.centred]}>
                {picked.choosePet ? (
                  <>
                    {pet(petRoom(170, (short ? 50 : 80) + tile * 2 + 8 + 50), undefined, true)}
                    <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.chosenName}>{t('The {breed}', { breed: animal })}</Text>
                  </>
                ) : (
                  <View style={styles.mystery}>
                    <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.mysteryMark}>?</Text>
                  </View>
                )}
              </View>
              <View style={styles.petGrid}>
                {PET_SHEETS.map((sheet) => {
                  const on = Boolean(picked.choosePet) && breed === sheet.name;
                  return (
                    <Pressable
                      key={sheet.name}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={t('Choose the {breed}', { breed: sheet.label })}
                      onPress={() => {
                        tick();
                        pick('choosePet');
                        onBreedChange(sheet.name);
                        celebrate(900);
                      }}
                      style={({ pressed }) => [
                        styles.petTile,
                        { width: tile, height: tile },
                        on && styles.selected,
                        pressed && styles.pressed,
                      ]}
                    >
                      <SpriteFrame sheet={sheet} frame={portraitFrame(sheet)} size={Math.round(tile * 0.86)} />
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {stepId === 'namePet' ? (
            <View style={[styles.fill, styles.centred]}>
              {pet(petRoom(160, 96 + 80 + 72), t('Hi! Thanks for choosing me. What do you want to call me?'))}
              <FInput
                value={picked.namePet ? name : ''}
                onChangeText={(value) => {
                  pick('namePet');
                  onNameChange(value);
                }}
                maxLength={18}
                placeholder={t('Their name')}
                returnKeyType="done"
                accessibilityLabel={t("Your companion's name")}
              />
              <View style={[styles.row, styles.rowSpaced]}>
                <View style={styles.rowItem}>
                  <FButton
                    label={t('Shuffle')}
                    tone="secondary"
                    onPress={() => {
                      tick();
                      pick('namePet');
                      const pool = NAME_IDEAS.filter((idea) => idea !== name.trim());
                      onNameChange(pool[Math.floor(Math.random() * pool.length)]!);
                    }}
                  />
                </View>
              </View>
            </View>
          ) : null}

          {stepId === 'yourName' ? (
            <View style={[styles.fill, styles.centred]}>
              {pet(petRoom(150, 96 + 80), t('Cheers! I’m {pet}. And what’s your name?', { pet: petName }))}
              <FInput
                value={picked.yourName ? (profile.displayName ?? '') : ''}
                onChangeText={(value) => {
                  pick('yourName');
                  onUpdate('displayName', value);
                }}
                maxLength={40}
                placeholder={t('Your name')}
                returnKeyType="done"
                accessibilityLabel={t('Your name')}
              />
            </View>
          ) : null}

          {stepId === 'username' ? (
            <View style={[styles.fill, styles.centred]}>
              {pet(petRoom(140, 96 + 80 + 50), t('Now pick a username, so your friends can find us!'))}
              <FInput
                value={handle}
                onChangeText={(value) => {
                  setHandle(value.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20));
                  setStepError(null);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={20}
                placeholder={t('@username')}
                returnKeyType="done"
                accessibilityLabel={t('Your username')}
              />
              <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.hint}>
                {handle && usernameError(handle) ? usernameError(handle) : t('Letters, numbers and underscores. Friends see this, not your name.')}
              </Text>
            </View>
          ) : null}

          {stepId === 'age'
            ? question(
                {
                  eyebrow: t('About you'),
                  title: t('How old are you?'),
                  sub: t('This helps us personalize your experience'),
                  count: AGE_OPTIONS.length,
                  columns: 2,
                },
                <Grid columns={2}>
                  {AGE_OPTIONS.map((option) => (
                    <FChoice
                      key={option.label}
                      label={option.label}
                      selected={ageChoice === option.age}
                      onPress={() =>
                        answer(() => {
                          setAgeChoice(option.age);
                          onUpdate('age', option.age);
                        })
                      }
                    />
                  ))}
                </Grid>,
              )
            : null}

          {stepId === 'sex'
            ? question(
                { eyebrow: t('About you'), title: t('What’s your sex?'), sub: t('Only for your energy estimate and strength standards'), count: 3 },
                <>
                  {(['male', 'female'] as const).map((value) => (
                    <FChoice
                      key={value}
                      label={value === 'male' ? t('Male') : t('Female')}
                      selected={sexChoice === value}
                      onPress={() =>
                        answer(() => {
                          setSexChoice(value);
                          onUpdate('sex', value);
                        })
                      }
                    />
                  ))}
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      answer(() => {
                        setSexChoice('other');
                        onUpdate('sex', 'other');
                      })
                    }
                    style={styles.linkRow}
                  >
                    <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.linkLarge}>{t('Prefer not to answer')}</Text>
                  </Pressable>
                </>,
              )
            : null}

          {stepId === 'body'
            ? question(
                {
                  eyebrow: t('About you'),
                  title: t('Your height and weight'),
                  sub: t('Just for your calorie target. Nobody else sees it.'),
                  count: 4,
                  wanted: 100,
                  // The feet and inches buttons stand taller than one box.
                  extraRoom: metric ? 0 : 110,
                },
                <>
                  {/* Seeded from the device locale, so a US phone opens on pounds and feet already. */}
                  <View style={styles.toggle}>
                    {(['imperial', 'metric'] as const).map((system) => {
                      const on = measurementSystemOf(profile) === system;
                      return (
                        <Pressable
                          key={system}
                          accessibilityRole="button"
                          accessibilityState={{ selected: on }}
                          onPress={() => {
                            tick();
                            setBody({ feet: '', inches: '', cm: '', weight: '' });
                            onSetUnits(system);
                          }}
                          style={[styles.toggleOption, on && styles.toggleOptionOn]}
                        >
                          <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={[styles.toggleLabel, on && styles.toggleLabelOn]}>
                            {system === 'imperial' ? 'lb · ft' : 'kg · cm'}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {metric ? (
                    <FInput
                      keyboardType="number-pad"
                      value={body.cm}
                      onChangeText={(value) => updateBody({ ...body, cm: digits(value) })}
                      placeholder={t('Height (cm)')}
                      accessibilityLabel={t('Height in centimetres')}
                    />
                  ) : (
                    // Feet and inches by tapping: two short lists beat two
                    // number boxes whose units only lived in their placeholders.
                    <View style={styles.heightPick}>
                      <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.heightLabel}>{t('Height')}</Text>
                      <View style={styles.toggle}>
                        {[3, 4, 5, 6, 7].map((feet) => {
                          const on = body.feet === String(feet);
                          return (
                            <Pressable
                              key={feet}
                              accessibilityRole="radio"
                              accessibilityLabel={t('{count} feet', { count: feet })}
                              accessibilityState={{ selected: on }}
                              onPress={() => {
                                tick();
                                updateBody({ ...body, feet: String(feet), inches: body.inches || '0' });
                              }}
                              style={[styles.toggleOption, on && styles.toggleOptionOn]}
                            >
                              <Text maxFontSizeMultiplier={PILL_SCALE} style={[styles.toggleLabel, on && styles.toggleLabelOn]}>{`${feet} ft`}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <View style={styles.inchGrid}>
                        {Array.from({ length: 12 }, (_, inches) => {
                          const on = body.feet !== '' && body.inches === String(inches);
                          return (
                            <Pressable
                              key={inches}
                              accessibilityRole="radio"
                              accessibilityLabel={tn(inches, '{count} inch', '{count} inches')}
                              accessibilityState={{ selected: on }}
                              onPress={() => {
                                tick();
                                updateBody({ ...body, inches: String(inches) });
                              }}
                              style={[styles.inchOption, on && styles.toggleOptionOn]}
                            >
                              <Text maxFontSizeMultiplier={PILL_SCALE} style={[styles.toggleLabel, on && styles.toggleLabelOn]}>{`${inches}″`}</Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  )}
                  {/* Labelled above, with an example inside, so it reads as a box to
                      type in rather than a button like the choices around it. */}
                  <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.heightLabel}>{t('Weight ({unit})', { unit: profile.weightUnit })}</Text>
                  <FInput
                    keyboardType="decimal-pad"
                    value={body.weight}
                    onChangeText={(value) => updateBody({ ...body, weight: decimal(value) })}
                    placeholder={t('Type it here, e.g. {example}', { example: profile.weightUnit === 'lb' ? 160 : 72 })}
                    accessibilityLabel={t('Weight in {unit}', { unit: profile.weightUnit })}
                  />
                </>,
              )
            : null}

          {stepId === 'goal'
            ? question(
                { eyebrow: t('Your goal'), title: t('What would you most like to do?'), count: GOAL_OPTIONS.length, wanted: 120 },
                <>
                  {/* No weight loss under 18: maintaining or building only (see calorieAdjustmentFor). */}
                  {GOAL_OPTIONS.filter((option) => !(isMinor(profile) && option.goal === 'lose')).map((option) => (
                    <FChoice
                      key={option.key}
                      label={option.label}
                      selected={goalChoice === option.goal && Boolean(profile.buildMuscle) === option.buildMuscle}
                      onPress={() =>
                        answer(() => {
                          setGoalChoice(option.goal);
                          onUpdate('buildMuscle', option.buildMuscle || undefined);
                          if (option.goal === 'maintain') {
                            // Holding steady: the goal is where they are, and there is no weight to ask for.
                            setGoalWeight(displayedWeight);
                            if (!profile.goalTargetDate) {
                              onUpdate('goalTargetDate', months[2]!.value);
                              const weeks = weeksUntil(months[2]!.value);
                              if (weeks !== undefined) onUpdate('goalWeeks', weeks);
                            }
                          }
                        }, sequenceFor(option.goal))
                      }
                    />
                  ))}
                </>,
              )
            : null}

          {stepId === 'target'
            ? question(
                {
                  eyebrow: t('Your goal'),
                  title: t('What weight are you aiming for?'),
                  sub: t('You’re at {weight} {unit} now.', { weight: displayedWeight, unit: profile.weightUnit }),
                  count: 3,
                  wanted: 100,
                },
                <>
                  <FInput
                    keyboardType="decimal-pad"
                    value={goalText}
                    onChangeText={(value) => {
                      const next = decimal(value);
                      setStepError(null);
                      setGoalText(next);
                      setGoalWeight(next === '' ? undefined : Number(next));
                    }}
                    placeholder={t('Goal weight ({unit})', { unit: profile.weightUnit })}
                    accessibilityLabel={t('Goal weight in {unit}', { unit: profile.weightUnit })}
                  />
                  <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.fieldLabel}>
                    {t('By when?')}
                    {/* Next waits for a month too; say so once the weight is in. */}
                    {goalNumber !== undefined && !(picked.target && profile.goalTargetDate) ? (
                      <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.fieldHint}>{`  ${t('Pick a month to go on.')}`}</Text>
                    ) : null}
                  </Text>
                  {/* The one sideways list: fifteen months in a row, swiped, never the page. */}
                  <ScrollView
                    horizontal
                    // Its own, as the page's does not reach a nested list: the
                    // first tap on a month with the number pad up only closed it.
                    keyboardShouldPersistTaps="handled"
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.chips}
                    style={styles.chipStrip}
                  >
                    {months.map((month) => {
                      const on = picked.target && profile.goalTargetDate === month.value;
                      return (
                        <Pressable
                          key={month.value}
                          accessibilityRole="button"
                          accessibilityState={{ selected: Boolean(on) }}
                          onPress={() => setGoalDate(month.value)}
                          style={[styles.chip, on && styles.chipOn]}
                        >
                          {/* Keyed on the pick, so iOS measures the label again when it
                              is picked: it kept the old width and clipped "Jan 2027". */}
                          <Text maxFontSizeMultiplier={PILL_SCALE} key={on ? 'on' : 'off'} numberOfLines={1} style={[styles.chipLabel, on && styles.chipLabelOn]}>
                            {month.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </>,
              )
            : null}

          {stepId === 'activity'
            ? question(
                {
                  eyebrow: t('Your days'),
                  title: t('Outside workouts, how active is your day?'),
                  count: 3,
                  // The detail line makes each answer taller than a plain one.
                  extraRoom: short ? 0 : 3 * (DETAILED_CHOICE - MIN_CHOICE),
                },
                <>
                  {ACTIVITY_OPTIONS.map((option) => (
                    <FChoice
                      key={option.value}
                      label={option.label}
                      detail={short ? undefined : option.detail}
                      style={short ? undefined : styles.choiceDetailed}
                      align="left"
                      selected={picked.activity && profile.activity === option.value}
                      onPress={() => answer(() => onUpdate('activity', option.value))}
                    />
                  ))}
                </>,
              )
            : null}

          {stepId === 'trainingDays'
            ? question(
                {
                  eyebrow: t('Your days'),
                  title: t('How many days a week will you train?'),
                  sub: t('{pet} gets stronger every time you do', { pet: PetName }),
                  count: TRAINING_DAY_OPTIONS.length,
                  columns: 2,
                },
                <Grid columns={2}>
                  {TRAINING_DAY_OPTIONS.map((option) => (
                    <FChoice
                      key={option.value}
                      label={option.label}
                      selected={picked.trainingDays && profile.trainingDaysPerWeek === option.value}
                      onPress={() => answer(() => onUpdate('trainingDaysPerWeek', option.value))}
                    />
                  ))}
                </Grid>,
              )
            : null}

          {stepId === 'careAreas'
            ? question(
                {
                  eyebrow: petName,
                  title: t('What should keep {pet} healthy?', { pet: petName }),
                  sub: t("Pick what you'll track. Anything you leave off never affects {pet}.", { pet: petName }),
                  count: CARE_AREAS.length,
                  // Two-line rows: room for them, so nothing scrolls.
                  // What the cards really take beyond the minimum: on an iPhone each
                  // two-line card with its stat line is about 104pt, and counting it
                  // as less let the pet keep room and push the last card off screen.
                  extraRoom: CARE_AREAS.length * (short ? 16 : 62),
                  wanted: 90,
                },
                <>
                  {CARE_AREAS.map((area) => (
                    <FChoice
                      key={area}
                      label={CARE_AREA_CHOICE[area].label}
                      detail={CARE_AREA_CHOICE[area].detail(petName)}
                      // Two lines everywhere; on a small phone it shrinks to fit them.
                      detailLines={2}
                      // The stat line goes on a small phone: what each one is matters more.
                      stats={short ? undefined : CARE_AREA_CHOICE[area].stats}
                      align="left"
                      selected={careAreas.includes(area)}
                      onPress={() => toggleCareArea(area)}
                      style={short ? styles.choiceCompact : styles.choiceTall}
                    />
                  ))}
                </>,
              )
            : null}

          {stepId === 'trainingTypes'
            ? question(
                {
                  eyebrow: t('Your days'),
                  title: t('What kind of training do you like?'),
                  sub: t('Pick any, or none yet'),
                  count: TRAINING_TYPE_OPTIONS.length,
                  columns: 2,
                },
                <Grid columns={2}>
                  {TRAINING_TYPE_OPTIONS.map((option) => (
                    <FChoice
                      key={option.value}
                      label={option.label}
                      selected={trainingTypes.includes(option.value)}
                      onPress={() => toggleTraining(option.value)}
                    />
                  ))}
                </Grid>,
              )
            : null}

          {stepId === 'steps'
            ? question(
                {
                  eyebrow: t('Your days'),
                  title: t('How many steps a day?'),
                  sub: t('Every one of them feeds {pet}', { pet: petName }),
                  count: STEP_GOAL_PRESETS.length + 1,
                },
                <>
                  {STEP_GOAL_PRESETS.map((steps) => (
                    <FChoice
                      key={steps}
                      label={t('{steps} steps', { steps: steps.toLocaleString(formatLocale()) })}
                      note={STEP_LABEL[steps]}
                      selected={picked.steps && stepGoal === steps}
                      onPress={() => answer(() => onStepGoalChange(steps))}
                    />
                  ))}
                  <FChoice label={t('Let Vitto choose')} onPress={() => answer(() => onStepGoalChange(suggestStepGoal(profile)))} />
                </>,
              )
            : null}

          {stepId === 'plan' ? (
            <View style={styles.fill}>
              {pet(petRoom(120, 64 + 330 + 50), t('You got this!'))}
              <View style={styles.planCard} testID="starter-plan">
                <View style={styles.planRings}>
                  {[0, 1, 2, 3, 4].map((n) => (
                    <View key={n} style={styles.planRing} />
                  ))}
                </View>
                {/* A 40-character name shrinks onto two lines rather than taking a third from the plan. */}
                <FitText maxFontSizeMultiplier={ONB_TITLE_SCALE} style={styles.planTitle} lines={2} minScale={0.7}>
                  {you ? t('{name}’s starter plan', { name: you }) : t('Your starter plan')}
                </FitText>
                <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.planSub}>{t('Try these easy goals with {pet}!', { pet: petName })}</Text>
                {/* Only what they asked their pet to care about: no step goal in the plan of someone who left Steps out. */}
                {cares('nutrition') ? (
                  <>
                    <PlanRow text={t('Eat about {calories} kcal a day', { calories: targets.calories.toLocaleString(formatLocale()) })} />
                    <PlanRow text={t('Get {grams}g of protein', { grams: targets.proteinGrams })} />
                  </>
                ) : null}
                {cares('movement') ? <PlanRow text={t('Walk {steps} steps', { steps: stepGoal.toLocaleString(formatLocale()) })} /> : null}
                {cares('training') ? (
                  <PlanRow
                    text={profile.trainingDaysPerWeek > 0 ? tn(profile.trainingDaysPerWeek, 'Train {count} day a week', 'Train {count} days a week') : t('Try one workout this week')}
                  />
                ) : null}
                {goalChoice !== 'maintain' && profile.goal !== 'maintain' && profile.targetWeightKg !== undefined ? (
                  <PlanRow
                    text={t('Reach {weight} {unit} by {month}', { weight: toDisplayWeight(profile.targetWeightKg), unit: profile.weightUnit, month: formatMonth(profile.goalTargetDate) })}
                    last
                  />
                ) : (
                  <PlanRow text={t('Hold steady around {weight} {unit}', { weight: displayedWeight, unit: profile.weightUnit })} last />
                )}
              </View>
              {/* The numbers are a starting point, not a contract. */}
              <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.planNote} testID="plan-change-anytime">
                {t('Estimates, not medical advice. Change them anytime in Settings.')}
              </Text>
            </View>
          ) : null}

          {stepId === 'plusPerks' ? (
            <View style={[styles.fill, styles.centred]}>
              <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.plusKicker}>Vitto Plus</Text>
              {/* Titles with the pet's name stay on two lines (the page is laid out for that) by shrinking for a long name. */}
              <FitText maxFontSizeMultiplier={ONB_TITLE_SCALE} style={styles.title} lines={2} minScale={0.7}>{t('Make {pet} truly yours', { pet: petName })}</FitText>
              {pet(petRoom(110, 80 + 300 + 90))}
              <View style={styles.perkList} testID="plus-perks">
                {[
                  { title: t('A personality of their own'), body: t('Sweet, savage, or a character you write.') },
                  { title: t('Snap a photo, get the macros'), body: t('Point your camera at a meal and Vitto counts it.') },
                  {
                    title: t('Talk more, and be remembered'),
                    body: t('{count} messages a day, and {pet} remembers your week.', { count: ai.TIER_LIMITS.plus.messagesPerDay, pet: petName }),
                  },
                ].map((perk) => (
                  <View key={perk.title} style={styles.perkRow}>
                    <View style={styles.perkTick}>
                      <Text maxFontSizeMultiplier={1} style={styles.perkTickMark}>✓</Text>
                    </View>
                    <View style={styles.perkText}>
                      <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.perkTitle}>{perk.title}</Text>
                      <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.perkBody}>{perk.body}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {stepId === 'plusOffer' && paywall ? (
            <View style={[styles.fill, styles.grows]} testID="plus-offer">
              {/* The page has no header (it is BARE), so its own way back, as every other step has. */}
              <View style={styles.offerBar}>
                <Pressable accessibilityRole="button" accessibilityLabel={t('Back')} onPress={back} hitSlop={12} style={styles.backButton}>
                  <Text maxFontSizeMultiplier={1} style={styles.backMark}>‹</Text>
                </Pressable>
                {/* Plain to see: small and grey, testers took the offer for a wall with no way past. */}
                <Pressable accessibilityRole="button" onPress={() => goNext('plusOffer')} hitSlop={12} style={styles.notNow} testID="plus-not-now">
                  <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE} style={styles.notNowLabel}>{t('Not now')}</Text>
                </Pressable>
              </View>
              {plusLoading ? (
                <ActivityIndicator color={F.green} style={styles.offerLoading} testID="plus-offer-loading" />
              ) : (
              <>
              <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.offerReady}>{trialDays !== null ? t('Your free trial is ready') : t('Everything your pet can be')}</Text>
              <Text maxFontSizeMultiplier={ONB_TITLE_SCALE} style={[styles.title, short && styles.titleShort]}>
                {trialDays !== null ? t('Start your {days}-day free trial', { days: trialDays }) : t('Get Vitto Plus')}
              </Text>
              {/* What Plus adds, the same table the Plus page in Settings shows. */}
              {/* Takes the page's spare height, so a tall phone shows a fuller
                  table rather than a blank band above the price; a short one
                  shows the rows that fit (see offerRows). */}
              <View
                style={styles.offerTable}
                onLayout={(event) => {
                  offerTableHeight.current = event.nativeEvent.layout.height;
                  fitOffer();
                }}
              >
                <PlusComparison compact fill maxRows={offerRows ?? undefined} />
                {offerRows !== null && offerRows < PLUS_COMPARISON_ROWS ? (
                  <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.offerMore}>
                    {tn(PLUS_COMPARISON_ROWS - offerRows, '+ {count} more with Plus', '+ {count} more with Plus')}
                  </Text>
                ) : null}
              </View>
              {trialDays !== null ? (
              // Three stops across, not stacked: under the table they fit on
              // the screen with it, so nothing on the page needs a scroll.
              <View style={styles.trialSteps} testID="trial-steps">
                <View style={styles.trialRail} />
                {[
                  { title: t('Today'), body: t('Full access, free'), filled: true },
                  { title: t('Day {day}', { day: reminderDay ?? trialDays }), body: t('A reminder before it ends') },
                  {
                    title: t('Day {day}', { day: trialDays }),
                    body: t('{price} / year from {date}', {
                      price: yearly.price,
                      date: new Date(Date.now() + trialDays * 86_400_000).toLocaleDateString(formatLocale(), { month: 'short', day: 'numeric' }),
                    }),
                  },
                ].map((row) => (
                  <View key={row.title} style={styles.trialStep}>
                    <View style={[styles.timelineMark, styles.trialMark, row.filled && styles.timelineMarkOn]} />
                    <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE} style={styles.trialStepTitle}>{row.title}</Text>
                    <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE} style={styles.trialStepBody}>{row.body}</Text>
                  </View>
                ))}
              </View>
              ) : null}
              </>
              )}
              {paywall.isDevAccount ? <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.hint}>Dev account: Plus is always on here.</Text> : null}
              {plusStatus?.mode === 'test' ? <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.hint}>Test mode: no real payment is taken.</Text> : null}
            </View>
          ) : null}

          {stepId === 'personality' ? (
            <View style={styles.fill}>
              <FitText maxFontSizeMultiplier={ONB_TITLE_SCALE} style={[styles.title, short && styles.titleShort]} lines={2} minScale={0.7}>
                {t('Choose a personality for {pet}', { pet: petName })}
              </FitText>
              {!short ? <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.sub}>{t('Their personality: how they talk to you. Fine-tune it any time in Settings.')}</Text> : null}
              <View style={styles.choices}>
                <Grid columns={2}>
                  {personalities.map((option) => (
                    <FChoice
                      key={option.value}
                      label={option.label}
                      selected={Boolean(picked.personality) && personality === option.value}
                      onPress={() => {
                        tick();
                        pick('personality');
                        onPersonalityChange(option.value);
                        // The base's own slider positions; fine-tuning is for later, in Settings.
                        onDialsChange(companion.dialsFor(option.value));
                      }}
                    />
                  ))}
                </Grid>
              </View>
              {picked.personality && personality === 'custom' && profile.age >= MATURE_PERSONALITY_AGE ? (
                <View style={styles.personaBox}>
                  <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.fieldLabel}>{t('Who are they?')}</Text>
                  <FInput
                    multiline
                    style={styles.persona}
                    value={persona}
                    onChangeText={(value) => onPersonaChange(value.slice(0, PERSONA_MAX_LENGTH))}
                    placeholder={t('A grumpy old pirate who secretly adores us')}
                    // Return closes the keyboard rather than starting a new line.
                    returnKeyType="done"
                    submitBehavior="blurAndSubmit"
                    onSubmitEditing={() => Keyboard.dismiss()}
                    maxLength={PERSONA_MAX_LENGTH}
                    accessibilityLabel={t('Their character')}
                  />
                </View>
              ) : preview ? (
                <View style={styles.previewCard} testID={`personality-preview-${personality}`}>
                  <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.previewAbout}>{preview.about}</Text>
                  {preview.sample ? <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.previewQuote}>{t('“{quote}”', { quote: preview.sample })}</Text> : null}
                </View>
              ) : null}
            </View>
          ) : null}

          {stepId === 'notifications' ? (
            <View style={[styles.fill, styles.centred]}>
              <FitText maxFontSizeMultiplier={ONB_TITLE_SCALE} style={styles.title} lines={2} minScale={0.7}>{t('Get reminders from {pet}', { pet: petName })}</FitText>
              <View style={styles.notification}>
                <View style={styles.notificationIcon}>
                  <SpriteFrame sheet={sheetByBreed(breed)} frame={portraitFrame(sheetByBreed(breed))} size={58} />
                </View>
                <View style={styles.notificationText}>
                  {/* A long name shrinks a touch rather than breaking mid-word on a 320pt phone. */}
                  <FitText maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.notificationTitle}>{t('From {pet}', { pet: PetName })}</FitText>
                  <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.notificationBody}>{t('A quick walk would make my whole day!')}</Text>
                </View>
                <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.notificationTime}>{tx('how long ago a notification arrived', 'now')}</Text>
              </View>
              {pet(petRoom(180, 80 + 100))}
            </View>
          ) : null}

          {stepId === 'health' ? (
            <View style={[styles.fill, styles.centred]}>
              <Text maxFontSizeMultiplier={ONB_TITLE_SCALE} style={styles.title}>{t('Connect Apple Health')}</Text>
              <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.sub}>{t('So {pet} is looked after even on days you forget to log.', { pet: petName })}</Text>
              <View style={styles.healthList}>
                {HEALTH_FEEDS.map((feed) => (
                  <View key={feed.label} style={styles.healthRow}>
                    <View style={styles.healthDot} />
                    <View style={styles.healthText}>
                      <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.healthLabel}>{feed.label}</Text>
                      <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.healthDetail}>{feed.detail}</Text>
                    </View>
                  </View>
                ))}
              </View>
              {pet(petRoom(150, 80 + 240))}
            </View>
          ) : null}

          {stepId === 'dayOne' ? (
            <View style={[styles.fill, styles.centred]}>
              <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.dayKicker}>{t('Day {day}', { day: 1 })}</Text>
              <Text maxFontSizeMultiplier={ONB_TITLE_SCALE} style={styles.title}>{t('Happy {weekday}!', { weekday: new Date().toLocaleDateString(formatLocale(), { weekday: 'long' }) })}</Text>
              {pet(petRoom(190, 80 + 230))}
              <View style={styles.dayCard}>
                <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.dayCardKicker}>{t('A gentle reminder')}</Text>
                <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.dayCardTitle}>{t('Good things take time.')}</Text>
                <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.dayCardBody}>{survival.detail}</Text>
              </View>
            </View>
          ) : null}
        </Animated.View>
        </ScrollView>
      </View>

      <View style={[styles.footer, { backgroundColor: F.bg }, keyboardUp && styles.footerOverKeyboard]}>
        <View style={styles.footerInner}>
          {(stepError ?? error) ? <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.error}>{stepError ?? error}</Text> : null}
          {stepId === 'plusOffer' && plusLoading ? (
            <FButton label={t('Loading')} busy disabled onPress={() => {}} />
          ) : stepId === 'plusOffer' ? (
            <>
              <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE} style={styles.offerPrice}>
                {trialDays !== null
                  ? yearly.note
                    ? tRich('{days} days free, then {yearlyPrice} ({note})', { yearlyPrice }, { days: trialDays, note: yearly.note.toLowerCase() })
                    : tRich('{days} days free, then {yearlyPrice}', { yearlyPrice }, { days: trialDays })
                  : yearly.note
                    ? tRich('{yearlyPrice} ({note})', { yearlyPrice }, { note: yearly.note.toLowerCase() })
                    : yearlyPrice}
              </Text>
              <FButton
                label={trialDays !== null ? t('Start my free trial') : t('Get Plus yearly')}
                busy={plusBusy === 'yearly'}
                disabled={plusBusy !== null}
                onPress={() => void buyPlus('yearly')}
              />
              <Pressable
                accessibilityRole="button"
                onPress={() => void buyPlus('monthly')}
                disabled={plusBusy !== null}
                style={styles.linkRow}
              >
                <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE} style={styles.linkLarge}>
                  {trialDays !== null ? t('Or {price} a month, no trial', { price: monthly.price }) : t('Or {price} a month', { price: monthly.price })}
                </Text>
              </Pressable>
              {/* What the App Store requires on any screen that sells a subscription. */}
              <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE} style={styles.offerLegal}>
                {/* The links on a line of their own, never broken across two. */}
                {LEGAL_LINKS.privacy
                  ? tRich('Renews automatically. Cancel anytime in Settings.\n{terms} · {privacy}', {
                      terms: (
                        <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE} style={styles.offerLegalLink} accessibilityRole="link" onPress={() => void Linking.openURL(LEGAL_LINKS.terms)}>
                          {t('Terms')}
                        </Text>
                      ),
                      privacy: (
                        <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE}
                          style={styles.offerLegalLink}
                          accessibilityRole="link"
                          onPress={() => void Linking.openURL(LEGAL_LINKS.privacy!)}
                        >
                          {t('Privacy')}
                        </Text>
                      ),
                    })
                  : tRich('Renews automatically. Cancel anytime in Settings.\n{terms}', {
                      terms: (
                        <Text maxFontSizeMultiplier={OFFER_FOOTER_SCALE} style={styles.offerLegalLink} accessibilityRole="link" onPress={() => void Linking.openURL(LEGAL_LINKS.terms)}>
                          {t('Terms')}
                        </Text>
                      ),
                    })}
              </Text>
            </>
          ) : stepId === 'notifications' ? (
            <>
              <FButton
                label={t('Turn on notifications')}
                busy={notificationsBusy}
                onPress={() => {
                  thump();
                  setNotificationsBusy(true);
                  void (onEnableNotifications?.() ?? Promise.resolve(false))
                    .catch(() => false)
                    .then(async (on) => {
                      const pending = trialReminder.current;
                      if (on && pending) {
                        await Promise.resolve(scheduleTrialReminder(pending.reminderDay, pending.trialDays, { ask: false })).catch(() => {});
                      }
                    })
                    .finally(() => {
                      setNotificationsBusy(false);
                      goNext('notifications');
                    });
                }}
              />
              <FButton label={t('Maybe later')} tone="secondary" onPress={() => goNext('notifications')} />
            </>
          ) : stepId === 'health' ? (
            <>
              <FButton
                label={t('Connect Apple Health')}
                busy={healthBusy}
                onPress={() => {
                  thump();
                  setHealthBusy(true);
                  void (onConnectHealth?.() ?? Promise.resolve(false))
                    .catch(() => false)
                    .finally(() => {
                      setHealthBusy(false);
                      goNext('health');
                    });
                }}
              />
              <FButton label={t('Maybe later')} tone="secondary" onPress={() => goNext('health')} />
            </>
          ) : footer ? (
            <>
              <FButton label={footer.label} busy={busy || claiming} disabled={footer.disabled} onPress={() => void advance()} />
              {stepId === 'yourName' && footer.disabled ? (
                <Pressable accessibilityRole="button" onPress={() => goNext()} style={styles.linkRow}>
                  <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.linkLarge}>{t('Skip')}</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/**
 * The pet's speech bubble: as wide as what it says, centred over the pet with
 * its tail pointing straight down at them, and popping in as each new line is
 * said. (It was a full-width grey band with its tail off to the left, which
 * read as a banner rather than the pet talking.)
 */
function Bubble({ children, tail = true }: { children: ReactNode; tail?: boolean }) {
  const reduced = useReducedMotion();
  const pop = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  const said = typeof children === 'string' ? children : undefined;
  useEffect(() => {
    if (reduced) return;
    pop.setValue(0);
    Animated.spring(pop, { toValue: 1, speed: 14, bounciness: 9, useNativeDriver: Platform.OS !== 'web' }).start();
  }, [said, reduced, pop]);
  return (
    <Animated.View
      style={[
        styles.bubble,
        {
          opacity: pop.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }),
          // Grows out of the tail, toward the pet, not from the bubble's middle.
          transform: [
            { translateY: pop.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
            { scale: pop.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) },
          ],
        },
      ]}
      accessibilityRole="text"
    >
      <View style={styles.bubbleBox}>
        {/* Grows with the reader's text size, but not past where a long line still fits above the pet. */}
        <Text style={styles.bubbleText} maxFontSizeMultiplier={1.4}>{children}</Text>
      </View>
      {/* In the flow under the box, centred by layout: no percentages or
          offsets to fall out of place as the bubble resizes. Pulled up so its
          middle sits on the box's bottom edge, where its fill covers that bit
          of outline and its two edges run on from it. */}
      {tail ? <View style={styles.bubbleTail} /> : null}
    </Animated.View>
  );
}

/** Answers in rows of `columns`, every row sharing the height the page can give. */
function Grid({ columns, children }: { columns: number; children: ReactNode }) {
  const items = (Array.isArray(children) ? children : [children]).flat().filter(Boolean);
  const { fontScale } = useWindowDimensions();
  const big = bigText(fontScale);
  // At the accessibility text sizes the answers stack in one column, as iOS's
  // own layouts do: side by side, "Weightlifting" no longer fit half the width.
  const perRow = fontScale >= ACCESSIBILITY_TEXT ? 1 : columns;
  const rows: ReactNode[][] = [];
  for (let i = 0; i < items.length; i += perRow) rows.push(items.slice(i, i + perRow));
  return (
    <>
      {rows.map((row, n) => (
        <View key={n} style={[styles.gridRow, big && styles.gridRowBigText]}>
          {row.map((item, m) => (
            <View key={m} style={styles.gridCell}>
              {item}
            </View>
          ))}
        </View>
      ))}
    </>
  );
}

/** A big rounded answer: grey edge, coral edge and a tick once chosen. It shrinks to fit a long list. */
function FChoice({
  label,
  detail,
  detailLines = 1,
  stats,
  note,
  selected,
  align = 'center',
  onPress,
  style,
}: {
  label: string;
  detail?: string;
  /** How many lines the detail may take; one by default, for the tight grids. */
  detailLines?: number;
  /** A short coral line under the detail: what it raises, "Strength · Energy". */
  stats?: string;
  note?: string;
  selected?: boolean;
  align?: 'center' | 'left';
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const centred = align === 'center' && !note && !detail;
  const big = bigText(useWindowDimensions().fontScale);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(selected) }}
      onPress={onPress}
      style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed, style, big && styles.choiceBigText]}
    >
      <View style={[styles.choiceText, centred && styles.choiceTextCentred]}>
        {/* Never "…" and never a word broken in two ("Weightliftin / g"): a
            label too long for its lines shrinks to fit (see FitText). */}
        <FitText maxFontSizeMultiplier={ONB_TEXT_SCALE}
          style={[
            styles.choiceLabel,
            !centred && styles.choiceLabelLeft,
            selected && styles.choiceLabelOn,
          ]}
          lines={big ? 3 : 2}
        >
          {label}
        </FitText>
        {detail ? (
          <FitText maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.choiceDetail} lines={big ? detailLines + 2 : detailLines}>
            {detail}
          </FitText>
        ) : null}
        {stats ? <FitText maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.choiceStats}>{stats}</FitText> : null}
      </View>
      {/* A word or two, written to fit beside any label: no shrinking needed, and
          held at its own width so the label gives way (on web it was squeezed onto two lines). */}
      {note ? <Text maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.choiceNote}>{note}</Text> : null}
      {/* Picked shows as the coral outline alone: a tick beside the label took
          its room and made longer labels shrink to fit. */}
    </Pressable>
  );
}

/** The chunky button: a solid face over a darker lip, which it presses down into. */

/** What the free app does, against what Plus adds. */
function PlanRow({ text, last }: { text: string; last?: boolean }) {
  const big = bigText(useWindowDimensions().fontScale);
  return (
    <View style={[styles.planRow, !last && styles.planRowRuled, big && styles.planRowBigText]}>
      <View style={styles.planDot} />
      <FitText maxFontSizeMultiplier={ONB_TEXT_SCALE} style={styles.planText} lines={2} containerStyle={styles.planTextBox}>
        {text}
      </FitText>
    </View>
  );
}

/** The bubble's outline, and its tail's side: the tail's sums depend on both. */
const BUBBLE_EDGE = 2;
const BUBBLE_TAIL = 16;

/**
 * Room above each page: just under the status bar, whatever the phone. It was
 * a flat 56 (right for a notch or Dynamic Island), which on an SE's 20pt status
 * bar left 36pt empty above every page, the room the Plus offer ran short of.
 * Read once, without a provider: the status bar does not move in onboarding.
 */
const TOP_INSET = initialWindowMetrics?.insets.top;
const HEADER_TOP = TOP_INSET === undefined ? 56 : Math.min(56, Math.max(20, TOP_INSET) + 6);

/**
 * Room under the buttons for the home indicator: 24 where there is one, a
 * little where there is not (an SE, with its home button), rather than 24 on
 * every phone.
 */
const BOTTOM_INSET = initialWindowMetrics?.insets.bottom;
const HOME_INDICATOR_INSET =
  BOTTOM_INSET === undefined ? (Platform.OS === 'ios' ? 24 : 12) : Math.min(24, Math.max(4, BOTTOM_INSET));
const MAX_WIDTH = 560;

const styles = themedStyles(() => {
  const F = palette();
  const dark = getColorScheme() === 'dark';
  return {
    screen: { flex: 1 },
    header: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingTop: HEADER_TOP, paddingHorizontal: 18, paddingBottom: 4 },
    headerEnd: { justifyContent: 'flex-end' },
    headerSpacer: { height: HEADER_TOP },
    headerBalance: { width: 12 },
    backButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: F.soft },
    backMark: { fontFamily: FONT.medium, fontSize: 32, lineHeight: 40, color: F.sub, marginTop: -3, marginLeft: -2 },
    progressTrack: { flex: 1, height: 16, borderRadius: 8, backgroundColor: F.soft, overflow: 'hidden' },
    progressFill: { height: 16, borderRadius: 8, backgroundColor: F.green },
    progressShine: {
      position: 'absolute',
      top: 4,
      left: 8,
      right: 8,
      height: 4,
      borderRadius: 2,
      backgroundColor: 'rgba(255,255,255,0.35)',
    },

    // The page: a fixed area, measured, that nothing scrolls inside.
    area: { flex: 1, paddingHorizontal: 20, paddingTop: 6, paddingBottom: 4, overflow: 'hidden' },
    page: { flex: 1, width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
    pageScroll: { flexGrow: 1 },
    // At least the screen, and as tall as its content beyond that, so a page
    // that scrolls (the Plus offer) is not squeezed to the screen and clipped.
    grows: { flexGrow: 1, flexShrink: 0, flexBasis: 'auto' },
    fill: { flex: 1, minHeight: 0 },
    centred: { alignItems: 'center', justifyContent: 'center' },
    row: { flexDirection: 'row', gap: 12, alignSelf: 'stretch' },
    rowSpaced: { marginTop: 12 },
    rowItem: { flex: 1 },

    eyebrow: {
      fontFamily: FONT.medium,
      fontSize: 14,
      lineHeight: 20,
      letterSpacing: 1.6,
      textTransform: 'uppercase',
      color: F.sub,
      textAlign: 'center',
    },
    title: { fontFamily: FONT.bold, fontSize: 26, lineHeight: 32, color: F.text, textAlign: 'center', marginTop: 6 },
    titleShort: { fontSize: 22, lineHeight: 28 },
    question: { fontFamily: FONT.bold, fontSize: 23, lineHeight: 29, color: F.text, textAlign: 'center', marginTop: 4 },
    questionShort: { fontSize: 20, lineHeight: 26 },
    sub: { fontFamily: FONT.regular, fontSize: 16, lineHeight: 22, color: F.sub, textAlign: 'center', marginTop: 4 },
    hint: { fontFamily: FONT.regular, fontSize: 15, lineHeight: 20, color: F.sub, textAlign: 'center', marginTop: 10 },
    fieldLabel: { fontFamily: FONT.medium, fontSize: 16, lineHeight: 21, color: F.text, marginTop: 4 },
    fieldHint: { fontFamily: FONT.regular, fontSize: 14, color: F.sub },
    link: { fontFamily: FONT.medium, fontSize: 15, lineHeight: 20, color: F.sub },
    linkLarge: { fontFamily: FONT.medium, fontSize: 17, lineHeight: 22, color: F.sub, textAlign: 'center' },
    linkRow: { alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingVertical: 10 },
    error: { fontFamily: FONT.medium, fontSize: 14, lineHeight: 19, color: colors.danger, textAlign: 'center' },

    welcomePets: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', marginBottom: 6 },
    welcomePet: { marginHorizontal: -14 },
    welcomePetMiddle: { zIndex: 1 },
    chosenName: { fontFamily: FONT.semibold, fontSize: 18, lineHeight: 24, color: F.text },
    mystery: {
      width: 110,
      height: 110,
      borderRadius: 55,
      backgroundColor: F.soft,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 3,
      borderColor: F.border,
      borderStyle: 'dashed',
    },
    mysteryMark: { fontFamily: FONT.bold, fontSize: 46, lineHeight: 56, color: F.sub },
    petGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginBottom: 6 },
    petTile: {
      borderRadius: 18,
      borderWidth: 2,
      borderColor: F.border,
      backgroundColor: F.bg,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },

    // Under the words around it: the pet's glow spills over the label above and
    // the question below, and has to sit behind them, not tint them.
    petArea: { alignItems: 'center', alignSelf: 'stretch', marginTop: 4, zIndex: -1 },
    // Full width, so the pet's soft glow fades out instead of stopping at a box edge.
    petPress: { alignSelf: 'stretch' },
    // Not clipped: the glow is 1.6 times the pet (PetAura), and this box is only
    // as tall as the pet, so clipping cut it off flat above and below.
    petStage: { backgroundColor: 'transparent', alignSelf: 'stretch', overflow: 'visible' },
    // The bubble and its tail as one column, as wide as the words.
    bubble: { alignSelf: 'center', alignItems: 'center', maxWidth: '88%', marginBottom: 6 },
    bubbleBox: {
      backgroundColor: F.bg,
      borderRadius: 22,
      borderWidth: BUBBLE_EDGE,
      borderColor: F.softEdge,
      paddingHorizontal: 20,
      paddingVertical: 12,
    },
    bubbleText: { fontFamily: FONT.semibold, fontSize: 17, lineHeight: 23, color: F.text, textAlign: 'center' },
    // A square turned on its corner, edged on its two lower sides only (the V),
    // its middle on the middle of the box's bottom edge: its fill hides that
    // stretch of outline and the V's arms meet the outline exactly there.
    bubbleTail: {
      width: BUBBLE_TAIL,
      height: BUBBLE_TAIL,
      marginTop: -(BUBBLE_TAIL / 2 + BUBBLE_EDGE / 2),
      borderRightWidth: BUBBLE_EDGE,
      borderBottomWidth: BUBBLE_EDGE,
      borderBottomRightRadius: 3,
      borderColor: F.softEdge,
      backgroundColor: F.bg,
      transform: [{ rotate: '45deg' }],
    },

    // Answers: a column that hands each row an equal share, down to MIN_CHOICE.
    choices: { flex: 1, minHeight: 0, marginTop: 14, gap: CHOICE_GAP },
    questionPage: { justifyContent: 'center' },
    // As tall as its answers (shrinking them if the page is short), never taller.
    questionChoices: { flexShrink: 1, minHeight: 0, marginTop: 14, gap: CHOICE_GAP },
    choicesBigText: { flexShrink: 0 },
    gridRow: { flexDirection: 'row', gap: CHOICE_GAP, flexBasis: 64, flexShrink: 1, flexGrow: 0, minHeight: MIN_CHOICE, maxHeight: 68 },
    gridRowBigText: { flexBasis: 'auto', flexShrink: 0, maxHeight: 10000 },
    gridCell: { flex: 1 },
    // A choice with a two-line detail under its label.
    choiceCompact: { flexBasis: 70, maxHeight: 84, paddingVertical: 8 },
    // A label and one line of detail: never shrunk below room for both, or on
    // a phone the text met the border top and bottom.
    choiceDetailed: { flexBasis: 72, minHeight: DETAILED_CHOICE, maxHeight: 80, paddingVertical: 8 },
    choiceTall: { flexBasis: 92, maxHeight: 104, paddingVertical: 10 },
    // Big text: as tall as the words need, never squeezed (the page scrolls).
    choiceBigText: { flexBasis: 'auto', flexShrink: 0, flexGrow: 1, maxHeight: 10000, paddingVertical: 12 },
    choice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      flexBasis: 64,
      flexShrink: 1,
      flexGrow: 0,
      minHeight: MIN_CHOICE,
      maxHeight: 72,
      paddingHorizontal: 18,
      borderRadius: 22,
      borderWidth: 2,
      borderColor: F.border,
      backgroundColor: F.bg,
    },
    // A point less padding for the point more border, so picking never nudges the text.
    // The same coral highlight the toggles and chips use: outline and a pale coral fill.
    selected: { borderColor: F.green, borderWidth: 3, paddingHorizontal: 17, backgroundColor: F.greenPale },
    pressed: { transform: [{ scale: 0.98 }] },
    choiceText: { flex: 1 },
    choiceTextCentred: { alignItems: 'center' },
    choiceLabel: { fontFamily: FONT.medium, fontSize: 18, lineHeight: 23, color: F.text, textAlign: 'center' },
    choiceLabelLeft: { textAlign: 'left' },
    choiceLabelOn: { fontFamily: FONT.semibold },
    choiceDetail: { fontFamily: FONT.regular, fontSize: 14, lineHeight: 18, color: F.sub, marginTop: 1 },
    // What a choice raises, in the accent, so it reads as a reward.
    choiceStats: { fontFamily: FONT.bold, fontSize: 12, lineHeight: 16, letterSpacing: 0.2, color: F.green, marginTop: 3 },
    choiceNote: { fontFamily: FONT.regular, fontSize: 15, lineHeight: 20, color: F.sub, flexShrink: 0, textAlign: 'right' },

    toggle: { flexDirection: 'row', gap: 10 },
    heightPick: { alignSelf: 'stretch', gap: 8 },
    heightLabel: { fontFamily: FONT.semibold, fontSize: 15, lineHeight: 20, color: F.text },
    inchGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    inchOption: {
      width: '14%',
      flexGrow: 1,
      height: 42,
      borderRadius: 21,
      borderWidth: 2,
      borderColor: F.border,
      backgroundColor: F.input,
      alignItems: 'center',
      justifyContent: 'center',
    },
    toggleOption: {
      flex: 1,
      height: 46,
      borderRadius: 23,
      borderWidth: 2,
      borderColor: F.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    toggleOptionOn: { borderColor: F.green, backgroundColor: F.greenPale },
    toggleLabel: { fontFamily: FONT.medium, fontSize: 16, lineHeight: 21, color: F.sub },
    toggleLabelOn: { color: F.text, fontFamily: FONT.semibold },

    persona: { height: 96, fontSize: 16, textAlign: 'left', paddingTop: 12, textAlignVertical: 'top', lineHeight: 22 },
    personaBox: { marginTop: 10, gap: 6 },
    chipStrip: { flexGrow: 0 },
    chips: { flexDirection: 'row', gap: 10, paddingRight: 24, paddingVertical: 2 },
    chip: {
      height: 46,
      paddingHorizontal: 18,
      borderRadius: 23,
      borderWidth: 2,
      borderColor: F.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipOn: { borderColor: F.green, backgroundColor: F.greenPale },
    chipLabel: { fontFamily: FONT.medium, fontSize: 16, lineHeight: 21, color: F.sub, flexShrink: 0 },
    chipLabelOn: { color: F.text },

    join: { alignSelf: 'stretch', marginTop: 14, gap: 10 },

    previewCard: { marginTop: 12, padding: 16, borderRadius: 22, backgroundColor: F.greenPale, gap: 6 },
    previewAbout: { fontFamily: FONT.regular, fontSize: 15, lineHeight: 21, color: F.text },
    previewQuote: { fontFamily: FONT.medium, fontSize: 16, lineHeight: 22, color: F.text, fontStyle: 'italic' },

    plusKicker: {
      fontFamily: FONT.semibold,
      fontSize: 14,
      lineHeight: 19,
      letterSpacing: 1.6,
      textTransform: 'uppercase',
      color: '#f29b0f',
    },
    perkList: { alignSelf: 'stretch', marginTop: 8, gap: 10 },
    perkRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 14, borderRadius: 20, backgroundColor: F.soft },
    perkTick: { width: 24, height: 24, borderRadius: 12, backgroundColor: F.green, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
    perkTickMark: { fontFamily: FONT.semibold, fontSize: 14, lineHeight: 18, color: '#ffffff' },
    perkText: { flex: 1 },
    perkTitle: { fontFamily: FONT.semibold, fontSize: 17, lineHeight: 22, color: F.text },
    perkBody: { fontFamily: FONT.regular, fontSize: 15, lineHeight: 20, color: F.sub, marginTop: 2 },

    offerTable: { flexGrow: 1, justifyContent: 'center', marginTop: 10, marginBottom: 14 },
    offerMore: { fontFamily: FONT.medium, fontSize: 14, lineHeight: 19, color: F.sub, textAlign: 'center', marginTop: 6 },
    notNow: { minHeight: 36, paddingHorizontal: 14, borderRadius: 18, justifyContent: 'center', backgroundColor: F.soft },
    notNowLabel: { fontFamily: FONT.medium, fontSize: 16, lineHeight: 20, color: F.text },
    offerBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
    offerLoading: { marginTop: 80 },
    offerReady: { fontFamily: FONT.semibold, fontSize: 16, lineHeight: 21, color: F.green, textAlign: 'center', marginTop: 4 },
    timeline: { marginTop: 16, gap: 14 },
    trialSteps: { flexDirection: 'row', gap: 8 },
    // Through the middle of the three marks, behind them.
    trialRail: { position: 'absolute', left: '16%', right: '16%', top: 8, height: 4, borderRadius: 2, backgroundColor: F.greenPale },
    trialStep: { flex: 1, alignItems: 'center' },
    trialMark: { width: 20, height: 20, borderRadius: 10, borderWidth: 4 },
    trialStepTitle: { fontFamily: FONT.bold, fontSize: 15, lineHeight: 19, color: F.text, marginTop: 6 },
    trialStepBody: { fontFamily: FONT.regular, fontSize: 13, lineHeight: 17, color: F.sub, textAlign: 'center' },
    timelineBar: { position: 'absolute', left: 11, top: 10, bottom: 10, width: 6, borderRadius: 3, backgroundColor: F.greenPale },
    timelineRow: { flexDirection: 'row', gap: 16, alignItems: 'flex-start' },
    timelineMarkWrap: { width: 28, paddingTop: 2, alignItems: 'center' },
    timelineMark: { width: 22, height: 22, borderRadius: 11, borderWidth: 4, borderColor: F.green, backgroundColor: F.bg },
    timelineMarkOn: { backgroundColor: F.green },
    timelineText: { flex: 1 },
    timelineTitle: { fontFamily: FONT.bold, fontSize: 18, lineHeight: 23, color: F.text },
    timelineBody: { fontFamily: FONT.regular, fontSize: 15, lineHeight: 20, color: F.sub, marginTop: 1 },
    offerPrice: { fontFamily: FONT.regular, fontSize: 15, lineHeight: 21, color: F.text, textAlign: 'center' },
    offerPriceStrong: { fontFamily: FONT.bold },
    offerLegal: { fontFamily: FONT.regular, fontSize: 12, lineHeight: 17, color: F.sub, textAlign: 'center' },
    offerLegalLink: { textDecorationLine: 'underline' },

    planCard: {
      flexShrink: 1,
      marginTop: 18,
      paddingTop: 24,
      paddingHorizontal: 18,
      paddingBottom: 6,
      borderRadius: 26,
      backgroundColor: dark ? colors.yellow : '#fdf6e8',
      borderWidth: 2,
      borderColor: dark ? colors.hairline : '#f3e7c9',
    },
    planRings: { position: 'absolute', top: -13, left: 34, right: 34, flexDirection: 'row', justifyContent: 'space-between' },
    planRing: { width: 12, height: 26, borderRadius: 6, backgroundColor: '#e2c46e' },
    planTitle: { fontFamily: FONT.bold, fontSize: 21, lineHeight: 27, color: F.text, textAlign: 'center' },
    planNote: { fontFamily: FONT.regular, fontSize: 14, lineHeight: 19, color: F.sub, textAlign: 'center', marginTop: 12, paddingHorizontal: 8 },
    planSub: {
      fontFamily: FONT.regular,
      fontSize: 15,
      lineHeight: 20,
      color: '#a39363',
      textAlign: 'center',
      marginTop: 2,
      marginBottom: 4,
    },
    planRow: { flexDirection: 'row', alignItems: 'center', gap: 14, flexBasis: 48, flexShrink: 1, minHeight: 34 },
    // Big text: each goal as tall as its lines, off the rules (the page scrolls).
    planRowBigText: { flexBasis: 'auto', flexShrink: 0, paddingVertical: 10 },
    planRowRuled: { borderBottomWidth: 1.5, borderBottomColor: dark ? colors.hairline : '#f3e7c9' },
    planDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: F.green },
    planTextBox: { flex: 1 },
    planText: { fontFamily: FONT.medium, fontSize: 17, lineHeight: 22, color: F.text },

    notification: {
      alignSelf: 'stretch',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      marginTop: 18,
      padding: 14,
      borderRadius: 24,
      backgroundColor: F.soft,
    },
    notificationIcon: {
      width: 50,
      height: 50,
      borderRadius: 12,
      backgroundColor: colors.tile,
      alignItems: 'center',
      justifyContent: 'flex-end',
      overflow: 'hidden',
    },
    notificationText: { flex: 1 },
    healthList: { alignSelf: 'stretch', marginTop: 18, padding: 16, gap: 12, borderRadius: 24, backgroundColor: F.soft },
    healthRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    healthDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: F.green },
    healthText: { flex: 1 },
    healthLabel: { fontFamily: FONT.semibold, fontSize: 16, lineHeight: 21, color: F.text },
    healthDetail: { fontFamily: FONT.regular, fontSize: 14, lineHeight: 19, color: F.sub },
    notificationTitle: { fontFamily: FONT.semibold, fontSize: 16, lineHeight: 21, color: F.text },
    notificationBody: { fontFamily: FONT.regular, fontSize: 15, lineHeight: 20, color: F.text, marginTop: 1 },
    notificationTime: { fontFamily: FONT.regular, fontSize: 13, lineHeight: 17, color: F.sub, alignSelf: 'flex-start', flexShrink: 0 },

    dayKicker: { fontFamily: FONT.medium, fontSize: 15, lineHeight: 20, letterSpacing: 1.6, textTransform: 'uppercase', color: F.sub },
    dayCard: {
      alignSelf: 'stretch',
      marginTop: 8,
      padding: 18,
      borderRadius: 26,
      backgroundColor: dark ? colors.yellow : '#ffe9a6',
      borderWidth: 7,
      borderColor: dark ? colors.card : '#ffffff',
      alignItems: 'center',
      gap: 4,
      shadowColor: '#000000',
      shadowOpacity: 0.08,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      transform: [{ rotate: '-2deg' }],
    },
    dayCardKicker: {
      fontFamily: FONT.medium,
      fontSize: 12,
      lineHeight: 16,
      letterSpacing: 1.4,
      textTransform: 'uppercase',
      color: '#8a6d1d',
    },
    dayCardTitle: { fontFamily: FONT.bold, fontSize: 26, lineHeight: 32, color: '#f29b0f', textAlign: 'center' },
    dayCardBody: {
      fontFamily: FONT.regular,
      fontSize: 14,
      lineHeight: 20,
      color: dark ? colors.inkSoft : '#5c5440',
      textAlign: 'center',
      marginTop: 2,
    },

    footer: { paddingHorizontal: 30, paddingTop: 8, paddingBottom: HOME_INDICATOR_INSET + 8 },
    // The keyboard covers the home indicator, so its inset is room wasted.
    footerOverKeyboard: { paddingBottom: 8 },
    footerInner: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', gap: 10 },

  };
});
