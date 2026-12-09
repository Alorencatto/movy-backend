import { Injectable } from '@nestjs/common';
import type { ExternalActivity, Workout, WorkoutSegment } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

export type MatchResult = 'MATCHED' | 'SUGGESTED' | 'UNMATCHED';

export interface ScoredCandidate {
  workoutId: string;
  score: number;
  scheduledDate: Date | null;
  scheduledWeekday: string | null;
  targetDistanceMeters: number | null;
  targetPaceSecPerKmMin: number | null;
  targetPaceSecPerKmMax: number | null;
}

export interface MatchDecision {
  result: MatchResult;
  confidence: number | null;
  top: ScoredCandidate | null;
  runnersUp: ScoredCandidate[];
}

const WEEKDAY_MAP: Record<number, string> = {
  0: 'SUNDAY',
  1: 'MONDAY',
  2: 'TUESDAY',
  3: 'WEDNESDAY',
  4: 'THURSDAY',
  5: 'FRIDAY',
  6: 'SATURDAY',
};

@Injectable()
export class RunMatchingService {
  constructor(private readonly prisma: PrismaService) {}

  async matchActivity(
    activity: Pick<
      ExternalActivity,
      'userId' | 'startedAt' | 'distanceMeters' | 'movingSeconds' | 'sportType'
    >,
    timezone: string,
  ): Promise<MatchDecision> {
    const localDate = this.toLocalDateParts(activity.startedAt, timezone);
    const weekday = WEEKDAY_MAP[localDate.weekday];
    const candidates = await this.findCandidates(activity.userId, localDate, weekday);
    const scored = candidates
      .map((c) => this.scoreCandidate(activity, c, localDate, weekday))
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      return { result: 'UNMATCHED', confidence: null, top: null, runnersUp: [] };
    }

    const top = scored[0]!;
    const second = scored[1];
    const margin = second ? top.score - second.score : 100;

