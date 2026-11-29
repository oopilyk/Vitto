// The shared heart of Vitto: pure domain logic plus the services that only need a
// Supabase client, which each app injects through `configureCore`.
export * from './i18n';
export * from './domain/affirmations';
export * from './domain/ageGate';
export * from './domain/careAreas';
export * from './domain/careToast';
export * from './domain/coins';
export * from './domain/strengthRanks';
export * from './domain/oneRepMax';
export * from './domain/trophies';
export * from './domain/achievements';
export * from './domain/workoutTemplates';
export * from './domain/trainingSchedule';
export * from './domain/repeatableMeals';
export * from './domain/savedMeals';
export * from './domain/trends';
export * from './domain/foodEffects';
export * from './domain/health';
export * from './domain/pet';
export * from './domain/roomThemes';
export * from './domain/friends';
export * from './domain/friendRequests';
export * from './domain/petHealthEngine';
export * from './domain/strengthProgression';
export * from './domain/personalRecords';
export * from './domain/runRecords';
export * from './domain/workoutLimits';
export * from './domain/initials';
export * from './domain/foodSuggestions';
export * from './domain/removedEvents';
export * from './domain/mealSlots';
export * from './domain/weightLog';
export * from './domain/weeklyRecap';
export * from './domain/petJournal';
export * from './domain/reactions';
export * from './domain/contentFilter';
export * from './domain/safety';
export * from './domain/strengthStandards';
export * from './domain/petVoice';
export * from './domain/bond';
export * from './domain/petStats';
export * from './domain/decay';
export * from './domain/hunger';
export * from './domain/devAccess';
export * from './domain/petCondition';
export * from './domain/petStatusEffects';
export * from './domain/socialPetStatus';
export * from './domain/screenTime';
export * from './domain/reminders';
export * from './domain/streaks';
export * from './domain/insights';
export * from './dev/seedEvents';
export * from './domain/macros';
export * from './domain/mealAnalysis';
export * from './domain/mealText';
export * from './domain/macroTargets';
export * from './domain/onboarding';
export * from './domain/nutritionSummary';
export * from './domain/hydration';
export * from './domain/dailyRecap';
export * from './domain/dayGoals';
export * from './domain/brainGames';
export * from './domain/mathRun';
export * from './domain/wordPuzzle';
export * from './domain/wordGarden';
export * from './domain/countryGuess';
export * from './domain/fourCorners';
export * from './domain/petJeopardy';
export * from './domain/workout';
export * from './domain/workoutImport';
export * from './domain/carePartners';
export * from './domain/ids';
export * from './config';
export * from './errorMessage';
export * from './foodDatabase';
export * from './describeMeal';
export * from './data/wordPuzzleWords';
export * from './data/countries';
export * from './data/cheekyWords';
export * from './data/triviaQuestions';
export * from './data/jeopardyQuestions';
export * from './auth';
export * from './supabaseRepository';
export * from './domain/companionBridge';
/**
 * The AI companion, namespaced on purpose: it is a closed module that also runs
 * inside the Supabase edge function, and it has its own `clamp` and `WEEKDAYS`
 * that would collide with core's under a flat `export *`.
 */
// Without the prompts: see companion/client.ts.
export * as companion from './companion/client';
/** The dials are set on the pet by the app, so the type is reachable without the namespace. */
export type { PersonalityDials } from './companion/types';
