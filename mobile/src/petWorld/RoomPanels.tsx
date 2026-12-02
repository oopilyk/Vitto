import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import {
  type MacroTotals,
  type SavedMeal,
  type RepeatableMeal,
  normalizeSavedMealName,
  foodNameText,
} from '@vitto/core';
import { LogProgress } from '../components/logKit';
import { WaterLog, type WaterLogProps } from '../components/WaterLog';
import { layout } from '../theme';
import { formatLocale, t, tx } from '../i18n';
import { useTourTarget } from '../tour/FirstRunTour';
import {
  PanelActionBar,
  PanelEmpty,
  PanelPage,
  useRoomBarInset,
  PanelRow,
  PanelSection,
  useRoomTask,
  RoomWindowSlot,
  useScrollToWindowOnLog,
} from './RoomPanel';

/**
 * What each room's page holds (see RoomPanel): the room's logging, laid out
 * so the usual thing is one tap and nothing is more than two.
 *
 *   Kitchen  the meal logger itself, open on Search: the meals eaten lately
 *            are right there to log again. The Camera (barcodes and photos),
 *            Describe, Meals and Water are tabs pinned at the page's foot.
 *   Gym      two tabs pinned at the page's foot. Workouts is the workout
 *            screen itself: today's routine and the rotation (edit, reorder,
 *            create), exercises picked by hand, past sessions to repeat, and
 *            the session, all in the page. Cardio logs a walk, run or ride:
 *            the activity and minutes used last are already chosen, so the
 *            usual one is a single tap, with a distance if they want one; a
 *            past one logs again with a +. Kept as a routine ("Morning walk",
 *            made in Other activity), it is listed first and Log logs it.
 */

// --- Food ------------------------------------------------------------------

/**
 * The meal logger's ways in. `recent` is search with the keyboard down, as the
 * Kitchen opens. `camera` is barcodes and meal photos through one viewfinder
 * (`photo` and `scan` open it on that mode); `describe` is the meal in a sentence.
 */
export type MealEntry = 'search' | 'camera' | 'photo' | 'scan' | 'describe' | 'recent';

type FoodTab = 'search' | 'camera' | 'describe' | 'meals' | 'water';

export interface FoodPanelProps {
  /**
   * The meal logger, opened in the page on this way in; `close` is what it
   * calls when done. The page's pinned bar switches between the ways in, so
   * the logger's own switch is not needed.
   */
  renderMealLogger: (entry: MealEntry, close: () => void) => ReactNode;
  /** Eaten so far against the day's targets, at the top of the Meals tab. */
  today?: { consumed: MacroTotals; targets: MacroTotals };
  /** Meals kept to log again in one tap. */
  savedMeals?: readonly SavedMeal[];
  /**
   * What they have eaten lately: the Meals tab offers each to keep, in one
   * tap, under its own name. Nothing is typed, and logging is never interrupted.
   */
  recentMeals?: readonly RepeatableMeal[];
  onSaveMeal?: (name: string, analysis: RepeatableMeal['analysis']) => Promise<string | null>;
  /** Today's water and how to add to it: shows a Water tab when given. */
  water?: WaterLogProps;
  onLogSavedMeal?: (meal: SavedMeal) => Promise<void>;
  onDeleteSavedMeal?: (id: string) => Promise<void> | void;
}

/**
 * The Kitchen's page is the meal logger itself, opened on Search with the
 * keyboard down, so the meals eaten lately are the first thing under the
 * window. The pinned bar's tabs switch to the Camera (barcodes and photos),
 * Describe, Meals or Water; logging a meal (or putting the logger away) comes
 * back to Search.
 */