    if (top.score >= 70 && margin >= 15) {
      return { result: 'MATCHED', confidence: top.score, top, runnersUp: scored.slice(1) };
    }
    if (top.score >= 45) {
      return { result: 'SUGGESTED', confidence: top.score, top, runnersUp: scored.slice(1) };
    }
    return { result: 'UNMATCHED', confidence: top.score, top, runnersUp: scored.slice(1) };
  }

  scoreCandidate(
    activity: Pick<ExternalActivity, 'distanceMeters' | 'movingSeconds' | 'sportType'>,
    candidate: ScoredCandidate,
    localDate: { y: number; m: number; d: number; weekday: number },
    weekday: string,
  ): ScoredCandidate {
    let score = candidate.score;

    if (candidate.scheduledDate) {
      const sd = candidate.scheduledDate;
      if (
        sd.getUTCFullYear() === localDate.y &&
        sd.getUTCMonth() + 1 === localDate.m &&
        sd.getUTCDate() === localDate.d
      ) {
        score += 40;
      } else {
        const diffDays = Math.abs(
          Date.UTC(localDate.y, localDate.m - 1, localDate.d) -
            Date.UTC(sd.getUTCFullYear(), sd.getUTCMonth(), sd.getUTCDate()),
        ) /
          86_400_000;
        if (diffDays <= 1) score += 10;
      }
    } else if (candidate.scheduledWeekday === weekday) {
      score += 25;
    } else if (candidate.scheduledWeekday) {
      // weekday off by at most one calendar day is soft-matched via date window only
    }

    const targetDist = candidate.targetDistanceMeters;
    if (targetDist && targetDist > 0) {
      const ratio = Math.abs(activity.distanceMeters - targetDist) / targetDist;
      if (ratio <= 0.1) score += 30;
      else if (ratio <= 0.25) score += 20;
      else if (ratio <= 0.4) score += 10;
    }

    const pace =
      activity.distanceMeters > 0
        ? Math.round((activity.movingSeconds / activity.distanceMeters) * 1000)
        : null;
    const paceWeight = activity.sportType === 'VirtualRun' ? 0.5 : 1;
    if (
      pace !== null &&
      candidate.targetPaceSecPerKmMin != null &&
      candidate.targetPaceSecPerKmMax != null
    ) {
      if (pace >= candidate.targetPaceSecPerKmMin && pace <= candidate.targetPaceSecPerKmMax) {
        score += Math.round(20 * paceWeight);
      } else {
        const dist = Math.min(
          Math.abs(pace - candidate.targetPaceSecPerKmMin),
          Math.abs(pace - candidate.targetPaceSecPerKmMax),
        );
        if (dist <= 15) score += Math.round(10 * paceWeight);
      }
    }

    return { ...candidate, score };
  }

  private async findCandidates(
    userId: string,
    localDate: { y: number; m: number; d: number; weekday: number },
    weekday: string,
  ): Promise<ScoredCandidate[]> {
    const dayStart = new Date(Date.UTC(localDate.y, localDate.m - 1, localDate.d - 1));
    const dayEnd = new Date(Date.UTC(localDate.y, localDate.m - 1, localDate.d + 1));

    const workouts = await this.prisma.workout.findMany({
      where: {
        modality: 'RUNNING',
        routine: { traineeId: userId, status: 'ACTIVE' },
        OR: [
          { scheduledDate: { gte: dayStart, lte: dayEnd } },
          { scheduledWeekday: weekday as never, scheduledDate: null },
          {
            scheduledWeekday: {
              in: [
                weekday,
                WEEKDAY_MAP[(localDate.weekday + 6) % 7],
                WEEKDAY_MAP[(localDate.weekday + 1) % 7],
              ] as never,
            },
          },
        ],
      },
      include: {
        segments: true,
        sessions: {
          include: { runData: true },
          where: {
            startedAt: {
              gte: new Date(Date.UTC(localDate.y, localDate.m - 1, localDate.d)),
              lt: new Date(Date.UTC(localDate.y, localDate.m - 1, localDate.d + 1)),
            },
          },
        },
      },
    });

    return workouts
      .filter((w) => !w.sessions.some((s) => s.runData?.source === 'APP'))
      .map((w) => {
        const stub = this.toScoredStub(w);
        // +10 when no other execution is linked to this workout yet
        if (w.sessions.length === 0) stub.score = 10;
        return stub;
      });
  }

  private toScoredStub(
    workout: Workout & { segments: WorkoutSegment[] },
  ): ScoredCandidate {
    const leaves = workout.segments.filter((s) => s.role !== 'REPEAT_GROUP');
    const targetDistanceMeters = leaves.reduce(
      (sum, s) => sum + (s.targetDistanceMeters ?? 0),
      0,
    );
    const paceMins = leaves
      .map((s) => s.targetPaceSecPerKmMin)
      .filter((v): v is number => v != null);
    const paceMaxs = leaves
      .map((s) => s.targetPaceSecPerKmMax)
      .filter((v): v is number => v != null);

    return {
      workoutId: workout.id,
      score: 0,
      scheduledDate: workout.scheduledDate,
      scheduledWeekday: workout.scheduledWeekday,
      targetDistanceMeters: targetDistanceMeters > 0 ? targetDistanceMeters : null,
      targetPaceSecPerKmMin: paceMins.length ? Math.min(...paceMins) : null,
      targetPaceSecPerKmMax: paceMaxs.length ? Math.max(...paceMaxs) : null,
    };
  }

  toLocalDateParts(
    date: Date,
    timezone: string,
  ): { y: number; m: number; d: number; weekday: number } {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    });
    const parts = fmt.formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const y = Number(get('year'));
    const m = Number(get('month'));
    const d = Number(get('day'));
    // Recompute weekday via UTC noon of that local calendar day as fallback
    const weekdayName = get('weekday');
    const map: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    return { y, m, d, weekday: map[weekdayName] ?? new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
  }
}
