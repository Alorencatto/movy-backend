import {
  aggregateRunning,
  aggregateStrength,
  buildAttention,
  daysSinceLastSession,
  deltaPct,
  expandPlannedOccurrences,
  matchAdherence,
  resolveProgressWindow,
  shiftYmd,
  type VisibleSessionInput,
} from './progress-summary.util';

const tz = 'America/Sao_Paulo';

function strengthSession(
  partial: Partial<VisibleSessionInput> & Pick<VisibleSessionInput, 'id' | 'startedAt'>,
): VisibleSessionInput {
  return {
    workoutId: 'w1',
    modality: 'STRENGTH',
    sets: [],
    run: null,
    ...partial,
  };
}

describe('progress-summary.util', () => {
  it('defaults to the last 28 civil days in the student timezone', () => {
    const now = new Date('2026-12-09T15:00:00.000Z');
    const window = resolveProgressWindow({ now, timeZone: tz });
    expect(window.from.toISOString()).toBe('2026-11-12T03:00:00.000Z');
    expect(window.to.toISOString()).toBe('2026-12-10T02:59:59.999Z');
    expect(window.previousTo.toISOString()).toBe('2026-11-12T02:59:59.999Z');
  });

  it('rejects inverted or oversized windows', () => {
    const now = new Date('2026-12-09T15:00:00.000Z');
    expect(() =>
      resolveProgressWindow({
        fromRaw: '2026-12-10T00:00:00.000Z',
        toRaw: '2026-12-09T00:00:00.000Z',
        now,
        timeZone: tz,
      }),
    ).toThrow('INVALID_RANGE_ORDER');
    expect(() =>
      resolveProgressWindow({
        fromRaw: '2025-01-01T00:00:00.000Z',
        toRaw: '2026-12-09T00:00:00.000Z',
        now,
        timeZone: tz,
      }),
    ).toThrow('RANGE_TOO_LARGE');
  });

  it('expands weekday once per week, date once, and ignores unscheduled workouts', () => {
    const occurrences = expandPlannedOccurrences({
      workouts: [
        {
          id: 'weekday',
          modality: 'STRENGTH',
          scheduledDate: null,
          scheduledWeekday: 'WEDNESDAY',
        },
        {
          id: 'dated',
          modality: 'RUNNING',
          scheduledDate: new Date('2026-12-09T00:00:00.000Z'),
          scheduledWeekday: null,
        },
        {
          id: 'free',
          modality: 'STRENGTH',
          scheduledDate: null,
          scheduledWeekday: null,
        },
      ],
      from: new Date('2026-12-07T03:00:00.000Z'),
      to: new Date('2026-12-14T02:59:59.999Z'),
      now: new Date('2026-12-10T15:00:00.000Z'),
      timeZone: tz,
    });

    expect(occurrences.filter((o) => o.workoutId === 'weekday').map((o) => o.ymd)).toEqual([
      '2026-12-09',
    ]);
    expect(occurrences.filter((o) => o.workoutId === 'dated')).toHaveLength(1);
    expect(occurrences.filter((o) => o.workoutId === 'free')).toHaveLength(0);
  });

  it('does not count future occurrences after today in the student timezone', () => {
    const occurrences = expandPlannedOccurrences({
      workouts: [
        {
          id: 'dated',
          modality: 'STRENGTH',
          scheduledDate: new Date('2026-12-20T00:00:00.000Z'),
          scheduledWeekday: null,
        },
      ],
      from: new Date('2026-12-01T03:00:00.000Z'),
      to: new Date('2026-12-31T02:59:59.999Z'),
      now: new Date('2026-12-10T15:00:00.000Z'),
      timeZone: tz,
    });
    expect(occurrences).toHaveLength(0);
  });

  it('matches a session on the occurrence local day and treats another day as extra', () => {
    const adherence = matchAdherence({
      occurrences: [{ workoutId: 'w1', ymd: '2026-12-09', modality: 'STRENGTH' }],
      sessions: [
        strengthSession({
          id: 'on-day',
          startedAt: new Date('2026-12-10T01:00:00.000Z'), // 22h in Sao Paulo on Dec 9
        }),
        strengthSession({
          id: 'other-day',
          workoutId: 'w1',
          startedAt: new Date('2026-12-11T15:00:00.000Z'),
        }),
      ],
      timeZone: tz,
    });

    expect(adherence).toEqual({
      planned: 1,
      completed: 1,
      pct: 100,
      extraSessions: 1,
    });
  });

  it('keeps a 22h Brasilia session on the same local day', () => {
    expect(shiftYmd('2026-12-09', 1)).toBe('2026-12-10');
    const days = daysSinceLastSession(
      new Date('2026-12-10T01:00:00.000Z'),
      new Date('2026-12-10T15:00:00.000Z'),
      tz,
      new Date('2026-01-01T00:00:00.000Z'),
    );
    expect(days).toBe(1);
  });

  it('computes volume ignoring warmup and incomplete sets, and null pct when base is zero', () => {
    const current = aggregateStrength([
      strengthSession({
        id: 's1',
        startedAt: new Date('2026-12-09T12:00:00.000Z'),
        sets: [
          { type: 'WARMUP', reps: 10, loadKg: 20, plannedTargetReps: 10, plannedTargetLoadKg: 20 },
          { type: 'WORK', reps: 10, loadKg: 40, plannedTargetReps: 10, plannedTargetLoadKg: 40 },
          { type: 'DROP', reps: 8, loadKg: 30, plannedTargetReps: null, plannedTargetLoadKg: null },
          { type: 'WORK', reps: 10, loadKg: null, plannedTargetReps: 10, plannedTargetLoadKg: 50 },
        ],
      }),
    ]);
    expect(current.volumeKg).toBe(640);
    expect(current.sessionsWithTarget).toBe(1);
    expect(deltaPct(640, 0)).toBeNull();
    expect(deltaPct(800, 1000)).toBe(-20);
  });

  it('aggregates running pace and applies attention rules in order', () => {
    const running = aggregateRunning([
      {
        id: 'r1',
        workoutId: 'rw',
        modality: 'RUNNING',
        startedAt: new Date('2026-12-09T12:00:00.000Z'),
        sets: [],
        run: { source: 'APP', distanceMeters: 5000, movingSeconds: 1500 },
      },
    ]);
    expect(running.avgPaceSecPerKm).toBe(300);

    expect(
      buildAttention({
        daysSinceLastSession: 9,
        planned: 8,
        pct: 25,
        previousVolumeKg: 1000,
        volumeDeltaPct: -25,
      }).map((item) => item.code),
    ).toEqual(['NO_SESSION_7D', 'ADHERENCE_BELOW_50', 'VOLUME_DROP_20']);

    expect(
      buildAttention({
        daysSinceLastSession: 2,
        planned: 3,
        pct: 0,
        previousVolumeKg: 0,
        volumeDeltaPct: null,
      }),
    ).toEqual([]);
  });
});
