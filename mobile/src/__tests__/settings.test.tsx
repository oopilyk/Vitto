import renderer, { act } from 'react-test-renderer';
import { Text, TextInput } from 'react-native';
import { type BodyProfile, PROFILE_SURVEY_DEFAULTS, calculateMacroTargets, measurementSystemOf, recommendedCalories } from '@vitto/core';
import { ProfileScreen } from '../screens/ProfileScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { PreferencesScreen } from '../screens/PreferencesScreen';
import { PersonalityScreen } from '../screens/PersonalityScreen';
import { NotificationsScreen } from '../screens/NotificationsScreen';
import { DeleteAccountScreen } from '../screens/DeleteAccountScreen';
import { ScreenTimeScreen } from '../screens/ScreenTimeScreen';
import { CareAreasScreen } from '../screens/CareAreasScreen';
import { ActivityHistoryScreen, describeEvent, describeRow, historyRows } from '../screens/ActivityHistoryScreen';
import { LiftProgressScreen } from '../screens/LiftProgressScreen';
import { PetVoiceScreen } from '../screens/PetVoiceScreen';

const profile: BodyProfile = {
  age: 30,
  sex: 'other',
  heightCm: 175,
  heightUnit: 'cm',
  weightKg: 74,
  weightUnit: 'kg',
  activity: 'moderate',
  goal: 'lose',
  targetWeightKg: 68,
  goalWeeks: 12,
  ...PROFILE_SURVEY_DEFAULTS,
};

const findButton = (tree: renderer.ReactTestRenderer, label: string) =>
  tree.root
    .findAll((node) => typeof node.props.onPress === 'function')
    .find((node) => node.findAllByType(Text).some((t: any) => t.props.children === label));

const byLabel = (tree: renderer.ReactTestRenderer, label: string) =>
  tree.root
    .findAllByProps({ accessibilityLabel: label })
    .find((node: any) => typeof node.props.onPress === 'function');

const json = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());

const render = (
  body: BodyProfile = profile,
  onSave: (next: BodyProfile) => Promise<void> = async () => {},
  onClose: () => void = () => {},
) => {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(<PreferencesScreen profile={body} onSave={onSave} onClose={onClose} />);
  });
  return tree;
};

