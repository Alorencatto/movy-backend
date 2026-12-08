export type LoadEvolutionBucket = 'session' | 'day' | 'week';

export interface LoadEvolutionSetInput {
  sessionId: string;
  startedAt: Date;
  type: string;
  loadKg: number | null;
  reps: number | null;
}

export interface LoadEvolutionPoint {
  at: string;
  sessionId: string;
  bestLoadKg: number;
  bestReps: number | null;
  volumeKg: number;
  setsCount: number;
}

export function isLoadBearingSet(type: string, loadKg: number | null): boolean {
  return (type === 'WORK' || type === 'DROP') && loadKg !== null;
}

export function bucketKey(startedAt: Date, bucket: LoadEvolutionBucket): string {
  if (bucket === 'session') {
    return startedAt.toISOString();
  }
  const y = startedAt.getUTCFullYear();
  const m = String(startedAt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(startedAt.getUTCDate()).padStart(2, '0');
  if (bucket === 'day') {
    return `${y}-${m}-${d}`;
  }
  // ISO week: Monday-based UTC
  const tmp = new Date(Date.UTC(y, startedAt.getUTCMonth(), startedAt.getUTCDate()));
  const day = tmp.getUTCDay() || 7;
  tmp.setUTCDate(tmp.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${tmp.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function aggregateLoadEvolution(
  sets: LoadEvolutionSetInput[],
  bucket: LoadEvolutionBucket,
): LoadEvolutionPoint[] {
  const groups = new Map<
    string,
    {
      at: Date;
      sessionId: string;
      bestLoadKg: number;
      bestReps: number | null;
      volumeKg: number;
      setsCount: number;
    }
  >();

  for (const set of sets) {
    if (!isLoadBearingSet(set.type, set.loadKg)) continue;
    const load = Number(set.loadKg);
    const key =
      bucket === 'session' ? set.sessionId : `${bucketKey(set.startedAt, bucket)}:${set.sessionId}`;
    const existing = groups.get(key);
    const volume = load * (set.reps ?? 0);
    if (!existing) {
      groups.set(key, {
        at: set.startedAt,
        sessionId: set.sessionId,
        bestLoadKg: load,
        bestReps: set.reps,
        volumeKg: volume,
        setsCount: 1,
      });
      continue;
    }
    existing.setsCount += 1;
    existing.volumeKg += volume;
    if (load > existing.bestLoadKg) {
      existing.bestLoadKg = load;
      existing.bestReps = set.reps;
    }
    if (set.startedAt < existing.at) {
      existing.at = set.startedAt;
    }
  }

  return Array.from(groups.values())
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map((g) => ({
      at: g.at.toISOString(),
      sessionId: g.sessionId,
      bestLoadKg: Number(g.bestLoadKg.toFixed(2)),
      bestReps: g.bestReps,
      volumeKg: Number(g.volumeKg.toFixed(2)),
      setsCount: g.setsCount,
    }));
}

export function assertLoadEvolutionWindow(from: Date, to: Date, maxDays = 366): void {
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new Error('INVALID_RANGE');
  }
  if (to < from) {
    throw new Error('INVALID_RANGE_ORDER');
  }
  const spanMs = to.getTime() - from.getTime();
  const maxMs = maxDays * 24 * 60 * 60 * 1000;
  if (spanMs > maxMs) {
    throw new Error('RANGE_TOO_LARGE');
  }
}
