import type { WorkoutModality, WorkoutWeekday } from '@prisma/client';
import {
  eachYmdInclusive,
  formatYmdInTimeZone,
  weekdayForYmd,
  zonedDayBoundsUtc,
} from '../calendar/calendar-date.util';

export const PROGRESS_SUMMARY_DEFAULT_DAYS = 28;
export const PROGRESS_SUMMARY_MAX_DAYS = 366;

export type AttentionCode = 'NO_SESSION_7D' | 'ADHERENCE_BELOW_50' | 'VOLUME_DROP_20';

export interface ProgressSummaryWindow {
  from: Date;
  to: Date;
  previousFrom: Date;
  previousTo: Date;
}

export interface PlannedWorkoutInput {
  id: string;
  modality: WorkoutModality;
  scheduledDate: Date | null;
  scheduledWeekday: WorkoutWeekday | null;
}

export interface VisibleSessionInput {
  id: string;
  workoutId: string | null;
  modality: WorkoutModality;
  startedAt: Date;
  sets: Array<{
    type: string;
    reps: number | null;
    loadKg: number | null;
    plannedTargetReps: number | null;
    plannedTargetLoadKg: number | null;
  }>;
  run: {
    source: string;
    distanceMeters: number;
    movingSeconds: number;
  } | null;
}

export interface StrengthAggregate {
  sessions: number;
  sets: number;
  volumeKg: number;
  sessionsWithTarget: number;
}

export interface RunningAggregate {
  sessions: number;
  distanceMeters: number;
  movingSeconds: number;
  avgPaceSecPerKm: number | null;
}

export interface AdherenceAggregate {
  planned: number;
  completed: number;
  pct: number | null;
  extraSessions: number;
}

export interface AttentionItem {
  code: AttentionCode;
  daysSinceLastSession?: number;
}

export function shiftYmd(ymd: string, days: number): string {
  const cursor =
    Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) +
    days * 86_400_000;
  const d = new Date(cursor);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function defaultProgressWindow(now: Date, timeZone: string): { from: Date; to: Date } {
  const todayYmd = formatYmdInTimeZone(now, timeZone);
  const fromYmd = shiftYmd(todayYmd, -(PROGRESS_SUMMARY_DEFAULT_DAYS - 1));
  const from = zonedDayBoundsUtc(fromYmd, timeZone).start;
  const to = new Date(zonedDayBoundsUtc(todayYmd, timeZone).endExclusive.getTime() - 1);
  return { from, to };
}

export function resolveProgressWindow(params: {
  fromRaw?: string;
  toRaw?: string;
  now: Date;
  timeZone: string;
}): ProgressSummaryWindow {
  let from: Date;
  let to: Date;

  if (!params.fromRaw && !params.toRaw) {
    ({ from, to } = defaultProgressWindow(params.now, params.timeZone));
  } else {
    from = params.fromRaw ? new Date(params.fromRaw) : defaultProgressWindow(params.now, params.timeZone).from;
    to = params.toRaw ? new Date(params.toRaw) : new Date(params.now);
  }

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new Error('INVALID_RANGE');
  }
  if (from.getTime() > to.getTime()) {
    throw new Error('INVALID_RANGE_ORDER');
  }
  if (to.getTime() - from.getTime() > PROGRESS_SUMMARY_MAX_DAYS * 86_400_000) {
    throw new Error('RANGE_TOO_LARGE');
  }

  const durationMs = to.getTime() - from.getTime();
  const previousTo = new Date(from.getTime() - 1);
  const previousFrom = new Date(previousTo.getTime() - durationMs);
  return { from, to, previousFrom, previousTo };
}

export function isInstantInWindow(instant: Date, from: Date, to: Date): boolean {
  const t = instant.getTime();
  return t >= from.getTime() && t <= to.getTime();
}

export function sessionHasTarget(sets: VisibleSessionInput['sets']): boolean {
  return sets.some((s) => s.plannedTargetReps !== null || s.plannedTargetLoadKg !== null);
}

export function setVolumeKg(set: VisibleSessionInput['sets'][number]): number {
  if (set.type !== 'WORK' && set.type !== 'DROP') return 0;
  if (set.loadKg === null || set.reps === null) return 0;
  return set.loadKg * set.reps;
}

export function aggregateStrength(sessions: VisibleSessionInput[]): StrengthAggregate {
  const strength = sessions.filter((s) => s.modality === 'STRENGTH');
  let sets = 0;
  let volumeKg = 0;
  let sessionsWithTarget = 0;
  for (const session of strength) {
    sets += session.sets.length;
    if (sessionHasTarget(session.sets)) sessionsWithTarget += 1;
    for (const set of session.sets) {
      volumeKg += setVolumeKg(set);
    }
  }
  return {
    sessions: strength.length,
    sets,
    volumeKg: round2(volumeKg),
    sessionsWithTarget,
  };
}

