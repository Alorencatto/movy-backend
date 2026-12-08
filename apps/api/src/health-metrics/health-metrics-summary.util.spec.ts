import {
  aggregateHealthMetricSummary,
  assertHealthMetricsWindow,
} from './health-metrics-summary.util';

describe('assertHealthMetricsWindow', () => {
  it('rejects inverted and oversized ranges', () => {
    expect(() =>
      assertHealthMetricsWindow(new Date('2026-12-02T00:00:00Z'), new Date('2026-12-01T00:00:00Z')),
    ).toThrow('INVALID_RANGE_ORDER');
    expect(() =>
      assertHealthMetricsWindow(new Date('2025-01-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z')),
    ).toThrow('RANGE_TOO_LARGE');
  });
});

describe('aggregateHealthMetricSummary', () => {
  it('aggregates min/max/avg/sum/count per type and unit', () => {
    const summary = aggregateHealthMetricSummary([
      { type: 'HEART_RATE', unit: 'bpm', value: 120 },
      { type: 'HEART_RATE', unit: 'bpm', value: 160 },
      { type: 'HEART_RATE', unit: 'bpm', value: 140 },
      { type: 'STEPS', unit: 'count', value: 1000 },
      { type: 'STEPS', unit: 'count', value: 500 },
    ]);

    expect(summary).toEqual([
      {
        type: 'HEART_RATE',
        unit: 'bpm',
        count: 3,
        min: 120,
        max: 160,
        avg: 140,
        sum: 420,
      },
      {
        type: 'STEPS',
        unit: 'count',
        count: 2,
        min: 500,
        max: 1000,
        avg: 750,
        sum: 1500,
      },
    ]);
  });

  it('returns empty array for no samples', () => {
    expect(aggregateHealthMetricSummary([])).toEqual([]);
  });
});