describe('preferences screen', () => {
  it('holds the body profile form', () => {
    const tree = render();
    const screen = json(tree);
    expect(screen).toContain('About you');
    expect(screen).toContain('Your goal');
    expect(screen).toContain('Your training');
    // Moved to its own page: What affects your pet.
    expect(screen).not.toContain('What you want from Vitto');
    tree.unmount();
  });

  it('hides the save bar until something changes, then saves', async () => {
    const saved: BodyProfile[] = [];
    const tree = render(profile, async (next) => {
      saved.push(next);
    });
    expect(findButton(tree, 'Save changes')).toBeUndefined();

    act(() => findButton(tree, 'Bulk up')!.props.onPress());
    expect(findButton(tree, 'Save changes')).toBeTruthy();

    await act(async () => {
      await findButton(tree, 'Save changes')!.props.onPress();
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]!.goal).toBe('gain');
    tree.unmount();
  });

  it('lets you set your own daily calories over the recommended ones', async () => {
    const saved: BodyProfile[] = [];
    const tree = render(profile, async (next) => {
      saved.push(next);
    });
    const recommended = recommendedCalories(profile);
    expect(json(tree)).toContain(`"${recommended.toLocaleString()}"," kcal"`);

    act(() => findButton(tree, 'My own')!.props.onPress());
    const field = () => tree.root.findAllByProps({ accessibilityLabel: 'Your daily calorie goal' }).find((n: any) => n.props.onChangeText)!;
    // Starts from the recommendation, ready to adjust.
    expect(field().props.value).toBe(String(recommended));

    // Out of range: nothing is saved, and it says why.
    act(() => field().props.onChangeText('600'));
    await act(async () => {
      await findButton(tree, 'Save changes')!.props.onPress();
    });
    expect(saved).toHaveLength(0);
    expect(json(tree)).toContain('Choose between 1,000 and 6,000 kcal.');

    act(() => field().props.onChangeText('1850'));
    await act(async () => {
      await findButton(tree, 'Save changes')!.props.onPress();
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]!.calorieGoal).toBe(1850);
    expect(calculateMacroTargets(saved[0]!).calories).toBe(1850);
    tree.unmount();
  });

  it('goes back to the recommendation when you switch it off', async () => {
    const saved: BodyProfile[] = [];
    const tree = render({ ...profile, calorieGoal: 2100 }, async (next) => {
      saved.push(next);
    });
    act(() => findButton(tree, 'Recommended')!.props.onPress());
    await act(async () => {
      await findButton(tree, 'Save changes')!.props.onPress();
    });
    expect(saved[0]!.calorieGoal).toBeUndefined();
    tree.unmount();
  });

  it('discards edits back to the saved profile', () => {
    const tree = render();
    act(() => findButton(tree, 'Bulk up')!.props.onPress());
    expect(findButton(tree, 'Discard')).toBeTruthy();

    act(() => findButton(tree, 'Discard')!.props.onPress());
    expect(findButton(tree, 'Save changes')).toBeUndefined();
    tree.unmount();
  });

  it('changes both units together from the one Units toggle', () => {
    const tree = render();
    expect(measurementSystemOf(profile)).toBe('metric');

    act(() => findButton(tree, 'Imperial')!.props.onPress());

    const rendered = json(tree);
    expect(rendered).toContain('Weight (lb)');
    expect(rendered).toContain('Height (ft)');
    expect(rendered).not.toContain('Weight (kg)');
    tree.unmount();
  });

  it("shows plan weights in the user's own unit", () => {
    const imperial = { ...profile, weightUnit: 'lb' as const, heightUnit: 'ft' as const, targetWeightKg: 65 };
    const tree = render(imperial);
    const rendered = json(tree);
    // The plan is computed in kg internally; nothing may say "kg" to someone
    // working in pounds.
    expect(rendered).toContain('lb');
    expect(rendered).not.toMatch(/\d\s?kg/);
    tree.unmount();
  });

  it('has a display-name field that rides the ordinary save bar', async () => {
    const saved: BodyProfile[] = [];
    const tree = render(profile, async (next) => {
      saved.push(next);
    });
    expect(findButton(tree, 'Save changes')).toBeUndefined();
    const nameInput = tree.root.findAllByType(TextInput).find((node: any) => node.props.maxLength === 40);
    expect(nameInput).toBeTruthy();
    act(() => nameInput!.props.onChangeText('Kyle'));
    await act(async () => {
      await findButton(tree, 'Save changes')!.props.onPress();
    });
    expect(saved[0]!.displayName).toBe('Kyle');
    tree.unmount();
  });

  it('shows a save failure inline and keeps the edits', async () => {
    const tree = render(profile, async () => {
      throw new Error('No connection.');
    });
    act(() => findButton(tree, 'Bulk up')!.props.onPress());
    await act(async () => {
      await findButton(tree, 'Save changes')!.props.onPress();
    });
    expect(json(tree)).toContain('No connection.');
    expect(findButton(tree, 'Save changes')).toBeTruthy();
    tree.unmount();
  });

  it('goes back to Settings from the top bar', () => {
    let closed = 0;
    const tree = render(profile, async () => {}, () => {
      closed += 1;
    });
    act(() => findButton(tree, 'Settings')!.props.onPress());
    expect(closed).toBe(1);
    tree.unmount();
  });
});

