import { useState, type ComponentProps } from 'react';
import { Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { PROFILE_SURVEY_DEFAULTS, type BodyProfile } from '@vitto/core';
import { FitText } from '../components/FitText';
import { OnboardingScreen } from '../screens/OnboardingScreen';

// The pet animates on real timers, and taps advance after a short beat.
jest.useFakeTimers();

jest.mock('../services/billingService', () => {
  const actual = jest.requireActual('../services/billingService');
  return { ...actual, billingService: { status: jest.fn(() => Promise.resolve({ enabled: true, tier: 'free', expiresAt: null })), purchase: jest.fn(), cancel: jest.fn(), restore: jest.fn() } };
});
jest.mock('../services/pushService', () => ({ scheduleTrialReminder: jest.fn(), cancelTrialReminder: jest.fn() }));

const mockHaptics = { selectionAsync: jest.fn(() => Promise.resolve()), impactAsync: jest.fn(() => Promise.resolve()), notificationAsync: jest.fn(() => Promise.resolve()) };
jest.mock('expo-haptics', () => ({
  selectionAsync: (...args: unknown[]) => mockHaptics.selectionAsync(...(args as [])),
  impactAsync: (...args: unknown[]) => mockHaptics.impactAsync(...(args as [])),
  notificationAsync: (...args: unknown[]) => mockHaptics.notificationAsync(...(args as [])),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));

const baseProfile: BodyProfile = {
  age: 30,
  sex: 'other',
  heightCm: 175,
  heightUnit: 'ft',
  weightKg: 82, // ~181 lb
  weightUnit: 'lb',
  activity: 'moderate',
  goal: 'maintain',
  ...PROFILE_SURVEY_DEFAULTS,
};

type Overrides = Partial<ComponentProps<typeof OnboardingScreen>>;

/** The screen with its answers actually applied, the way App holds them. */
function Harness({ initial, overrides, log }: { initial: BodyProfile; overrides: Overrides; log: [string, unknown][] }) {
  const [profile, setProfile] = useState(initial);
  const [name, setName] = useState('Miso');
  const [personality, setPersonality] = useState<ComponentProps<typeof OnboardingScreen>['personality']>('sweet');
  const [stepGoal, setStepGoal] = useState(10000);
  return (
    <OnboardingScreen
      name={name}
      onNameChange={setName}
      breed="shiba"
      onBreedChange={() => {}}
      personality={personality}
      onPersonalityChange={setPersonality}
      stepGoal={stepGoal}
      onStepGoalChange={setStepGoal}
      onSetUnits={() => {}}
      profile={profile}
      onUpdate={(key, value) => {
        log.push([key as string, value]);
        setProfile((current) => ({ ...current, [key]: value }));
      }}
      onAdopt={() => {}}
      error={null}
      {...overrides}
    />
  );
}

const mount = (profile: BodyProfile = baseProfile, overrides: Overrides = {}) => {
  const updates: [string, unknown][] = [];
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<Harness initial={profile} overrides={overrides} log={updates} />);
  });
  return { tree, updates };
};

const strings = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAllByType(Text).map((n) => [n.props.children].flat().filter((c) => typeof c === 'string' || typeof c === 'number').join(''));
const has = (tree: renderer.ReactTestRenderer, text: string) => strings(tree).some((s) => s.includes(text));

const button = (tree: renderer.ReactTestRenderer, label: string) =>
  tree.root.findAll((n) => typeof n.props.onPress === 'function').find((n) => n.findAllByType(Text).some((t: any) => t.props.children === label));

const byLabel = (tree: renderer.ReactTestRenderer, label: string) =>
  tree.root.findAll((n) => n.props.accessibilityLabel === label && typeof (n.props.onPress ?? n.props.onChangeText) === 'function')[0];
const tapLabel = (tree: renderer.ReactTestRenderer, label: string) => {
  act(() => byLabel(tree, label)!.props.onPress());
  act(() => {
    jest.advanceTimersByTime(250);
  });
};
const type = (tree: renderer.ReactTestRenderer, label: string, text: string) => {
  act(() => byLabel(tree, label)!.props.onChangeText(text));
};

/** Presses, then lets any tap-to-advance beat pass. */
const press = (tree: renderer.ReactTestRenderer, label: string) => {
  const target = button(tree, label);
  if (!target) throw new Error(`no button "${label}" on: ${strings(tree).join(' | ')}`);
  act(() => target.props.onPress());
  act(() => {
    jest.advanceTimersByTime(250);
  });
};

