import {
  assertDateWindow,
  eachYmdInclusive,
  formatYmdInTimeZone,
  isValidYmd,
  rangeBoundsUtc,
  weekdayForYmd,
  zonedDayBoundsUtc,
  zonedLocalToUtc,
} from './calendar-date.util';

describe('calendar-date.util', () => {
  const tz = 'America/Sao_Paulo';

  it('validates YMD dates', () => {
    expect(isValidYmd('2026-12-09')).toBe(true);
    expect(isValidYmd('2026-02-30')).toBe(false);
    expect(isValidYmd('2026-13-01')).toBe(false);
    expect(isValidYmd('26-12-09')).toBe(false);
  });

  it('rejects inverted or oversized windows', () => {
    expect(() => assertDateWindow('2026-12-10', '2026-12-09', 62)).toThrow('INVALID_RANGE_ORDER');
    expect(() => assertDateWindow('2026-01-01', '2026-04-01', 62)).toThrow('RANGE_TOO_LARGE');
    expect(assertDateWindow('2026-12-01', '2026-12-31', 62)).toEqual({
      fromYmd: '2026-12-01',
      toYmd: '2026-12-31',
    });
  });

  it('enumerates inclusive YMD days', () => {
    expect(eachYmdInclusive('2026-12-08', '2026-12-10')).toEqual([
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
    ]);
  });

  it('maps weekday for a YMD in America/Sao_Paulo', () => {
    // 2026-12-09 is Wednesday
    expect(weekdayForYmd('2026-12-09', tz)).toBe('WEDNESDAY');
    expect(weekdayForYmd('2026-12-08', tz)).toBe('TUESDAY');
  });

  it('converts zoned local midnight to UTC for Sao Paulo (UTC-3)', () => {
    const start = zonedLocalToUtc('2026-12-09', 0, 0, 0, tz);
    expect(start.toISOString()).toBe('2026-12-09T03:00:00.000Z');

    const { start: dayStart, endExclusive } = zonedDayBoundsUtc('2026-12-09', tz);
    expect(dayStart.toISOString()).toBe('2026-12-09T03:00:00.000Z');
    expect(endExclusive.toISOString()).toBe('2026-12-10T03:00:00.000Z');
  });

  it('formats UTC instants into local YMD', () => {
    // Still Dec 8 evening in SP when UTC is Dec 9 01:00
    expect(formatYmdInTimeZone(new Date('2026-12-09T01:00:00.000Z'), tz)).toBe('2026-12-08');
    expect(formatYmdInTimeZone(new Date('2026-12-09T04:00:00.000Z'), tz)).toBe('2026-12-09');
  });

  it('builds inclusive range bounds in trainer timezone', () => {
    const { rangeStart, rangeEndExclusive } = rangeBoundsUtc('2026-12-09', '2026-12-10', tz);
    expect(rangeStart.toISOString()).toBe('2026-12-09T03:00:00.000Z');
    expect(rangeEndExclusive.toISOString()).toBe('2026-12-11T03:00:00.000Z');
  });
});