describe('settings menu', () => {
  const opened: string[] = [];
  const renderMenu = (extra: Partial<React.ComponentProps<typeof SettingsScreen>> = {}) => {
    opened.length = 0;
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <SettingsScreen
          profile={{ ...profile, displayName: 'Kyle' }}
          onClose={() => opened.push('back')}
          breed="bichon"
          onBreedChange={() => {}}
          coins={120}
          breedChangeCost={500}
          pet={{ name: 'Blue', personality: 'sweet', dials: undefined, persona: undefined }}
          notificationsOn
          onOpenPlus={() => opened.push('plus')}
          onOpenChooseCompanion={() => opened.push('animal')}
          onOpenPersonality={() => opened.push('personality')}
          onOpenMemories={() => opened.push('memories')}
          onOpenNotifications={() => opened.push('notifications')}
          onOpenPreferences={() => opened.push('preferences')}
          onOpenChangePassword={() => opened.push('password')}
          onOpenDeleteAccount={() => opened.push('delete')}
          {...extra}
        />,
      );
    });
    return tree;
  };

  it('offers Change password beside Delete account, and hides it offline', () => {
    const tree = renderMenu();
    const row = tree.root.find((node) => node.props.testID === 'open-change-password' && typeof node.props.onPress === 'function');
    act(() => row.props.onPress());
    expect(opened).toEqual(['password']);
    const offline = renderMenu({ onOpenChangePassword: undefined });
    expect(offline.root.findAll((node) => node.props.testID === 'open-change-password')).toHaveLength(0);
  });

  it('is a list of rows, each saying what it is set to and opening its own page', () => {
    const tree = renderMenu();
    const screen = json(tree);
    // No forms on the menu itself.
    expect(screen).not.toContain('About you');
    expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
    expect(screen).toContain('120 coins');
    expect(screen).toContain('Kyle · 30 · Lose fat');
    expect(screen).toContain('On');

    for (const [label, page] of [
      ['Vitto Plus', 'plus'],
      ['Shop', 'animal'],
      ['Personality', 'personality'],
      ['What Blue remembers', 'memories'],
      ['Notifications', 'notifications'],
      ['Your preferences', 'preferences'],
      ['Delete account', 'delete'],
    ]) {
      act(() => byLabel(tree, label!)!.props.onPress());
      expect(opened.at(-1)).toBe(page);
    }
    act(() => findButton(tree, 'Profile')!.props.onPress());
    expect(opened.at(-1)).toBe('back');
    tree.unmount();
  });

  it('says personalities are Plus on the free tier', () => {
    const tree = renderMenu({ canCustomise: false });
    expect(json(tree)).toContain('A Plus feature');
    tree.unmount();
  });

  it('turns the music on and off from the menu, and hides the switch until it is known', () => {
    const changes: boolean[] = [];
    const tree = renderMenu({ musicOn: true, onMusicChange: (on) => changes.push(on) });
    const music = tree.root.findAll((node) => node.props.accessibilityLabel === 'Music' && typeof node.props.onValueChange === 'function')[0];
    expect(music?.props.value).toBe(true);
    act(() => music!.props.onValueChange(false));
    expect(changes).toEqual([false]);
    tree.unmount();

    const unknown = renderMenu();
    expect(unknown.root.findAll((node) => node.props.testID === 'music-toggle')).toHaveLength(0);
    unknown.unmount();
  });

  it('leaves out rows whose page is not wired up', () => {
    const tree = renderMenu({ onBreedChange: undefined, onOpenDeleteAccount: undefined, notificationsOn: null, onOpenMemories: undefined });
    expect(byLabel(tree, 'Shop')).toBeUndefined();
    expect(byLabel(tree, 'Delete account')).toBeUndefined();
    expect(byLabel(tree, 'Notifications')).toBeUndefined();
    expect(byLabel(tree, 'What Blue remembers')).toBeUndefined();
    tree.unmount();
  });

  it("names the app's language, and switches it from a list of the app's languages", () => {
    const { ActionSheetIOS, DevSettings, Settings } = require('react-native');
    const sheet = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => undefined);
    const set = jest.spyOn(Settings, 'set').mockImplementation(() => undefined);
    const reload = jest.spyOn(DevSettings, 'reload').mockImplementation(() => undefined);
    const tree = renderMenu();
    const row = byLabel(tree, 'Language')!;
    expect(row.findAllByType(Text).some((node: any) => node.props.children === 'English')).toBe(true);
    act(() => row.props.onPress());
    const [options, choose] = sheet.mock.calls[0] as [{ options: string[] }, (index: number) => void];
    // Each language in its own name.
    expect(options.options).toEqual(['English', 'Español', '简体中文', 'Cancel']);
    // Picking the one already on changes nothing; another is written where iOS keeps the app's language.
    choose(0);
    expect(set).not.toHaveBeenCalled();
    choose(1);
    expect(set).toHaveBeenCalledWith({ AppleLanguages: ['es'] });
    [sheet, set, reload].forEach((spy) => spy.mockRestore());
    tree.unmount();
  });
});