/** From the welcome screen to the first question about you. */
const meetPet = (tree: renderer.ReactTestRenderer) => {
  press(tree, 'Get started');
  tapLabel(tree, 'Choose the Shiba');
  press(tree, 'Choose the shiba');
  type(tree, "Your companion's name", 'Miso');
  press(tree, 'Next'); // name
  press(tree, 'Skip'); // your name
  chooseCareAreas(tree);
};

/** What should keep the pet healthy: nothing preselected, so pick one and go on. */
const chooseCareAreas = (tree: renderer.ReactTestRenderer) => {
  press(tree, 'Food');
  press(tree, 'Next');
};

describe('onboarding', () => {
  it('opens on the pets, and meets yours before asking anything about you, with nothing chosen for you', () => {
    const { tree } = mount();
    expect(has(tree, 'A companion that grows with you.')).toBe(true);
    press(tree, 'Get started');
    expect(has(tree, 'Choose your companion!')).toBe(true);
    // No animal is picked until one is tapped.
    expect(button(tree, 'Choose your companion')!.props.disabled).toBe(true);
    tapLabel(tree, 'Choose the Shiba');
    mockHaptics.notificationAsync.mockClear();
    press(tree, 'Choose the shiba');
    // Straight to naming the one they chose, with the big buzz.
    expect(has(tree, 'What do you want to call me?')).toBe(true);
    expect(mockHaptics.notificationAsync).toHaveBeenCalled();
    // The name starts empty, not as the app's placeholder name.
    expect(byLabel(tree, "Your companion's name")!.props.value).toBe('');
    expect(button(tree, 'Next')!.props.disabled).toBe(true);
    press(tree, 'Shuffle');
    expect(button(tree, 'Next')!.props.disabled).toBe(false);
    press(tree, 'Next');
    expect(has(tree, 'what’s your name?')).toBe(true);
    press(tree, 'Skip');
    // What should keep the pet healthy: nothing chosen for you, and no going on without one.
    expect(has(tree, 'What should keep') && has(tree, 'healthy?')).toBe(true);
    expect(button(tree, 'Next')!.props.disabled).toBe(true);
    chooseCareAreas(tree);
    // No intro page: the first question about them is next.
    expect(has(tree, 'How old are you?')).toBe(true);
  });

  it('asks one question a screen, moving on with a haptic tick as soon as one is tapped', () => {
    const { tree, updates } = mount();
    meetPet(tree);
    expect(has(tree, 'How old are you?')).toBe(true);
    // The pet you chose stays on screen through the questions.
    expect(byLabel(tree, 'Say hi to Miso')).toBeTruthy();
    mockHaptics.selectionAsync.mockClear();
    press(tree, '18-24');
    expect(mockHaptics.selectionAsync).toHaveBeenCalled();
    expect(updates).toContainEqual(['age', 21]);
    expect(has(tree, 'What’s your sex?')).toBe(true);
    press(tree, 'Prefer not to answer');
    expect(updates).toContainEqual(['sex', 'other']);
    // Height by tapping feet and inches, weight typed, in the user's own units.
    expect(byLabel(tree, 'Weight in lb')!.props.value).toBe('');
    expect(byLabel(tree, '5 feet')).toBeTruthy();
    expect(button(tree, 'Next')!.props.disabled).toBe(true);
    tapLabel(tree, '5 feet');
    tapLabel(tree, '10 inches');
    type(tree, 'Weight in lb', '180');
    expect(button(tree, 'Next')!.props.disabled).toBe(false);
  });

  it('skips the target weight for someone holding steady, and asks it, unfilled, for everyone else', () => {
    const toGoal = (tree: renderer.ReactTestRenderer) => {
      meetPet(tree);
      press(tree, '25-34');
      press(tree, 'Male');
      tapLabel(tree, '5 feet');
      type(tree, 'Weight in lb', '180');
      press(tree, 'Next');
    };
    const steady = mount();
    toGoal(steady.tree);
    press(steady.tree, 'Stay where I am');
    expect(has(steady.tree, 'how active is your day?')).toBe(true);
    // Nothing chosen for them here either.
    expect(steady.tree.root.findAll((n) => n.props.accessibilityState?.selected === true)).toHaveLength(0);

    const cutting = mount();
    toGoal(cutting.tree);
    press(cutting.tree, 'Lose fat');
    expect(has(cutting.tree, 'What weight are you aiming for?')).toBe(true);
    expect(byLabel(cutting.tree, 'Goal weight in lb')!.props.value).toBe('');
    expect(button(cutting.tree, 'Next')!.props.disabled).toBe(true);
    type(cutting.tree, 'Goal weight in lb', '170');
    // The month after next, whenever this runs.
    const base = new Date();
    const month = new Date(base.getFullYear(), base.getMonth() + 2, 1).toLocaleDateString([], { month: 'short', year: 'numeric' });
    press(cutting.tree, month);
    expect(button(cutting.tree, 'Next')!.props.disabled).toBe(false);
    expect(cutting.updates.some(([key]) => key === 'goalTargetDate')).toBe(true);
  });

  it('shows the starter plan, then one page of what Plus gives, then the offer', async () => {
    const { billingService } = jest.requireMock('../services/billingService');
    billingService.purchase.mockResolvedValueOnce({ enabled: true, tier: 'plus', expiresAt: null });
    const tiers: string[] = [];
    const { tree } = mount({ ...baseProfile, targetWeightKg: 75, motivations: ['pet'] }, { canCustomise: false, paywall: { onTierChange: (tier) => tiers.push(tier) } });
    meetPet(tree);
    // Answers already on file: straight from the pet to the plan.
    expect(tree.root.findAll((n) => n.props.testID === 'starter-plan').length).toBeGreaterThan(0);
    press(tree, 'Let’s do it!');
    // One page, all three perks on it (it was three pages, one each).
    expect(has(tree, 'Make Miso truly yours')).toBe(true);
    for (const perk of ['A personality of their own', 'Snap a photo, get the macros', 'Talk more, and be remembered']) {
      expect(has(tree, perk)).toBe(true);
    }
    press(tree, 'Next');
    expect(tree.root.findAll((n) => n.props.testID === 'plus-offer').length).toBeGreaterThan(0);
    // Asked for on the Plus pages before: in by now, so no trial promised then taken back.
    await act(async () => {});
    expect(tree.root.findAll((n) => n.props.testID === 'plus-offer-loading')).toHaveLength(0);
    expect(has(tree, 'Start your 7-day free trial')).toBe(true);
    await act(async () => {
      await button(tree, 'Start my free trial')!.props.onPress();
    });
    expect(billingService.purchase).toHaveBeenCalledWith('yearly', true);
    // The reminder never puts iOS's prompt up ahead of the notifications step.
    expect(jest.requireMock('../services/pushService').scheduleTrialReminder).toHaveBeenCalledWith(5, 7, { ask: false });
    expect(tiers).toEqual(['plus']);
    // Bought: on with onboarding. (In the app the new tier also opens the
    // personality step; here canCustomise is fixed, so it is the next one.)
    expect(has(tree, 'Day 1')).toBe(true);
  });

  it('lets them pass on the offer', () => {
    const { tree } = mount({ ...baseProfile, targetWeightKg: 75, motivations: ['pet'] }, { canCustomise: false, paywall: { onTierChange: () => {} } });
    meetPet(tree);
    press(tree, 'Let’s do it!');
    press(tree, 'Next');
    press(tree, 'Not now');
    expect(has(tree, 'Day 1')).toBe(true);
  });

  it('keeps personalities to Plus: no personality step on the free tier', () => {
    const { tree } = mount({ ...baseProfile, targetWeightKg: 75, motivations: ['pet'] }, { canCustomise: false });
    meetPet(tree);
    press(tree, 'Let’s do it!');
    expect(has(tree, 'Their personality')).toBe(false);
    expect(has(tree, 'Day 1')).toBe(true);
  });

  it('asks for notifications when it can, then day one', async () => {
    const enable = jest.fn(() => Promise.resolve(true));
    const adopt = jest.fn();
    const { tree } = mount({ ...baseProfile, targetWeightKg: 75, motivations: ['pet'] }, { canCustomise: false, onEnableNotifications: enable, onAdopt: adopt });
    meetPet(tree);
    press(tree, 'Let’s do it!');
    expect(has(tree, 'Get reminders from Miso')).toBe(true);
    await act(async () => {
      button(tree, 'Turn on notifications')!.props.onPress();
    });
    expect(enable).toHaveBeenCalled();
    expect(has(tree, 'Day 1')).toBe(true);
    await act(async () => {
      await button(tree, 'Start today')!.props.onPress();
    });
    expect(adopt).toHaveBeenCalled();
  });

  it('never scrolls a page and never uses an emoji, all the way through', () => {
    const { ScrollView } = require('react-native');
    const enable = jest.fn(() => Promise.resolve(true));
    const { tree } = mount(baseProfile, { onEnableNotifications: enable });
    const check = () => {
      // The only scrollers allowed are the sideways strip of months and the
      // page's own fallback, which only moves when the keyboard leaves a page
      // too little room (it grows to fill, so a page that fits does not scroll).
      for (const scroller of tree.root.findAllByType(ScrollView)) {
        if (scroller.props.testID === 'onboarding-page-scroll') expect(scroller.props.contentContainerStyle).toMatchObject({ flexGrow: 1 });
        else expect(scroller.props.horizontal).toBe(true);
      }
      for (const line of strings(tree)) expect(line).not.toMatch(/\p{Extended_Pictographic}/u);
      // Words are never cut off ("…") or broken: anything held to a line count
      // is a FitText, which shrinks it to fit (never the platform's auto-shrink).
      const inFitText = (node: renderer.ReactTestInstance): boolean =>
        node.parent ? node.parent.type === FitText || inFitText(node.parent) : false;
      for (const node of tree.root.findAllByType(Text)) {
        if (node.props.numberOfLines) expect({ text: node.props.children, fits: inFitText(node) }).toMatchObject({ fits: true });
      }
    };
    check();
    press(tree, 'Get started');
    check();
    tapLabel(tree, 'Choose the Shiba');
    check();
    press(tree, 'Choose the shiba');
    check();
    press(tree, 'Shuffle');
    press(tree, 'Next');
    press(tree, 'Skip');
    check();
    // Food and Steps, so the step-goal page is walked too (it is skipped without Steps).
    press(tree, 'Food');
    press(tree, 'Steps');
    press(tree, 'Next');
    check();
    for (const tap of ['18-24', 'Male']) {
      check();
      press(tree, tap);
    }
    check();
    tapLabel(tree, '5 feet');
    type(tree, 'Weight in lb', '180');
    press(tree, 'Next');
    for (const tap of ['Stay where I am', 'On my feet some', '3 days']) {
      check();
      press(tree, tap);
    }
    check();
    press(tree, 'Next');
    check();
    press(tree, '10,000 steps');
    check(); // the plan, straight after steps now the motivation page is gone
  });

  it('asks for no step goal, and plans none, when Steps was left out', () => {
    const { tree } = mount();
    meetPet(tree); // Food only
    for (const tap of ['18-24', 'Male']) press(tree, tap);
    tapLabel(tree, '5 feet');
    type(tree, 'Weight in lb', '180');
    press(tree, 'Next');
    for (const tap of ['Stay where I am', 'On my feet some', '3 days']) press(tree, tap);
    press(tree, 'Next'); // what kind of training
    // Straight to the plan: no "How many steps a day?" in between.
    expect(has(tree, 'How many steps a day?')).toBe(false);
    expect(has(tree, 'starter plan')).toBe(true);
    expect(has(tree, 'Eat about')).toBe(true);
    // Nor a walking or training goal they never asked for.
    expect(strings(tree).some((line) => line.startsWith('Walk '))).toBe(false);
    expect(strings(tree).some((line) => line.startsWith('Train '))).toBe(false);
  });

  it('claims a username after your name, and shows why when it cannot', async () => {
    const claimed: string[] = [];
    let taken = true;
    const { tree } = mount(baseProfile, {
      onClaimUsername: async (username: string) => {
        if (taken) throw new Error('That username is taken.');
        claimed.push(username);
      },
    });
    press(tree, 'Get started');
    tapLabel(tree, 'Choose the Shiba');
    press(tree, 'Choose the shiba');
    press(tree, 'Shuffle');
    press(tree, 'Next');
    press(tree, 'Skip');
    expect(has(tree, 'pick a username')).toBe(true);
    // Nothing typed, nothing to claim; and the field keeps to what a username can hold.
    expect(button(tree, 'Next')!.props.disabled).toBe(true);
    type(tree, 'Your username', 'Kyle Li!');
    expect(byLabel(tree, 'Your username')!.props.value).toBe('kyleli');
    await act(async () => {
      await button(tree, 'Next')!.props.onPress();
    });
    expect(has(tree, 'That username is taken.')).toBe(true);
    taken = false;
    await act(async () => {
      await button(tree, 'Next')!.props.onPress();
    });
    expect(claimed).toEqual(['kyleli']);
    // Then what should keep the pet healthy, before anything about you.
    expect(has(tree, 'What should keep') && has(tree, 'healthy?')).toBe(true);
    chooseCareAreas(tree);
    expect(has(tree, 'How old are you?')).toBe(true);
  });

  it('does not ask for a username someone already has', () => {
    const { tree } = mount({ ...baseProfile, username: 'kyle' }, { onClaimUsername: async () => {} });
    meetPet(tree);
    expect(has(tree, 'How old are you?')).toBe(true);
  });

  it('the join-a-partner affordance only appears when onRedeemInvite is passed', () => {
    const withInvite = mount(baseProfile, { onRedeemInvite: async () => true });
    expect(button(withInvite.tree, 'Have an invite code? Join a partner’s pet')).toBeTruthy();
    const without = mount(baseProfile);
    expect(button(without.tree, 'Have an invite code? Join a partner’s pet')).toBeUndefined();
  });
});

