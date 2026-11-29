import { newId } from './ids';
import type { HealthEvent, WeightUnit, WorkoutExercise, WorkoutMetadata, WorkoutSet } from './health';
import { calculateWorkoutStats, exerciseLibrary, tracksDistance } from './workout';

/**
 * Workout history from another app's CSV export, for someone switching to
 * Vitto: Strong ("Export Strong Data") and Hevy ("Export Workouts"), and any
 * export with the same kinds of columns.
 *
 * Columns are found by what their header says, not by position, because both
 * apps have changed their layout over the years (Strong once had a "Weight
 * Unit" column, later put the unit in the header; Hevy writes weight_kg or
 * weight_lbs by the lifter's setting). Anything the header does not say falls
 * back to the unit the person picks.
 *
 * Imported workouts are history: saved straight to the log, never through the
 * pet engine, so a year of old sessions does not pay out a year of XP and
 * coins in one go.
 */

export type ImportSource = 'strong' | 'hevy' | 'csv';

export interface ImportedWorkout {
  /** When it started. */
  startedAt: Date;
  name: string;
  durationMinutes: number;
  exercises: WorkoutExercise[];
  distanceKm?: number;
  notes?: string;
}

export interface WorkoutImport {
  source: ImportSource;
  workouts: ImportedWorkout[];
  /** Rows that were read but could not be used (no date, no exercise). */
  skippedRows: number;
  /** Warm-up sets left out, so they do not count toward volume or records. */
  warmupSets: number;
  /** Whether the file says what its weights are in. When not, they were read in the unit passed in. */
  unitStated: boolean;
}

export class WorkoutImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkoutImportError';
  }
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** RFC 4180 rows: quoted fields, doubled quotes, newlines inside quotes. */
export const parseCsv = (text: string, delimiter: string): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (quoted) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
};

/** Comma, unless the header has more semicolons (Strong in some locales). */
const delimiterOf = (text: string): string => {
  const header = text.slice(0, text.search(/\r?\n/) === -1 ? text.length : text.search(/\r?\n/));
  return (header.match(/;/g)?.length ?? 0) > (header.match(/,/g)?.length ?? 0) ? ';' : ',';
};

const normalizeHeader = (header: string) => header.replace(/^﻿/, '').trim().toLowerCase().replace(/_/g, ' ');

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

const number = (value: string | undefined): number | undefined => {
  if (value === undefined) return undefined;
  const cleaned = value.trim().replace(/\s/g, '');
  if (!cleaned) return undefined;
  // "62,5" from a semicolon export is a decimal comma.
  const parsed = Number(cleaned.includes(',') && !cleaned.includes('.') ? cleaned.replace(',', '.') : cleaned.replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : undefined;
};

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/**
 * "2024-03-05 18:02:11" (Strong, local time), "5 Mar 2024, 18:02" (Hevy, local
 * time), or anything ISO. Local times are read as the phone's own time zone,
 * which is where the workout was logged for nearly everyone.
 */
export const parseImportDate = (value: string | undefined): Date | undefined => {
  if (!value) return undefined;
  const text = value.trim();
  const local = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (local) {
    const [, y, mo, d, h = '0', mi = '0', s = '0'] = local;
    return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  }
  const named = /^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (named) {
    const [, d, mon, y, h, mi, s = '0'] = named;
    const month = MONTHS[mon!.toLowerCase()];
    if (month !== undefined) return new Date(Number(y), month, Number(d), Number(h), Number(mi), Number(s));
  }
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? undefined : new Date(parsed);
};

/** "1h 5m", "45m", "1:05:00", "3900" (seconds) -> minutes. */
export const parseDurationMinutes = (value: string | undefined, plainNumberIsSeconds: boolean): number | undefined => {
  if (!value?.trim()) return undefined;
  const text = value.trim().toLowerCase();
  const clock = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (clock) {
    const [, a, b, c] = clock;
    return c === undefined ? Number(a) + Number(b) / 60 : Number(a) * 60 + Number(b) + Number(c) / 60;
  }
  const parts = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(h|hr|hours?|m|min|mins|minutes?|s|sec|secs|seconds?)\b/g)];
  if (parts.length > 0) {
    return parts.reduce((sum, [, amount, unit]) => {
      const n = Number(amount);
      return sum + (unit!.startsWith('h') ? n * 60 : unit!.startsWith('s') ? n / 60 : n);
    }, 0);
  }
  const plain = number(text);
  if (plain === undefined) return undefined;
  return plainNumberIsSeconds ? plain / 60 : plain;
};

