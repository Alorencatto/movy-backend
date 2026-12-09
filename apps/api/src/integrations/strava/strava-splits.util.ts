export interface NormalizedSplit {
  distance: number;
  elapsedTime: number;
  movingTime: number;
  paceSecPerKm: number | null;
  avgHr: number | null;
  elevationDiff: number | null;
}

export interface StravaMetricSplit {
  distance?: number;
  elapsed_time?: number;
  moving_time?: number;
  average_heartrate?: number | null;
  elevation_difference?: number | null;
}

export function normalizeSplitsMetric(raw: StravaMetricSplit[] | null | undefined): NormalizedSplit[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((s) => {
    const distance = Math.round(s.distance ?? 0);
    const movingTime = Math.round(s.moving_time ?? s.elapsed_time ?? 0);
    const elapsedTime = Math.round(s.elapsed_time ?? movingTime);
    const paceSecPerKm =
      distance > 0 ? Math.round((movingTime / distance) * 1000) : null;
    return {
      distance,
      elapsedTime,
      movingTime,
      paceSecPerKm,
      avgHr: s.average_heartrate != null ? Math.round(s.average_heartrate) : null,
      elevationDiff:
        s.elevation_difference != null ? Math.round(s.elevation_difference) : null,
    };
  });
}

export function bestPaceFromSplits(splits: NormalizedSplit[]): number | null {
  const eligible = splits.filter((s) => s.distance >= 1000 && s.paceSecPerKm != null);
  if (eligible.length === 0) return null;
  return Math.min(...eligible.map((s) => s.paceSecPerKm!));
}

export function splitsToRunSegments(splits: NormalizedSplit[]) {
  return splits.map((s, idx) => ({
    position: idx + 1,
    kind: 'LAP',
    distanceMeters: s.distance,
    durationSeconds: s.movingTime,
    avgPaceSecPerKm: s.paceSecPerKm,
    avgHeartRate: s.avgHr,
    elevationGainM: s.elevationDiff,
  }));
}