describe('onboarding character (Plus)', () => {
  const adult: BodyProfile = { ...baseProfile, targetWeightKg: 75, motivations: ['pet'] };
  const atPet = (overrides: Overrides = {}, profile: BodyProfile = adult) => {
    const mounted = mount(profile, overrides);
    meetPet(mounted.tree);
    press(mounted.tree, 'Let’s do it!');
    return mounted.tree;
  };

  it('picks no personality for them, then previews the one they tap, starting its sliders where that base sits', () => {
    const dials: unknown[] = [];
    const tree = atPet({ onDialsChange: (d: unknown) => dials.push(d) });
    expect(has(tree, 'Choose a personality for Miso')).toBe(true);
    expect(button(tree, 'Next')!.props.disabled).toBe(true);
    press(tree, 'Savage');
    expect(tree.root.findAll((n) => n.props.testID === 'personality-preview-savage').length).toBeGreaterThan(0);
    expect(dials.at(-1)).toMatchObject({ sarcastic: 0.92 });
    expect(button(tree, 'Next')!.props.disabled).toBe(false);
  });

  it('asks who they are only for "Your own", and only offers it to adults', () => {
    const own = atPet();
    press(own, 'Your own');
    expect(has(own, 'Who are they?')).toBe(true);
    const teen = atPet({}, { ...adult, age: 15 });
    expect(has(teen, 'Your own')).toBe(false);
    press(teen, 'Cute');
    expect(has(teen, 'Who are they?')).toBe(false);
  });
});