describe('settings legal links', () => {
  it('always offers the terms, opening them in the browser', () => {
    const { Linking } = require('react-native');
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<SettingsScreen profile={profile} onClose={() => {}} />);
    });
    const terms = tree.root.findAll((node) => node.props.testID === 'open-terms' && typeof node.props.onPress === 'function')[0];
    expect(terms).toBeDefined();
    act(() => terms!.props.onPress());
    expect(open).toHaveBeenCalledWith(expect.stringContaining('apple.com'));
    open.mockRestore();
    tree.unmount();
  });
});

describe('settings pet voice', () => {
  const renderVoice = (voiceLocked: boolean, opened: string[]) => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <SettingsScreen
          profile={profile}
          onClose={() => {}}
          voiceOn
          onVoiceChange={() => opened.push('toggle')}
          voiceLocked={voiceLocked}
          petVoice="female"
          onOpenPetVoice={() => opened.push('voice page')}
          onOpenPlus={() => opened.push('plus')}
        />,
      );
    });
    return tree;
  };
  const byTestId = (tree: renderer.ReactTestRenderer, id: string) => tree.root.findAll((node) => node.props.testID === id);

  it('is a Plus feature: without Plus the switch is a row that opens Plus', () => {
    const opened: string[] = [];
    const tree = renderVoice(true, opened);
    expect(byTestId(tree, 'voice-toggle')).toHaveLength(0);
    expect(byTestId(tree, 'pet-voice-choice')).toHaveLength(0);
    const locked = byTestId(tree, 'voice-locked').find((node) => typeof node.props.onPress === 'function');
    act(() => locked!.props.onPress());
    expect(opened).toEqual(['plus']);
    tree.unmount();
  });

  it('with Plus shows the switch, and a Voice row that opens its own page', () => {
    const opened: string[] = [];
    const tree = renderVoice(false, opened);
    expect(byTestId(tree, 'voice-toggle').length).toBeGreaterThan(0);
    expect(byTestId(tree, 'voice-locked')).toHaveLength(0);
    expect(json(tree)).toContain('Girl');
    const row = byTestId(tree, 'pet-voice-choice').find((node) => typeof node.props.onPress === 'function');
    act(() => row!.props.onPress());
    expect(opened).toEqual(['voice page']);
    tree.unmount();
  });
});

describe('pet voice page', () => {
  it('lists every voice and picks one on a tap', () => {
    const picked: string[] = [];
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<PetVoiceScreen petName="Dumpling" voice="female" onChange={(next) => picked.push(next)} onClose={() => {}} />);
    });
    const screen = json(tree);
    for (const label of ['Girl', 'Boy', 'Super deep', 'Squeaky girl', 'Squeaky boy', 'Speedy girl', 'Speedy boy', 'Santa']) expect(screen).toContain(label);
    act(() => findButton(tree, 'Santa')!.props.onPress());
    expect(picked).toEqual(['santa']);
    tree.unmount();
  });
});

