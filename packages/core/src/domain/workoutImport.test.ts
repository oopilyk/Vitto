import { describe, expect, it } from 'vitest';
import {
  WorkoutImportError,
  importedWorkoutEvents,
  importedWorkoutId,
  matchExercise,
  parseCsv,
  parseDurationMinutes,
  parseImportDate,
  parseWorkoutCsv,
} from './workoutImport';

const STRONG = `Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE
2024-03-05 18:02:11,"Push Day",1h 5m,"Bench Press (Barbell)",W,95,10,0,0,,,
2024-03-05 18:02:11,"Push Day",1h 5m,"Bench Press (Barbell)",1,185,5,0,0,,,8
2024-03-05 18:02:11,"Push Day",1h 5m,"Bench Press (Barbell)",2,185,5,0,0,,,
2024-03-05 18:02:11,"Push Day",1h 5m,"Bench Press (Dumbbell)",1,60,10,0,0,,,
2024-03-05 18:02:11,"Push Day",1h 5m,"Rest Timer",Rest Timer,0,0,0,90,,,
2024-03-05 18:02:11,"Push Day",1h 5m,"Triceps Pushdown (Cable - Straight Bar)",1,50,12,0,0,,,
2024-03-07 07:30:00,"Morning Run",32m,"Running",1,0,0,3.1,1920,,"Easy, felt good",
`;

const STRONG_OLD = `Date;Workout Name;Exercise Name;Set Order;Weight;Weight Unit;Reps;RPE;Distance;Distance Unit;Seconds;Notes;Workout Notes;Workout Duration
2021-01-10 09:00:00;Legs;Squat (Barbell);1;100;kg;5;;;;;;;45m
2021-01-10 09:00:00;Legs;Squat (Barbell);2;102,5;kg;5;;;;;;;45m
`;

const HEVY = `"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_lbs","reps","distance_miles","duration_seconds","rpe"
"Pull","18 Nov 2026, 07:12","18 Nov 2026, 08:02","","Lat Pulldown (Cable)",,"",0,"warmup",70,12,,,
"Pull","18 Nov 2026, 07:12","18 Nov 2026, 08:02","","Lat Pulldown (Cable)",,"",1,"normal",140,10,,,8.5
"Pull","18 Nov 2026, 07:12","18 Nov 2026, 08:02","","Pull Up",,"",0,"normal",,8,,,
"Pull","18 Nov 2026, 07:12","18 Nov 2026, 08:02","","Bicep Curl (Dumbbell)",,"",0,"normal",30,12,,,
`;