describe('onboarding, closed part way through', () => {
  it('picks up on the page it was left on, with the questions it was asked', () => {
    const saved: Record<string, unknown>[] = [];
    const first = mount(baseProfile, { onProgress: (progress) => saved.push(progress) });
    meetPet(first.tree);
    const page = strings(first.tree).join(' | ');
    const progress = saved[saved.length - 1]!;
    expect(progress.stepId).not.toBe('welcome');
    act(() => first.tree.unmount());

    // The answers so far are already on the profile, which would normally skip
    // the questions; a resumed visit keeps the sequence it started with.
    const again = mount(baseProfile, { resume: progress as never });
    expect(has(again.tree, 'Get started')).toBe(false);
    expect(strings(again.tree).join(' | ')).toBe(page);
    act(() => again.tree.unmount());
  });
});

describe('onboarding, Apple Health', () => {
  it('offers to connect Apple Health after reminders, and moves on whatever the answer', async () => {
    const connect = jest.fn(async () => true);
    const { tree } = mount(baseProfile, { onConnectHealth: connect, resume: { stepId: 'health', answeredAtStart: true, offerPlus: false, hadUsername: true } as never });
    expect(has(tree, 'Connect Apple Health')).toBe(true);
    expect(has(tree, 'From apps like MyFitnessPal')).toBe(true);
    await act(async () => {
      button(tree, 'Connect Apple Health')!.props.onPress();
      await Promise.resolve();
    });
    act(() => {
      jest.advanceTimersByTime(250);
    });
    expect(connect).toHaveBeenCalledTimes(1);
    expect(has(tree, 'Get reminders')).toBe(false);
    expect(strings(tree).some((s) => s.includes('Apple Health'))).toBe(false);
    act(() => tree.unmount());
  });

  it('is skipped where there is no Apple Health', () => {
    const resume = { stepId: 'notifications', answeredAtStart: true, offerPlus: false, hadUsername: true } as never;
    const withHealth = mount(baseProfile, { resume, onEnableNotifications: async () => false, onConnectHealth: async () => true });
    press(withHealth.tree, 'Maybe later');
    expect(has(withHealth.tree, 'Connect Apple Health')).toBe(true);
    act(() => withHealth.tree.unmount());

    const without = mount(baseProfile, { resume, onEnableNotifications: async () => false });
    press(without.tree, 'Maybe later');
    expect(has(without.tree, 'Connect Apple Health')).toBe(false);
    expect(has(without.tree, 'Day 1')).toBe(true);
    act(() => without.tree.unmount());
  });
});