describe('what affects your pet', () => {
  const toggles = (tree: renderer.ReactTestRenderer) =>
    tree.root.findAll((node) => typeof node.props.onValueChange === 'function' && typeof node.type !== 'string');

  it('switches an area off, and says what that means for the pet', () => {
    const changes: string[][] = [];
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <CareAreasScreen petName="Miso" areas={['nutrition', 'training', 'movement', 'mind']} onChange={(next) => changes.push(next)} onClose={() => {}} />,
      );
    });
    const texts = () => tree.root.findAllByType(Text).map((t: any) => [t.props.children].flat().join(''));
    expect(texts()).toContain('What affects Miso');
    act(() => toggles(tree)[0]!.props.onValueChange(false));
    expect(changes).toEqual([['training', 'movement', 'mind']]);

    act(() => tree.update(<CareAreasScreen petName="Miso" areas={['training', 'movement', 'mind']} onChange={() => {}} onClose={() => {}} />));
    expect(texts()).toContain('Miso never gets hungry or sleepy. Logging meals is optional.');
    tree.unmount();
  });

  it('shows a partner the owner\'s choice, read-only', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<CareAreasScreen petName="Miso" areas={['training', 'mind']} canEdit={false} onChange={() => {}} onClose={() => {}} />);
    });
    expect(toggles(tree)).toHaveLength(0);
    const texts = tree.root.findAllByType(Text).map((t: any) => [t.props.children].flat().join(''));
    expect(texts).toContain("What counts toward Miso's health. Only Miso's owner can change this.");
    expect(texts.filter((line) => line === 'Off')).toHaveLength(2);
    tree.unmount();
  });

  it('keeps the last area on', () => {
    const changes: string[][] = [];
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<CareAreasScreen petName="Miso" areas={['mind']} onChange={(next) => changes.push(next)} onClose={() => {}} />);
    });
    const mind = toggles(tree)[3]!;
    act(() => mind.props.onValueChange(false));
    expect(changes).toEqual([]);
    tree.unmount();
  });
});

describe('delete account page', () => {
  it('says what it destroys, then deletes', async () => {
    let deleted = 0;
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <DeleteAccountScreen
          onClose={() => {}}
          onDeleteAccount={async () => {
            deleted += 1;
          }}
        />,
      );
    });
    const rendered = json(tree);
    // The warning has to name the shared-pet outcome, which is the surprising part.
    expect(rendered).toContain('cannot be undone');
    expect(rendered).toContain('care partner');
    await act(async () => {
      await findButton(tree, 'Delete account')!.props.onPress();
    });
    expect(deleted).toBe(1);
    tree.unmount();
  });
});

describe('notifications page', () => {
  it('shows only the toggles this device can use', () => {
    const changed: boolean[] = [];
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <NotificationsScreen petName="Blue" pushEnabled onPushEnabledChange={(next) => changed.push(next)} islandEnabled={null} onClose={() => {}} />,
      );
    });
    const rendered = json(tree);
    expect(rendered).toContain('Blue can message you');
    expect(rendered).not.toContain('Dynamic Island');
    tree.unmount();
  });
});

describe('profile screen → settings', () => {
  const renderProfile = (onOpenSettings?: () => void) => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ProfileScreen
          profile={profile}
          events={[]}
          onClose={() => {}}
          onOpenSettings={onOpenSettings}
        />,
      );
    });
    return tree;
  };

  it('no longer carries the body profile form, and opens Settings from the top bar', () => {
    let opened = 0;
    const tree = renderProfile(() => {
      opened += 1;
    });
    const screen = json(tree);
    expect(screen).not.toContain('About you');
    expect(screen).not.toContain('Your goal');
    expect(screen).not.toContain('Your training');
    expect(findButton(tree, 'Bulk up')).toBeUndefined();

    act(() => byLabel(tree, 'Open settings')!.props.onPress());
    expect(opened).toBe(1);
    tree.unmount();
  });

  it('hides the Settings button when no route is wired up', () => {
    const tree = renderProfile();
    expect(byLabel(tree, 'Open settings')).toBeUndefined();
    tree.unmount();
  });
});