describe('workout import', () => {
  it('reads a Strong export: groups sets into workouts, drops warm-ups and rest timers', () => {
    const result = parseWorkoutCsv(STRONG, 'lb');
    expect(result.source).toBe('strong');
    expect(result.unitStated).toBe(false);
    expect(result.warmupSets).toBe(1);
    expect(result.workouts).toHaveLength(2);
    const [push, run] = result.workouts;
    expect(push!.name).toBe('Push Day');
    expect(push!.durationMinutes).toBe(65);
    expect(push!.startedAt).toEqual(new Date(2024, 2, 5, 18, 2, 11));
    expect(push!.exercises.map((e) => e.name)).toEqual(['Bench Press', 'Dumbbell Bench Press', 'Tricep Pushdown']);
    expect(push!.exercises[0]!.sets.map((s) => [s.weight, s.reps, s.unit])).toEqual([[185, 5, 'lb'], [185, 5, 'lb']]);
    expect(push!.exercises[0]!.sets[0]!.rpe).toBe(8);
    // A run: distance and time, no sets, read in miles for a pounds lifter.
    expect(run!.exercises[0]).toMatchObject({ name: 'Running', distance: true, sets: [] });
    expect(run!.distanceKm).toBeCloseTo(4.99, 2);
    expect(run!.notes).toBe('Easy, felt good');
  });

  it('reads the old semicolon Strong layout, with its unit column and decimal commas', () => {
    const result = parseWorkoutCsv(STRONG_OLD, 'lb');
    expect(result.workouts[0]!.durationMinutes).toBe(45);
    expect(result.workouts[0]!.exercises[0]!.sets.map((s) => [s.weight, s.unit])).toEqual([[100, 'kg'], [102.5, 'kg']]);
  });

  it('reads a Hevy export, taking the unit from the header and the length from start and end', () => {
    const result = parseWorkoutCsv(HEVY, 'kg');
    expect(result.source).toBe('hevy');
    expect(result.unitStated).toBe(true);
    expect(result.warmupSets).toBe(1);
    const [pull] = result.workouts;
    expect(pull!.durationMinutes).toBe(50);
    expect(pull!.exercises.map((e) => e.name)).toEqual(['Lat Pulldown', 'Pull Ups', 'Bicep Curl']);
    expect(pull!.exercises[0]!.sets).toEqual([expect.objectContaining({ weight: 140, reps: 10, unit: 'lb', rpe: 8.5 })]);
    expect(pull!.exercises[1]).toMatchObject({ bodyweight: true, muscleGroup: 'back' });
  });

  it('turns workouts into log entries once: importing the same file again adds nothing', () => {
    const imported = parseWorkoutCsv(STRONG, 'lb');
    const first = importedWorkoutEvents('u1', imported, new Set());
    expect(first).toHaveLength(2);
    expect(first[0]).toMatchObject({ type: 'WORKOUT', source: 'manual', userId: 'u1' });
    expect(first[0]!.metadata).toMatchObject({ importedFrom: 'strong', workoutType: 'strength', name: 'Push Day' });
    expect(first[1]!.metadata.workoutType).toBe('cardio');
    // Dated when it ended, like a workout logged in the app.
    expect(first[0]!.occurredAt).toBe(new Date(2024, 2, 5, 19, 7, 11).toISOString());
    expect(first[0]!.metadata.stats?.completedSets).toBe(4);
    const again = importedWorkoutEvents('u1', imported, new Set(first.map((event) => event.metadata.workoutId!)));
    expect(again).toHaveLength(0);
    expect(first[0]!.metadata.workoutId).toBe(importedWorkoutId('strong', imported.workouts[0]!));
  });

  it('says plainly when the file is not a workout export', () => {
    expect(() => parseWorkoutCsv('name,calories\nApple,95\n', 'lb')).toThrow(WorkoutImportError);
    expect(() => parseWorkoutCsv('', 'lb')).toThrow(WorkoutImportError);
  });

  it('matches other apps’ names to the library, and guesses a muscle for the rest', () => {
    expect(matchExercise('Squat (Barbell)')).toMatchObject({ name: 'Squat', muscleGroup: 'legs' });
    expect(matchExercise('Overhead Press (Barbell)')).toMatchObject({ name: 'Shoulder Press', muscleGroup: 'shoulders' });
    expect(matchExercise('Chin Up')).toMatchObject({ name: 'Chin Ups', bodyweight: true });
    expect(matchExercise('Bench Press (Smith Machine)')).toMatchObject({ name: 'Smith Machine Bench Press' });
    expect(matchExercise('Incline Bench Press (Dumbbell)')).toMatchObject({ name: 'Incline Dumbbell Press' });
    expect(matchExercise('Bench Press (Dumbbell)')).toMatchObject({ name: 'Dumbbell Bench Press' });
    expect(matchExercise('Zercher Squat')).toEqual({ name: 'Zercher Squat', muscleGroup: 'legs', bodyweight: false });
    expect(matchExercise('Mystery Move')).toMatchObject({ muscleGroup: 'other' });
  });

  it('parses the pieces', () => {
    expect(parseCsv('a,"b ""q"", c"\n1,2\n', ',')).toEqual([['a', 'b "q", c'], ['1', '2']]);
    expect(parseDurationMinutes('1h 5m', false)).toBe(65);
    expect(parseDurationMinutes('1:05:00', false)).toBe(65);
    expect(parseDurationMinutes('3900', true)).toBe(65);
    expect(parseImportDate('5 Mar 2024, 18:02')).toEqual(new Date(2024, 2, 5, 18, 2));
    expect(parseImportDate('nonsense')).toBeUndefined();
  });
});