describe('onboarding goal', () => {
  it('offers no weight-loss goal to someone under 18', () => {
    const resume = { stepId: 'goal', answeredAtStart: false, offerPlus: false, hadUsername: true } as never;
    const { tree } = mount({ ...baseProfile, age: 15 }, { resume });
    expect(has(tree, 'Lose fat')).toBe(false);
    expect(has(tree, 'Lose fat & build muscle')).toBe(false);
    expect(has(tree, 'Stay where I am')).toBe(true);
    expect(has(tree, 'Build muscle, same weight')).toBe(true);
    act(() => tree.unmount());
  });

  it('offers building muscle alongside losing fat or at the same weight', () => {
    const resume = { stepId: 'goal', answeredAtStart: false, offerPlus: false, hadUsername: true } as never;
    const { tree, updates } = mount(baseProfile, { resume });
    for (const label of ['Lose fat', 'Lose fat & build muscle', 'Stay where I am', 'Build muscle, same weight', 'Build muscle & size']) {
      expect(has(tree, label)).toBe(true);
    }
    press(tree, 'Lose fat & build muscle');
    expect(updates).toContainEqual(['buildMuscle', true]);
    act(() => tree.unmount());

    const again = mount(baseProfile, { resume });
    press(again.tree, 'Build muscle, same weight');
    expect(again.updates).toContainEqual(['buildMuscle', true]);
    act(() => again.tree.unmount());
  });
});