describe('personality page', () => {
  it('edits base, sliders and notes together, saving once', async () => {
    const saved: unknown[] = [];
    const pet = { name: 'Blue', personality: 'sweet' as const, dials: undefined, persona: undefined };
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <PersonalityScreen pet={pet} age={profile.age} onClose={() => {}} onSave={async (next) => { saved.push(next); return null; }} />,
      );
    });
    const button = (label: string) =>
      tree.root.findAll((n) => typeof n.props.onPress === 'function' && n.findAllByType(Text).some((t: any) => t.props.children === label))[0];
    const save = () => button('Save character');
    // Nothing to save until something changes.
    expect(save().props.accessibilityState).toEqual({ disabled: true });
    act(() => button('Savage').props.onPress());
    act(() => tree.root.findAll((n) => n.props.testID === 'dial-blunt-0' && typeof n.props.onPress === 'function')[0].props.onPress());
    expect(save().props.accessibilityState).toEqual({ disabled: false });
    await act(async () => save().props.onPress());
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ personality: 'savage', dials: { blunt: 0, sarcastic: 0.92 }, persona: '' });
  });

  it('welcomes a new subscriber and invites a first choice, with "Later" to skip it', () => {
    let tree!: renderer.ReactTestRenderer;
    const pet = { name: 'Blue', personality: 'sweet' as const, dials: undefined, persona: undefined };
    const closed: string[] = [];
    act(() => {
      tree = renderer.create(<PersonalityScreen pet={pet} age={30} welcome onSave={() => {}} onClose={() => closed.push('later')} />);
    });
    const texts = tree.root.findAllByType(Text).map((t: any) => [t.props.children].flat().join(''));
    expect(texts).toContain('Who should Blue be?');
    expect(texts).toContain('Welcome to Plus');
    // The editor itself is right there.
    expect(tree.root.findAll((n) => n.props.testID === 'character-dials').length).toBeGreaterThan(0);
    const later = tree.root.findAll((n) => typeof n.props.onPress === 'function' && n.findAllByType(Text).some((t: any) => t.props.children === 'Later'))[0];
    act(() => later.props.onPress());
    expect(closed).toEqual(['later']);
  });

  it('goes back "Home", not to Settings, when the first-run tour opened it', () => {
    const pet = { name: 'Blue', personality: 'sweet' as const, dials: undefined, persona: undefined };
    const labels = (props: { fromTour?: boolean }) => {
      let tree!: renderer.ReactTestRenderer;
      act(() => { tree = renderer.create(<PersonalityScreen pet={pet} age={30} onSave={() => {}} onClose={() => {}} {...props} />); });
      const texts = tree.root.findAllByType(Text).map((t: any) => [t.props.children].flat().join(''));
      tree.unmount();
      return texts;
    };
    expect(labels({ fromTour: true }).some((t) => t.includes('Home'))).toBe(true);
    expect(labels({ fromTour: true }).some((t) => t.includes('Settings') && t.length < 12)).toBe(false);
    expect(labels({}).some((t) => t.includes('Settings'))).toBe(true);
  });

  it('shows what Plus would unlock instead of the editor on the free tier', () => {
    let tree!: renderer.ReactTestRenderer;
    const pet = { name: 'Blue', personality: 'sweet' as const, dials: undefined, persona: undefined };
    act(() => { tree = renderer.create(<PersonalityScreen pet={pet} age={30} canCustomise={false} onSave={() => {}} onClose={() => {}} />); });
    expect(tree.root.findAll((n) => n.props.testID === 'character-dials')).toHaveLength(0);
    expect(tree.root.findAll((n) => n.props.testID === 'personality-locked').length).toBeGreaterThan(0);
  });
});