export function FoodPanel({ renderMealLogger, today, savedMeals = [], onLogSavedMeal, onDeleteSavedMeal, recentMeals, onSaveMeal, water }: FoodPanelProps) {
  const task = useRoomTask();
  const [tab, setTab] = useState<FoodTab>('search');
  // The open tab renders from these on every pass, so it never shows a stale
  // day: the logger and the water count are the app's latest.
  const latest = useRef({ renderMealLogger, today, savedMeals, onLogSavedMeal, onDeleteSavedMeal, recentMeals, onSaveMeal, water });
  latest.current = { renderMealLogger, today, savedMeals, onLogSavedMeal, onDeleteSavedMeal, recentMeals, onSaveMeal, water };

  const show = useCallback(
    (next: FoodTab, arriving = false) => {
      setTab(next);
      if (next === 'water') {
        task.open(() => <WaterTab water={latest.current.water} />, { keepBars: true });
        return;
      }
      if (next === 'meals') {
        task.open(() => <MealsTab {...latest.current} />, { keepBars: true });
        return;
      }
      // Search with the keyboard up when it is asked for; down on the way in.
      const entry: MealEntry = next === 'search' && arriving ? 'recent' : next;
      task.open(() => latest.current.renderMealLogger(entry, () => show('search', true)), { keepBars: true });
    },
    [task.open],
  );

  // The room opens on Search. Before the first paint, so the page never shows empty.
  useLayoutEffect(() => {
    show('search', true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // What the Kitchen's tip points at (see roomTip).
  const tabsTourRef = useTourTarget('foodTabs');
  const tabs: { icon: FoodTab; label: string; hint: string }[] = [
    { icon: 'search', label: t('Search'), hint: t('Search foods') },
    { icon: 'camera', label: t('Camera'), hint: t('Scan a barcode or photograph a meal') },
    { icon: 'describe', label: t('Describe'), hint: t('Say or type what you ate') },
    { icon: 'meals', label: t('Meals'), hint: t('Your saved meals') },
    ...(water ? [{ icon: 'water' as const, label: t('Water'), hint: t('Log water') }] : []),
  ];
  return (
    <PanelPage
      footer={
        <View ref={tabsTourRef} collapsable={false}>
          <PanelActionBar
            active={tab}
            actions={tabs.map((item) => ({
              ...item,
              onPress: () => {
                if (item.icon !== tab) show(item.icon);
              },
            }))}
          />
        </View>
      }
    >
      {null}
    </PanelPage>
  );
}

/** The Kitchen's Water tab: the day's cups, big, a tap each. */
function WaterTab({ water }: { water: FoodPanelProps['water'] }) {
  const barInset = useRoomBarInset();
  const scroller = useRef<ScrollView>(null);
  useScrollToWindowOnLog(scroller);
  return (
    <ScrollView ref={scroller} contentContainerStyle={{ padding: 16, paddingBottom: 16 + barInset, gap: 14 }} showsVerticalScrollIndicator={false}>
      <RoomWindowSlot />
      {water ? <WaterLog {...water} /> : null}
    </ScrollView>
  );
}

/** A row of LogProgress's bars without its own card: the Water tab's card holds two. */
const MACRO_ROW = { marginHorizontal: 0, marginTop: 0, padding: 0, backgroundColor: 'transparent' } as const;

/**
 * The Kitchen's Meals tab: where the day's eating stands, then the meals kept
 * for meal prep, each logged in one tap.
 */
function MealsTab({
  today,
  savedMeals = [],
  onLogSavedMeal,
  onDeleteSavedMeal,
  recentMeals = [],
  onSaveMeal,
}: Pick<FoodPanelProps, 'today' | 'savedMeals' | 'onLogSavedMeal' | 'onDeleteSavedMeal' | 'recentMeals' | 'onSaveMeal'>) {
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const barInset = useRoomBarInset();
  const scroller = useRef<ScrollView>(null);
  useScrollToWindowOnLog(scroller);
  // Eaten lately and not kept yet: each a tap from being one of their meals.
  const kept = new Set(savedMeals.map((meal) => meal.name.toLowerCase()));
  const toKeep = onSaveMeal
    ? recentMeals.filter((meal) => !kept.has(normalizeSavedMealName(meal.name).toLowerCase())).slice(0, 6)
    : [];
  return (
    <ScrollView ref={scroller} contentContainerStyle={{ padding: 16, paddingBottom: 16 + barInset, gap: 14 }} showsVerticalScrollIndicator={false}>
      <RoomWindowSlot />
      {today ? (
        // Two by two: four bars in one row left each too narrow for its figures.
        <View style={[layout.card, { padding: 18, gap: 14 }]}>
          <LogProgress
            style={MACRO_ROW}
            items={[
              { label: t('Calories'), value: today.consumed.calories, goal: today.targets.calories, unit: 'kcal' },
              { label: t('Protein'), value: today.consumed.proteinGrams, goal: today.targets.proteinGrams, unit: 'g' },
            ]}
          />
          <LogProgress
            style={MACRO_ROW}
            items={[
              { label: t('Carbs'), value: today.consumed.carbsGrams, goal: today.targets.carbsGrams, unit: 'g' },
              { label: t('Fat'), value: today.consumed.fatGrams, goal: today.targets.fatGrams, unit: 'g' },
            ]}
          />
        </View>
      ) : null}
      <PanelSection
        title={t('Your meals')}
        action={savedMeals.length > 0 && onDeleteSavedMeal ? { label: editing ? t('Done') : t('Edit'), onPress: () => setEditing((on) => !on) } : undefined}
      >
        {savedMeals.length === 0 ? (
          <PanelEmpty>
            {t('Prep the same meals? Keep one from the list below, and it logs in one tap from here.')}
          </PanelEmpty>
        ) : (
          savedMeals.map((meal) => (
            <PanelRow
              key={meal.id}
              title={foodNameText(meal.name)}
              detail={t('{calories} kcal · {protein}g protein', { calories: Math.round(meal.analysis.macros.calories).toLocaleString(formatLocale()), protein: Math.round(meal.analysis.macros.proteinGrams) })}
              more={t('{carbs}g carbs · {fat}g fat', { carbs: Math.round(meal.analysis.macros.carbsGrams), fat: Math.round(meal.analysis.macros.fatGrams) })}
              action={
                editing
                  ? { label: t('Delete {name}', { name: meal.name }), text: t('Delete'), onPress: () => onDeleteSavedMeal?.(meal.id) }
                  : onLogSavedMeal
                    ? { label: t('Log {name} now', { name: meal.name }), text: tx('button: log this now', 'Log'), onPress: () => onLogSavedMeal(meal) }
                    : undefined
              }
            />
          ))
        )}
      </PanelSection>
      {toKeep.length > 0 && !editing ? (
        <PanelSection title={t("Add from what you've eaten")}>
          {problem ? <PanelEmpty>{problem}</PanelEmpty> : null}
          {toKeep.map((meal) => (
            <PanelRow
              key={meal.key}
              title={foodNameText(meal.name)}
              detail={t('{calories} kcal · {protein}g protein', { calories: Math.round(meal.analysis.macros.calories).toLocaleString(formatLocale()), protein: Math.round(meal.analysis.macros.proteinGrams) })}
              more={t('{carbs}g carbs · {fat}g fat', { carbs: Math.round(meal.analysis.macros.carbsGrams), fat: Math.round(meal.analysis.macros.fatGrams) })}
              action={{
                label: t('Keep {name} in your meals', { name: meal.name }),
                text: t('+ Add'),
                onPress: async () => {
                  const refused = await onSaveMeal!(meal.name, meal.analysis);
                  setProblem(refused);
                  if (refused) throw new Error(refused);
                },
              }}
            />
          ))}
        </PanelSection>
      ) : null}
    </ScrollView>
  );
}

// --- Gym -------------------------------------------------------------------

export interface GymPanelProps {
  /**
   * The workout screen as the Gym's own page (its `inRoom`): today's routine,
   * the rotation with its Edit, creating a routine, picking exercises, recent
   * sessions, and then the session itself, all under the window. `reopen` is
   * what it calls when a workout is finished or put away: back to a fresh page.
   * Walks, runs and rides are exercises in it, logged by distance and time.
   */
  renderWorkout: (reopen: () => void) => ReactNode;
}

/**
 * The Gym's page is the workout screen itself, as the Kitchen's is the meal
 * logger: nothing to tap through to. A session left half done is picked up
 * where it was (the screen keeps it on the phone).
 */
export function GymPanel({ renderWorkout }: GymPanelProps) {
  const task = useRoomTask();
  const latest = useRef(renderWorkout);
  latest.current = renderWorkout;
  const show = useCallback(
    () => task.open(() => latest.current(show), { keepBars: true }),
    [task.open],
  );
  // Before the first paint, so the page never shows empty.
  useLayoutEffect(() => {
    show();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <PanelPage>{null}</PanelPage>;
}
