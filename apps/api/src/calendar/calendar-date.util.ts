import type { WorkoutWeekday } from '@open-gym/domain';

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

const WEEKDAY_FROM_LONG: Record<string, WorkoutWeekday> = {
  Monday: 'MONDAY',
  Tuesday: 'TUESDAY',
  Wednesday: 'WEDNESDAY',
  Thursday: 'THURSDAY',
  Friday: 'FRIDAY',
  Saturday: 'SATURDAY',
  Sunday: 'SUNDAY',
};

export function isValidYmd(value: string): boolean {
  if (!YMD_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function assertDateWindow(
  fromYmd: string,
  toYmd: string,
  maxDays: number,
): { fromYmd: string; toYmd: string } {
  if (!isValidYmd(fromYmd) || !isValidYmd(toYmd)) {
    throw new Error('INVALID_RANGE');
  }
  if (toYmd < fromYmd) {
    throw new Error('INVALID_RANGE_ORDER');
  }
  const from = Date.UTC(
    Number(fromYmd.slice(0, 4)),
    Number(fromYmd.slice(5, 7)) - 1,
    Number(fromYmd.slice(8, 10)),
  );
  const to = Date.UTC(
    Number(toYmd.slice(0, 4)),
    Number(toYmd.slice(5, 7)) - 1,
    Number(toYmd.slice(8, 10)),
  );
  const spanDays = Math.floor((to - from) / 86_400_000) + 1;
  if (spanDays > maxDays) {
    throw new Error('RANGE_TOO_LARGE');
  }
  return { fromYmd, toYmd };
}

export function eachYmdInclusive(fromYmd: string, toYmd: string): string[] {
  const out: string[] = [];
  let cursor = Date.UTC(
    Number(fromYmd.slice(0, 4)),
    Number(fromYmd.slice(5, 7)) - 1,
    Number(fromYmd.slice(8, 10)),
  );
  const end = Date.UTC(
    Number(toYmd.slice(0, 4)),
    Number(toYmd.slice(5, 7)) - 1,
    Number(toYmd.slice(8, 10)),
  );
  while (cursor <= end) {
    const d = new Date(cursor);
    out.push(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`,
    );
    cursor += 86_400_000;
  }
  return out;
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = Object.fromEntries(
    dtf
      .formatToParts(date)
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - date.getTime();
}

/** Convert a local civil datetime in `timeZone` to a UTC Date. */
export function zonedLocalToUtc(
  ymd: string,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const y = Number(ymd.slice(0, 4));
  const m = Number(ymd.slice(5, 7));
  const d = Number(ymd.slice(8, 10));
  const guess = Date.UTC(y, m - 1, d, hour, minute, second);
  const offset1 = getTimeZoneOffsetMs(new Date(guess), timeZone);
  const utc1 = Date.UTC(y, m - 1, d, hour, minute, second) - offset1;
  const offset2 = getTimeZoneOffsetMs(new Date(utc1), timeZone);
  return new Date(Date.UTC(y, m - 1, d, hour, minute, second) - offset2);
}

export function zonedDayBoundsUtc(
  ymd: string,
  timeZone: string,
): { start: Date; endExclusive: Date } {
  const start = zonedLocalToUtc(ymd, 0, 0, 0, timeZone);
  const next = eachYmdInclusive(ymd, ymd);
  // next day
  const dayMs = Date.UTC(
    Number(ymd.slice(0, 4)),
    Number(ymd.slice(5, 7)) - 1,
    Number(ymd.slice(8, 10)),
  );
  const nextDate = new Date(dayMs + 86_400_000);
  const nextYmd = `${nextDate.getUTCFullYear()}-${String(nextDate.getUTCMonth() + 1).padStart(2, '0')}-${String(nextDate.getUTCDate()).padStart(2, '0')}`;
  void next;
  const endExclusive = zonedLocalToUtc(nextYmd, 0, 0, 0, timeZone);
  return { start, endExclusive };
}

export function formatYmdInTimeZone(date: Date, timeZone: string): string {
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  // en-CA yields YYYY-MM-DD
  return dtf.format(date);
}

export function weekdayInTimeZone(date: Date, timeZone: string): WorkoutWeekday {
  const long = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }).format(date);
  const mapped = WEEKDAY_FROM_LONG[long];
  if (!mapped) {
    throw new Error(`Unexpected weekday label: ${long}`);
  }
  return mapped;
}

export function weekdayForYmd(ymd: string, timeZone: string): WorkoutWeekday {
  // Noon local avoids DST edge ambiguity for weekday
  const noon = zonedLocalToUtc(ymd, 12, 0, 0, timeZone);
  return weekdayInTimeZone(noon, timeZone);
}

export function rangeBoundsUtc(
  fromYmd: string,
  toYmd: string,
  timeZone: string,
): { rangeStart: Date; rangeEndExclusive: Date } {
  const { start: rangeStart } = zonedDayBoundsUtc(fromYmd, timeZone);
  const { endExclusive: rangeEndExclusive } = zonedDayBoundsUtc(toYmd, timeZone);
  return { rangeStart, rangeEndExclusive };
}