const unitInHeader = (header: string): 'kg' | 'lb' | undefined =>
  /\b(lbs?|pounds?)\b/.test(header) ? 'lb' : /\b(kgs?|kilograms?)\b/.test(header) ? 'kg' : undefined;

/** Kilometres per one of the distance unit. */
const distanceFactor = (unit: string | undefined): number | undefined => {
  if (!unit) return undefined;
  const u = unit.toLowerCase();
  if (/\b(mi|miles?)\b/.test(u)) return 1.609344;
  if (/\b(km|kilometers?|kilometres?)\b/.test(u)) return 1;
  if (/\b(m|meters?|metres?)\b/.test(u)) return 0.001;
  if (/\b(ft|feet)\b/.test(u)) return 0.0003048;
  if (/\b(yd|yards?)\b/.test(u)) return 0.0009144;
  return undefined;
};

// ---------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------

type LibraryRow = (typeof exerciseLibrary)[number];
const byLowerName = new Map<string, LibraryRow>(exerciseLibrary.map((row) => [row[0].toLowerCase(), row]));

/** The other apps' names for moves the library already has. */
const ALIASES: Record<string, string> = {
  'overhead press': 'Shoulder Press',
  'military press': 'Shoulder Press',
  'strict press': 'Shoulder Press',
  'bench press': 'Bench Press',
  'biceps curl': 'Bicep Curl',
  'triceps pushdown': 'Tricep Pushdown',
  'triceps extension': 'Overhead Tricep Extension',
  'lying triceps extension': 'Skull Crushers',
  'skullcrusher': 'Skull Crushers',
  'pull up': 'Pull Ups',
  'pullup': 'Pull Ups',
  'chin up': 'Chin Ups',
  'push up': 'Push Ups',
  'pushup': 'Push Ups',
  'lunge': 'Lunges',
  'walking lunge': 'Walking Lunges',
  'crunch': 'Crunches',
  'sit up': 'Sit Ups',
  'shrug': 'Shrugs',
  'bent over row': 'Barbell Row',
  'bent over one arm row': 'Dumbbell Row',
  'romanian deadlift': 'Romanian Deadlift',
  'rdl': 'Romanian Deadlift',
  'lat pulldown': 'Lat Pulldown',
  'seated row': 'Seated Cable Row',
  'cable row': 'Seated Cable Row',
  'chest fly': 'Chest Fly',
  'fly': 'Chest Fly',
  'reverse fly': 'Rear Delt Fly',
  'leg raise': 'Leg Raises',
  'hanging knee raise': 'Hanging Leg Raise',
  'treadmill': 'Running',
  'run': 'Running',
  'walk': 'Walking',
  'cycling': 'Cycling',
  'bike': 'Cycling',
  'stationary bike': 'Cycling',
  'rowing machine': 'Rowing',
  'stair stepper': 'Stair Climber',
  'swim': 'Swimming',
};

/** Equipment that names a different library move: "Bench Press (Dumbbell)" is "Dumbbell Bench Press". */
const EQUIPMENT_PREFIX = new Set(['dumbbell', 'machine', 'smith machine', 'cable', 'ez bar', 'trap bar', 'kettlebell']);

const BODYWEIGHT_EQUIPMENT = /\b(bodyweight|assisted|weighted)\b/;