describe('screen time page', () => {
  it('saves the budget through its own save bar, and logs today against the budget shown', async () => {
    const saved: BodyProfile[] = [];
    const logged: [number, number | undefined][] = [];
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <ScreenTimeScreen
          profile={profile}
          events={[]}
          onSave={async (next) => {
            saved.push(next);
          }}
          onLogScreenTime={async (minutes, budget) => {
            logged.push([minutes, budget]);
          }}
          onClose={() => {}}
        />,
      );
    });
    const field = (label: string) => tree.root.findAllByProps({ accessibilityLabel: label }).find((n: any) => typeof n.props.onChangeText === 'function')!;
    expect(findButton(tree, 'Save changes')).toBeUndefined();
    act(() => field('Budget hours').props.onChangeText('1'));
    act(() => field('Budget minutes').props.onChangeText('30'));
    await act(async () => {
      await findButton(tree, 'Save changes')!.props.onPress();
    });
    expect(saved[0]!.screenTimeBudgetMinutes).toBe(90);

    act(() => field('Today hours').props.onChangeText('2'));
    await act(async () => {
      await findButton(tree, "Log today's screen time")!.props.onPress();
    });
    expect(logged).toEqual([[120, 90]]);
    tree.unmount();
  });
});

describe('activity history page', () => {
  it('groups moments under a heading per day', () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);
    const event = (id: string, at: Date) => ({ id, type: 'WORKOUT', occurredAt: at.toISOString(), metadata: {} }) as any;
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<ActivityHistoryScreen events={[event('a', now), event('b', yesterday)]} onClose={() => {}} />);
    });
    const rendered = json(tree);
    expect(rendered).toContain('Today');
    expect(rendered).toContain('Yesterday');
    expect(rendered).toContain('2 logs');
    tree.unmount();
  });

  it("says how many steps, and the workout's name when it has one", () => {
    expect(describeEvent({ id: 's', type: 'STEP_ACTIVITY', occurredAt: '', metadata: { steps: 8432 } } as any)).toBe(`Steps · ${(8432).toLocaleString()}`);
    expect(describeEvent({ id: 'n', type: 'WORKOUT', occurredAt: '', metadata: { workoutType: 'strength', durationMinutes: 45, name: 'Push day' } } as any)).toBe('Push day · 45m');
    expect(describeEvent({ id: 'u', type: 'WORKOUT', occurredAt: '', metadata: { workoutType: 'strength', durationMinutes: 0 } } as any)).toBe('Workout');
    expect(describeEvent({ id: 'c', type: 'WORKOUT', occurredAt: '', metadata: { workoutType: 'running' } } as any)).toBe('Running');
  });

  it('names water, sleep and each mind game rather than a generic moment', () => {
    expect(describeEvent({ id: 'w', type: 'HYDRATION', occurredAt: '', metadata: { ml: 250 } } as any, 'metric')).toBe('Water · 250 mL');
    // Imperial unless told otherwise, like the rest of the app.
    expect(describeEvent({ id: 'w', type: 'HYDRATION', occurredAt: '', metadata: { ml: 237 } } as any)).toBe('Water · 8 fl oz');
    expect(describeEvent({ id: 'w', type: 'HYDRATION', occurredAt: '', metadata: { ml: 237 } } as any, 'imperial')).toBe('Water · 8 fl oz');
    expect(describeEvent({ id: 'z', type: 'SLEEP', occurredAt: '', metadata: { asleepMinutes: 450 } } as any)).toBe('Sleep · 7h 30m');
    expect(describeEvent({ id: 'p', type: 'BRAIN_TRAINING', occurredAt: '', metadata: { game: 'wordPuzzle', score: 4 } } as any)).toBe('Daily word puzzle');
    expect(describeEvent({ id: 'j', type: 'BRAIN_TRAINING', occurredAt: '', metadata: { game: 'petJeopardy', score: 3, points: 1200 } } as any)).toBe('Pet Jeopardy · 1200 points');
  });

  it("shows a day's water as one row with Today's total, and none once every cup is taken back", () => {
    const drink = (id: string, at: string, ml = 250) => ({ id, type: 'HYDRATION', occurredAt: at, metadata: { ml } }) as any;
    const steps = { id: 's', type: 'STEP_ACTIVITY', occurredAt: '2026-11-06T17:00:00Z', metadata: { steps: 10 } } as any;
    // Newest first, as the page lists them: two cups in the morning, two later, one taken back.
    const rows = historyRows([
      drink('e', '2026-11-06T18:25:00Z', -250),
      drink('d', '2026-11-06T18:24:00Z'),
      drink('c', '2026-11-06T18:23:00Z'),
      steps,
      drink('b', '2026-11-06T09:01:00Z'),
      drink('a', '2026-11-06T09:00:00Z'),
    ]);
    expect(rows.map((row) => row.key)).toEqual(['e', 's']);
    expect(describeRow(rows[0]!.events, 'metric')).toBe('Water · 750 mL');
    // Added and taken back again: nothing to show.
    expect(historyRows([drink('y', '2026-11-06T18:25:00Z', -250), drink('x', '2026-11-06T18:24:00Z')])).toEqual([]);
  });
});

