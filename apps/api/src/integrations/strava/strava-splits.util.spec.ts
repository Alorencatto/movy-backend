import {
  bestPaceFromSplits,
  normalizeSplitsMetric,
  splitsToRunSegments,
} from './strava-splits.util';

describe('strava-splits.util', () => {
  it('normalizes 5km splits_metric into 5 segments with paces', () => {
    const raw = Array.from({ length: 5 }, () => ({
      distance: 1000,
      elapsed_time: 300,
      moving_time: 295,
      average_heartrate: 150,
      elevation_difference: 2,
    }));
    const splits = normalizeSplitsMetric(raw);
    expect(splits).toHaveLength(5);
    expect(splits[0]!.paceSecPerKm).toBe(295);
    const segments = splitsToRunSegments(splits);
    expect(segments).toHaveLength(5);
    expect(segments[0]).toMatchObject({ position: 1, kind: 'LAP', distanceMeters: 1000 });
    expect(bestPaceFromSplits(splits)).toBe(295);
  });

  it('returns null bestPace for sub-1km activity', () => {
    const splits = normalizeSplitsMetric([
      { distance: 800, elapsed_time: 240, moving_time: 240 },
    ]);
    expect(splits).toHaveLength(1);
    expect(bestPaceFromSplits(splits)).toBeNull();
  });
});