/** A muscle group for a move the library does not have, from the words in its name. */
const guessMuscleGroup = (name: string): string => {
  const n = name.toLowerCase();
  if (/\b(run|walk|jog|cycl|bike|row(ing)? machine|elliptical|stair|swim|hike|treadmill|cardio|jump rope|burpee)/.test(n)) return 'cardio';
  if (/\b(curl)\b/.test(n) && !/\b(leg|hamstring|nordic)\b/.test(n)) return 'biceps';
  if (/\b(tricep|triceps|pushdown|skull|kickback|dip)/.test(n)) return 'triceps';
  if (/\b(squat|leg|lunge|calf|glute|hip|deadlift|hamstring|quad|step up|thrust|adduct|abduct)/.test(n)) return 'legs';
  if (/\b(row|pull|lat|chin|back|shrug|face pull)/.test(n)) return 'back';
  if (/\b(bench|chest|fly|pec|push up|pushup)/.test(n)) return 'chest';
  if (/\b(shoulder|overhead|lateral|raise|delt|press)/.test(n)) return 'shoulders';
  if (/\b(ab|abs|crunch|plank|core|oblique|twist|sit up|hollow|carry)/.test(n)) return 'core';
  return 'other';
};

/**
 * The library move an imported name is, or the name as it came with a guessed
 * muscle group. Matching matters: records, strength ranks and starting weights
 * are looked up by the library's names.
 */
export const matchExercise = (raw: string): { name: string; muscleGroup: string; bodyweight: boolean } => {
  const name = raw.trim().replace(/\s+/g, ' ');
  const lower = name.toLowerCase();
  const exact = byLowerName.get(lower);
  if (exact) return { name: exact[0], muscleGroup: exact[1], bodyweight: exact[2] === 'bodyweight' };

  const paren = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(name);
  const base = (paren ? paren[1]! : name).trim().toLowerCase().replace(/-/g, ' ');
  const equipment = paren ? paren[2]!.trim().toLowerCase() : '';
  const singular = (text: string) => text.replace(/s$/, '');
  // "Incline Bench Press (Dumbbell)" is the library's "Incline Dumbbell Press".
  const dumbbellPress = equipment === 'dumbbell' && /bench press$/.test(base) ? [base.replace(/(bench )?press$/, 'dumbbell press')] : [];
  const candidates = [
    ...(EQUIPMENT_PREFIX.has(equipment) ? [`${equipment} ${base}`, ...dumbbellPress, `${equipment} ${ALIASES[base]?.toLowerCase() ?? ''}`.trim()] : []),
    base,
    ALIASES[base]?.toLowerCase(),
    ALIASES[singular(base)]?.toLowerCase(),
    `${base}s`,
    singular(base),
  ].filter((candidate): candidate is string => Boolean(candidate));
  for (const candidate of candidates) {
    const hit = byLowerName.get(candidate) ?? byLowerName.get(candidate.replace(/ /g, '-'));
    if (hit) {
      return { name: hit[0], muscleGroup: hit[1], bodyweight: hit[2] === 'bodyweight' };
    }
  }
  return { name, muscleGroup: guessMuscleGroup(name), bodyweight: BODYWEIGHT_EQUIPMENT.test(equipment) };
};

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

interface Columns {
  date: number;
  end?: number;
  workout?: number;
  duration?: number;
  durationIsSeconds: boolean;
  exercise: number;
  setType?: number;
  setOrder?: number;
  weight?: number;
  weightUnitHeader?: 'kg' | 'lb';
  weightUnitColumn?: number;
  reps?: number;
  distance?: number;
  distanceHeaderFactor?: number;
  distanceUnitColumn?: number;
  seconds?: number;
  rpe?: number;
  workoutNotes?: number;
}

const find = (headers: string[], test: (header: string) => boolean): number | undefined => {
  const index = headers.findIndex(test);
  return index === -1 ? undefined : index;
};