describe('lift progress', () => {
  const bench = (day: string, weight: number, reps: number) =>
    ({
      id: day,
      type: 'WORKOUT',
      occurredAt: `2026-09-${day}T12:00:00Z`,
      metadata: {
        workoutType: 'strength',
        durationMinutes: 60,
        exercises: [{ id: 'e', name: 'Bench Press', muscleGroup: 'chest', sets: [{ id: 's', reps, weight, unit: 'lb', completed: true }] }],
      },
    }) as any;
  const lifter = { ...profile, sex: 'male' as const, weightKg: 80, weightUnit: 'lb' as const };

  it('opens from the arrow on Personal records', () => {
    let opened = 0;
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<ProfileScreen profile={profile} events={[]} onClose={() => {}} onOpenLiftProgress={() => (opened += 1)} />);
    });
    act(() => byLabel(tree, 'See lift progress')!.props.onPress());
    expect(opened).toBe(1);
    tree.unmount();
  });

  it('shows the latest estimated max, the change since the first session, and each session', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<LiftProgressScreen profile={lifter} events={[bench('10', 185, 5), bench('20', 205, 5)]} onClose={() => {}} />);
    });
    const rendered = json(tree);
    // 205 x 5 -> ~239 lb; 185 x 5 -> ~216 lb.
    expect(rendered).toMatch(/23[89]/);
    expect(rendered).toMatch(/\+2[34] lb since/);
    expect(rendered).toContain('Bench Press · 205 lb × 5');
    expect(rendered).toContain('more to ');
    tree.unmount();
  });

  it('keeps the headline numbers but locks the graph and sessions behind Plus', () => {
    let opened = 0;
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <LiftProgressScreen profile={lifter} events={[bench('10', 185, 5), bench('20', 205, 5)]} locked onOpenPlus={() => (opened += 1)} onClose={() => {}} />,
      );
    });
    const rendered = json(tree);
    expect(rendered).toMatch(/23[89]/);
    expect(tree.root.findAll((n) => n.props.testID === 'lift-progress-chart')).toHaveLength(0);
    expect(rendered).not.toContain('Bench Press · 205 lb × 5');
    act(() => findButton(tree, 'See Plus')!.props.onPress());
    expect(opened).toBe(1);
    tree.unmount();
  });

  it('says so when a lift has nothing logged', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<LiftProgressScreen profile={lifter} events={[bench('10', 185, 5)]} onClose={() => {}} />);
    });
    act(() => findButton(tree, 'Squat')!.props.onPress());
    expect(json(tree)).toContain('No squat logged yet');
    tree.unmount();
  });
});