describe('onboarding and the iPhone keyboard', () => {
  it('gives back all the room the keyboard took once it closes', () => {
    const { Keyboard } = require('react-native');
    const handlers: Record<string, (event: object) => void> = {};
    const spy = jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, handler: (event: object) => void) => {
      handlers[name] = handler;
      return { remove: () => {} };
    }) as never);
    const { tree } = mount(baseProfile, { resume: { stepId: 'yourName' } });
    const screenPadding = () => {
      const style = [(tree.toJSON() as unknown as { props: { style: unknown } }).props.style].flat(3) as Array<{ paddingBottom?: number } | null>;
      return style.reduce((last, part) => part?.paddingBottom ?? last, 0 as number);
    };

    const { Dimensions } = require('react-native');
    const screen = Dimensions.get('screen').height;

    act(() => handlers.keyboardWillShow?.({ duration: 0, endCoordinates: { height: 336, screenY: screen - 336 } }));
    expect(screenPadding()).toBe(336);
    act(() => handlers.keyboardWillHide?.({ duration: 0, endCoordinates: { height: 0, screenY: screen } }));
    expect(screenPadding()).toBe(0);

    // A floating iPad keyboard sits mid-screen: it reports a height but covers none of the bottom.
    act(() => handlers.keyboardWillShow?.({ duration: 0, endCoordinates: { height: 300, screenY: 200 } }));
    expect(screenPadding()).toBe(0);
    // A hardware keyboard shows only its bar along the bottom.
    act(() => handlers.keyboardWillShow?.({ duration: 0, endCoordinates: { height: 336, screenY: screen - 55 } }));
    expect(screenPadding()).toBe(55);

    spy.mockRestore();
    act(() => tree.unmount());
  });
});

describe('retired onboarding pages', () => {
  it('resume on the page that now follows them', () => {
    const resume = { stepId: 'commit', answeredAtStart: true, offerPlus: false, hadUsername: true } as never;
    const { tree } = mount(baseProfile, { resume });
    expect(has(tree, 'Day 1')).toBe(true);
    act(() => tree.unmount());
  });

  it('pick up the three old Plus pages on the one that replaced them', () => {
    for (const stepId of ['plusPersonality', 'plusMeals', 'plusChat']) {
      const resume = { stepId, answeredAtStart: true, offerPlus: true, hadUsername: true } as never;
      const { tree } = mount(baseProfile, { resume, canCustomise: false, paywall: { onTierChange: () => {} } });
      expect(tree.root.findAll((n) => n.props.testID === 'plus-perks').length).toBeGreaterThan(0);
      act(() => tree.unmount());
    }
  });
});