const columnsOf = (headers: string[]): Columns => {
  const date = find(headers, (h) => h === 'date' || h === 'start time' || h === 'start date' || h === 'started at');
  const exercise = find(headers, (h) => h === 'exercise name' || h === 'exercise title' || h === 'exercise');
  if (date === undefined || exercise === undefined) {
    throw new WorkoutImportError('This doesn’t look like a workout export. Choose the CSV file from Strong or Hevy.');
  }
  const duration = find(headers, (h) => h === 'duration' || h === 'workout duration' || h.startsWith('duration (') || h === 'duration sec' || h === 'duration (sec)');
  const weight = find(headers, (h) => h.startsWith('weight') && !h.includes('unit'));
  const distance = find(headers, (h) => h.startsWith('distance') && !h.includes('unit'));
  return {
    date,
    end: find(headers, (h) => h === 'end time' || h === 'end date' || h === 'ended at'),
    workout: find(headers, (h) => h === 'workout name' || h === 'title' || h === 'workout'),
    duration,
    durationIsSeconds: duration !== undefined && /sec/.test(headers[duration]!),
    exercise,
    setType: find(headers, (h) => h === 'set type'),
    setOrder: find(headers, (h) => h === 'set order' || h === 'set index' || h === 'set'),
    weight,
    weightUnitHeader: weight === undefined ? undefined : unitInHeader(headers[weight]!),
    weightUnitColumn: find(headers, (h) => h === 'weight unit'),
    reps: find(headers, (h) => h === 'reps'),
    distance,
    distanceHeaderFactor: distance === undefined ? undefined : distanceFactor(headers[distance]!.replace(/^distance/, '')),
    distanceUnitColumn: find(headers, (h) => h === 'distance unit'),
    seconds: find(headers, (h) => h === 'seconds' || h === 'duration seconds' || h === 'time'),
    rpe: find(headers, (h) => h === 'rpe'),
    workoutNotes: find(headers, (h) => h === 'workout notes' || h === 'description'),
  };
};

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/**
 * The workouts in an export, oldest first. `unit` is what to read a weight in
 * when the file does not say (Strong's newer exports use the app's setting and
 * do not write it down).
 */
export const parseWorkoutCsv = (text: string, unit: WeightUnit): WorkoutImport => {
  const rows = parseCsv(text, delimiterOf(text));
  if (rows.length < 2) throw new WorkoutImportError('That file has no workouts in it.');
  const headers = rows[0]!.map(normalizeHeader);
  const columns = columnsOf(headers);
  const source: ImportSource = headers.includes('exercise title') || headers.includes('set type') ? 'hevy' : headers.includes('workout name') ? 'strong' : 'csv';

  interface Draft {
    startedAt: Date;
    endedAt?: Date;
    name: string;
    durationMinutes?: number;
    notes?: string;
    exercises: Map<string, WorkoutExercise>;
    distanceKm: number;
    seconds: number;
  }
  const drafts = new Map<string, Draft>();
  let skippedRows = 0;
  let warmupSets = 0;

  for (const row of rows.slice(1)) {
    const cell = (index: number | undefined) => (index === undefined ? undefined : row[index]?.trim());
    const startedAt = parseImportDate(cell(columns.date));
    const exerciseName = cell(columns.exercise);
    if (!startedAt || !exerciseName) {
      skippedRows += 1;
      continue;
    }
    // Strong writes rest timers as rows of their own.
    if (/^rest timer$/i.test(cell(columns.setOrder) ?? '')) continue;

    const name = cell(columns.workout) || 'Workout';
    const key = `${startedAt.getTime()}|${name}`;
    let draft = drafts.get(key);
    if (!draft) {
      draft = {
        startedAt,
        endedAt: parseImportDate(cell(columns.end)),
        name,
        durationMinutes: parseDurationMinutes(cell(columns.duration), columns.durationIsSeconds),
        notes: cell(columns.workoutNotes) || undefined,
        exercises: new Map(),
        distanceKm: 0,
        seconds: 0,
      };
      drafts.set(key, draft);
    }

    const setType = (cell(columns.setType) ?? '').toLowerCase();
    const order = (cell(columns.setOrder) ?? '').toUpperCase();
    if (setType === 'warmup' || order === 'W') {
      warmupSets += 1;
      continue;
    }

    const matched = matchExercise(exerciseName);
    let exercise = draft.exercises.get(matched.name);
    if (!exercise) {
      const distance = tracksDistance(matched.name);
      exercise = {
        id: newId(),
        name: matched.name,
        muscleGroup: matched.muscleGroup,
        ...(matched.bodyweight ? { bodyweight: true } : {}),
        ...(distance ? { distance: true } : {}),
        sets: [],
      };
      draft.exercises.set(matched.name, exercise);
    }

    const distanceValue = number(cell(columns.distance));
    if (distanceValue && distanceValue > 0) {
      const factor = columns.distanceHeaderFactor ?? distanceFactor(cell(columns.distanceUnitColumn)) ?? (unit === 'lb' ? 1.609344 : 1);
      draft.distanceKm += distanceValue * factor;
    }
    const seconds = number(cell(columns.seconds));
    if (seconds && seconds > 0) draft.seconds += seconds;
    if (exercise.distance) continue;

    const reps = number(cell(columns.reps));
    const weight = number(cell(columns.weight));
    if (!reps && !weight && !seconds) continue;
    const setUnit: WeightUnit =
      columns.weightUnitHeader ?? (/(lb|lbs)/i.test(cell(columns.weightUnitColumn) ?? '') ? 'lb' : /kg/i.test(cell(columns.weightUnitColumn) ?? '') ? 'kg' : unit);
    const set: WorkoutSet = {
      id: newId(),
      reps: Math.max(0, Math.round(reps ?? 0)),
      ...(weight && weight > 0 ? { weight: Math.round(weight * 100) / 100, unit: setUnit } : { unit: setUnit }),
      ...(number(cell(columns.rpe)) ? { rpe: number(cell(columns.rpe)) } : {}),
      completed: true,
    };
    exercise.sets.push(set);
  }

  const workouts = [...drafts.values()]
    .map((draft): ImportedWorkout => {
      const fromEnd = draft.endedAt ? (draft.endedAt.getTime() - draft.startedAt.getTime()) / 60000 : undefined;
      const minutes = draft.durationMinutes ?? (fromEnd && fromEnd > 0 ? fromEnd : undefined) ?? (draft.seconds > 0 ? draft.seconds / 60 : undefined);
      const exercises = [...draft.exercises.values()].filter((exercise) => exercise.distance || exercise.sets.length > 0);
      return {
        startedAt: draft.startedAt,
        name: draft.name,
        durationMinutes: Math.max(1, Math.round(minutes ?? 0)),
        exercises,
        ...(draft.distanceKm > 0 ? { distanceKm: Math.round(draft.distanceKm * 100) / 100 } : {}),
        ...(draft.notes ? { notes: draft.notes } : {}),
      };
    })
    .filter((workout) => workout.exercises.length > 0)
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());

  if (workouts.length === 0) throw new WorkoutImportError('No workouts were found in that file.');
  const unitStated = columns.weightUnitHeader !== undefined || columns.weightUnitColumn !== undefined;
  return { source, workouts, skippedRows, warmupSets, unitStated };
};

