import {
  aggregateLoadEvolution,
  assertLoadEvolutionWindow,
  bucketKey,
} from './load-evolution.util';

describe('load-evolution.util', () => {
  const base = new Date('2026-12-01T18:00:00.000Z');

  it('aggregates WORK/DROP loads per session', () => {
    const points = aggregateLoadEvolution(
      [
        { sessionId: 's1', startedAt: base, type: 'WORK', loadKg: 80, reps: 8 },
        { sessionId: 's1', startedAt: base, type: 'DROP', loadKg: 60, reps: 10 },
        { sessionId: 's1', startedAt: base, type: 'WARMUP', loadKg: 40, reps: 10 },
      ],
      'session',
    );

    expect(points).toEqual([
      {
        at: base.toISOString(),
        sessionId: 's1',
        bestLoadKg: 80,
        bestReps: 8,
        volumeKg: 1240,
        setsCount: 2,
      },
    ]);
  });

  it('builds day/week bucket keys in UTC', () => {
    expect(bucketKey(base, 'day')).toBe('2026-12-01');
    expect(bucketKey(base, 'week')).toMatch(/^2026-W\d{2}$/);
  });

  it('rejects inverted or oversized windows', () => {
    expect(() =>
      assertLoadEvolutionWindow(new Date('2026-12-02T00:00:00Z'), new Date('2026-12-01T00:00:00Z')),
    ).toThrow('INVALID_RANGE_ORDER');
    expect(() =>
      assertLoadEvolutionWindow(new Date('2025-01-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z')),
    ).toThrow('RANGE_TOO_LARGE');
  });
});
