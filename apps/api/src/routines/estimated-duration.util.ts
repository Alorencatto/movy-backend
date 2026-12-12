/**
 * Official estimated workout duration (BUG-03).
 *
 * Computed on read from prescribed content only — never persisted — so the same
 * prescription always yields the same number across model, editor, plan and share.
 *
 * Strength:
 *   sum over planned sets of (executionSeconds + restSeconds)
 *   executionSeconds =
 *     targetSeconds if set,
 *     else targetReps × SECONDS_PER_REP,
 *     else DEFAULT_SET_EXECUTION_SECONDS
 *   restSeconds =
 *     plannedSet.restSeconds ?? exercise.restSeconds ?? DEFAULT_REST_SECONDS
 *
 * Running:
 *   sum of leaf segments (WARMUP/WORK/RECOVERY/COOLDOWN), with REPEAT_GROUP
 *   multiplying the sum of its children by repeatCount.
 *   Leaf duration =
 *     targetDurationSeconds if set,
 *     else (distanceKm × paceSecPerKm) where pace is the average of min/max
 *       when both exist, else the one present, else DEFAULT_PACE_SEC_PER_KM,
 *     else 0 when neither duration nor distance is prescribed.
 *
 * Result is always ceil(totalSeconds / 60) minutes (minimum 0).
 */

export const ESTIMATED_DURATION = {
  /** Assumed concentric+eccentric time per prescribed rep. */
  SECONDS_PER_REP: 3,
  /** Fallback when a set has neither targetSeconds nor targetReps. */
  DEFAULT_SET_EXECUTION_SECONDS: 40,
  /** Fallback rest when neither set- nor exercise-level rest is prescribed. */
  DEFAULT_REST_SECONDS: 60,
  /** Fallback pace (6:00 /km) when distance is set without a pace band. */
  DEFAULT_PACE_SEC_PER_KM: 360,
} as const;

export type DurationPlannedSet = {
  targetReps?: number | null;
  targetSeconds?: number | null;
  restSeconds?: number | null;
};

export type DurationExercise = {
  restSeconds?: number | null;
  plannedSets: DurationPlannedSet[];
};

export type DurationSegment = {
  role: string;
  repeatCount?: number | null;
  targetDistanceMeters?: number | null;
  targetDurationSeconds?: number | null;
  targetPaceSecPerKmMin?: number | null;
  targetPaceSecPerKmMax?: number | null;
  children?: DurationSegment[];
};

export type DurationWorkoutInput = {
  modality: 'STRENGTH' | 'RUNNING' | string;
  exercises?: DurationExercise[];
  segments?: DurationSegment[];
};

function secondsToMinutes(totalSeconds: number): number {
  if (totalSeconds <= 0) return 0;
  return Math.ceil(totalSeconds / 60);
}

function setExecutionSeconds(set: DurationPlannedSet): number {
  if (set.targetSeconds != null && set.targetSeconds > 0) {
    return set.targetSeconds;
  }
  if (set.targetReps != null && set.targetReps > 0) {
    return set.targetReps * ESTIMATED_DURATION.SECONDS_PER_REP;
  }
  return ESTIMATED_DURATION.DEFAULT_SET_EXECUTION_SECONDS;
}

export function estimateStrengthDurationSeconds(exercises: DurationExercise[]): number {
  let total = 0;
  for (const exercise of exercises) {
    const fallbackRest =
      exercise.restSeconds != null && exercise.restSeconds >= 0
        ? exercise.restSeconds
        : ESTIMATED_DURATION.DEFAULT_REST_SECONDS;
    for (const set of exercise.plannedSets) {
      const rest =
        set.restSeconds != null && set.restSeconds >= 0 ? set.restSeconds : fallbackRest;
      total += setExecutionSeconds(set) + rest;
    }
  }
  return total;
}

function resolvePaceSecPerKm(segment: DurationSegment): number {
  const min = segment.targetPaceSecPerKmMin;
  const max = segment.targetPaceSecPerKmMax;
  if (min != null && max != null && min > 0 && max > 0) {
    return (min + max) / 2;
  }
  if (min != null && min > 0) return min;
  if (max != null && max > 0) return max;
  return ESTIMATED_DURATION.DEFAULT_PACE_SEC_PER_KM;
}

function leafSegmentSeconds(segment: DurationSegment): number {
  if (segment.targetDurationSeconds != null && segment.targetDurationSeconds > 0) {
    return segment.targetDurationSeconds;
  }
  if (segment.targetDistanceMeters != null && segment.targetDistanceMeters > 0) {
    const km = segment.targetDistanceMeters / 1000;
    return km * resolvePaceSecPerKm(segment);
  }
  return 0;
}

export function estimateRunningDurationSeconds(segments: DurationSegment[]): number {
  let total = 0;
  for (const segment of segments) {
    if (segment.role === 'REPEAT_GROUP') {
      const repeats = segment.repeatCount != null && segment.repeatCount > 0 ? segment.repeatCount : 1;
      total += repeats * estimateRunningDurationSeconds(segment.children ?? []);
      continue;
    }
    total += leafSegmentSeconds(segment);
  }
  return total;
}

/** Pure estimated duration in whole minutes for one workout. */
export function estimateWorkoutDurationMinutes(workout: DurationWorkoutInput): number {
  if (workout.modality === 'RUNNING') {
    return secondsToMinutes(estimateRunningDurationSeconds(workout.segments ?? []));
  }
  return secondsToMinutes(estimateStrengthDurationSeconds(workout.exercises ?? []));
}

/** Sum of per-workout estimates (used on routine/template cards). */
export function estimateRoutineDurationMinutes(workouts: DurationWorkoutInput[]): number {
  return workouts.reduce((sum, w) => sum + estimateWorkoutDurationMinutes(w), 0);
}