/** The id an imported workout is known by, so importing the same file twice adds nothing. */
export const importedWorkoutId = (source: ImportSource, workout: Pick<ImportedWorkout, 'startedAt' | 'name'>): string =>
  `import:${source}:${workout.startedAt.toISOString()}:${workout.name}`;

/**
 * The log entries for an import, leaving out any already in `knownIds` (see
 * getKnownHealthKitExternalIds, which collects every workoutId). Each is dated
 * when the workout ended, like one logged in the app.
 */
export const importedWorkoutEvents = (
  userId: string,
  imported: WorkoutImport,
  knownIds: ReadonlySet<string>,
): HealthEvent<WorkoutMetadata>[] =>
  imported.workouts
    .map((workout) => ({ workout, workoutId: importedWorkoutId(imported.source, workout) }))
    .filter(({ workoutId }) => !knownIds.has(workoutId))
    .map(({ workout, workoutId }) => {
      const cardio = workout.exercises.every((exercise) => exercise.muscleGroup === 'cardio');
      return {
        id: newId(),
        userId,
        occurredAt: new Date(workout.startedAt.getTime() + workout.durationMinutes * 60000).toISOString(),
        type: 'WORKOUT' as const,
        source: 'manual' as const,
        metadata: {
          workoutType: cardio ? 'cardio' : 'strength',
          durationMinutes: workout.durationMinutes,
          ...(workout.distanceKm ? { distanceKm: workout.distanceKm } : {}),
          workoutId,
          name: workout.name,
          exercises: workout.exercises,
          ...(workout.notes ? { notes: workout.notes } : {}),
          stats: calculateWorkoutStats(workout.exercises, workout.durationMinutes),
          importedFrom: imported.source,
        },
      };
    });
