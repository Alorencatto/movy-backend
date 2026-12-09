import { RunMatchingService } from './run-matching.service';

describe('RunMatchingService scoring', () => {
  const service = new RunMatchingService({} as never);

  const baseCandidate = {
    workoutId: 'w1',
    score: 0,
    scheduledDate: new Date('2026-12-09T00:00:00.000Z'),
    scheduledWeekday: 'TUESDAY' as string | null,
    targetDistanceMeters: 10000,
    targetPaceSecPerKmMin: 300,
    targetPaceSecPerKmMax: 360,
  };

  const localDate = { y: 2026, m: 12, d: 9, weekday: 2 };

  it('scores exact date + distance within 10% highly', () => {
    const scored = service.scoreCandidate(
      { distanceMeters: 10000, movingSeconds: 3300, sportType: 'Run' },
      baseCandidate,
      localDate,
      'TUESDAY',
    );
    // date 40 + distance 30 + pace 20 + (no uniqueness here)
    expect(scored.score).toBeGreaterThanOrEqual(90);
  });

  it('gives lower score when distance is 35% off', () => {
    const scored = service.scoreCandidate(
      { distanceMeters: 13500, movingSeconds: 4500, sportType: 'Run' },
      baseCandidate,
      localDate,
      'TUESDAY',
    );
    expect(scored.score).toBeLessThan(90);
    expect(scored.score).toBeGreaterThanOrEqual(40);
  });

  it('reduces pace weight for VirtualRun', () => {
    const outdoor = service.scoreCandidate(
      { distanceMeters: 10000, movingSeconds: 3300, sportType: 'Run' },
      { ...baseCandidate, scheduledDate: null },
      localDate,
      'TUESDAY',
    );
    const virtual = service.scoreCandidate(
      { distanceMeters: 10000, movingSeconds: 3300, sportType: 'VirtualRun' },
      { ...baseCandidate, scheduledDate: null },
      localDate,
      'TUESDAY',
    );
    expect(virtual.score).toBeLessThan(outdoor.score);
  });
});
