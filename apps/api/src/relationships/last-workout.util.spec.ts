import { daysSinceUtc } from './last-workout.util';

describe('daysSinceUtc', () => {
  it('returns 0 for a workout finished today (UTC)', () => {
    const now = new Date('2026-12-08T18:00:00.000Z');
    const last = new Date('2026-12-08T01:00:00.000Z');
    expect(daysSinceUtc(last, now)).toBe(0);
  });

  it('returns calendar-day difference across midnight UTC', () => {
    const now = new Date('2026-12-08T00:30:00.000Z');
    const last = new Date('2026-12-07T23:50:00.000Z');
    expect(daysSinceUtc(last, now)).toBe(1);
  });

  it('never returns negative values', () => {
    const now = new Date('2026-12-08T12:00:00.000Z');
    const last = new Date('2026-12-09T12:00:00.000Z');
    expect(daysSinceUtc(last, now)).toBe(0);
  });
});