export function aggregateRunning(sessions: VisibleSessionInput[]): RunningAggregate {
  const running = sessions.filter((s) => s.modality === 'RUNNING' && s.run);
  let distanceMeters = 0;
  let movingSeconds = 0;
  for (const session of running) {
    distanceMeters += session.run!.distanceMeters;
    movingSeconds += session.run!.movingSeconds;
  }
  return {
    sessions: running.length,
    distanceMeters,
    movingSeconds,
    avgPaceSecPerKm:
      distanceMeters > 0 ? Math.round(movingSeconds / (distanceMeters / 1000)) : null,
  };
}

export function deltaPct(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return round2(((current - previous) / previous) * 100);
}

export function expandPlannedOccurrences(params: {
  workouts: PlannedWorkoutInput[];
  from: Date;
  to: Date;
  now: Date;
  timeZone: string;
}): Array<{ workoutId: string; ymd: string; modality: WorkoutModality }> {
  const fromYmd = formatYmdInTimeZone(params.from, params.timeZone);
  const toYmd = formatYmdInTimeZone(params.to, params.timeZone);
  const todayYmd = formatYmdInTimeZone(params.now, params.timeZone);
  const lastYmd = toYmd < todayYmd ? toYmd : todayYmd;
  if (lastYmd < fromYmd) return [];

  const days = eachYmdInclusive(fromYmd, lastYmd);
  const occurrences: Array<{ workoutId: string; ymd: string; modality: WorkoutModality }> = [];

  for (const workout of params.workouts) {
    if (workout.scheduledDate) {
      const ymd = workout.scheduledDate.toISOString().slice(0, 10);
      if (ymd >= fromYmd && ymd <= lastYmd) {
        occurrences.push({ workoutId: workout.id, ymd, modality: workout.modality });
      }
      continue;
    }
    if (workout.scheduledWeekday) {
      for (const ymd of days) {
        if (weekdayForYmd(ymd, params.timeZone) === workout.scheduledWeekday) {
          occurrences.push({ workoutId: workout.id, ymd, modality: workout.modality });
        }
      }
    }
  }

  return occurrences;
}

export function matchAdherence(params: {
  occurrences: Array<{ workoutId: string; ymd: string; modality: WorkoutModality }>;
  sessions: VisibleSessionInput[];
  timeZone: string;
}): AdherenceAggregate {
  const unused = new Set(params.sessions.map((s) => s.id));
  let completed = 0;

  for (const occurrence of params.occurrences) {
    const match = params.sessions.find((session) => {
      if (!unused.has(session.id)) return false;
      if (session.workoutId !== occurrence.workoutId) return false;
      if (session.modality !== occurrence.modality) return false;
      if (occurrence.modality === 'RUNNING' && !session.run) return false;
      return formatYmdInTimeZone(session.startedAt, params.timeZone) === occurrence.ymd;
    });
    if (match) {
      unused.delete(match.id);
      completed += 1;
    }
  }

  const planned = params.occurrences.length;
  return {
    planned,
    completed,
    pct: planned === 0 ? null : round2((completed / planned) * 100),
    extraSessions: unused.size,
  };
}

export function daysSinceLastSession(
  lastSessionAt: Date | null,
  now: Date,
  timeZone: string,
  fallbackFrom: Date,
): number {
  const lastYmd = formatYmdInTimeZone(lastSessionAt ?? fallbackFrom, timeZone);
  const todayYmd = formatYmdInTimeZone(now, timeZone);
  const lastUtc = Date.UTC(
    Number(lastYmd.slice(0, 4)),
    Number(lastYmd.slice(5, 7)) - 1,
    Number(lastYmd.slice(8, 10)),
  );
  const todayUtc = Date.UTC(
    Number(todayYmd.slice(0, 4)),
    Number(todayYmd.slice(5, 7)) - 1,
    Number(todayYmd.slice(8, 10)),
  );
  return Math.max(0, Math.floor((todayUtc - lastUtc) / 86_400_000));
}

export function buildAttention(params: {
  daysSinceLastSession: number;
  planned: number;
  pct: number | null;
  previousVolumeKg: number;
  volumeDeltaPct: number | null;
}): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (params.daysSinceLastSession >= 7) {
    items.push({ code: 'NO_SESSION_7D', daysSinceLastSession: params.daysSinceLastSession });
  }
  if (params.planned >= 4 && params.pct !== null && params.pct < 50) {
    items.push({ code: 'ADHERENCE_BELOW_50' });
  }
  if (params.previousVolumeKg > 0 && params.volumeDeltaPct !== null && params.volumeDeltaPct <= -20) {
    items.push({ code: 'VOLUME_DROP_20' });
  }
  return items.slice(0, 3);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
