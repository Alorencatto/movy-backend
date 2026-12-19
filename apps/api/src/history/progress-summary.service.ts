import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { Prisma } from '@prisma/client';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../database/prisma.service';
import { RelationshipsService } from '../relationships/relationships.service';
import type { ProgressSummaryQueryDto } from './dto/progress-summary.dto';
import {
  aggregateRunning,
  aggregateStrength,
  buildAttention,
  daysSinceLastSession,
  deltaPct,
  expandPlannedOccurrences,
  isInstantInWindow,
  matchAdherence,
  resolveProgressWindow,
  type VisibleSessionInput,
} from './progress-summary.util';

const VISIBLE_SESSION_WHERE: Prisma.WorkoutSessionWhereInput = {
  OR: [
    { modality: 'STRENGTH' },
    {
      modality: 'RUNNING',
      runData: {
        is: {
          source: { in: ['APP', 'MANUAL'] },
          dataRemovedAt: null,
        },
      },
    },
  ],
};

@Injectable()
export class ProgressSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
  ) {}

  async getStudentProgressSummary(
    trainerId: string,
    studentId: string,
    query: ProgressSummaryQueryDto,
  ) {
    const student = await this.prisma.user.findUnique({
      where: { id: studentId },
      select: { id: true, status: true, timezone: true, createdAt: true },
    });

    if (!student || student.status === 'DISABLED') {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student link not found.');
    }

    await this.relationshipsService.assertActiveLink(trainerId, studentId);

    const now = new Date();
    let window;
    try {
      window = resolveProgressWindow({
        fromRaw: query.from,
        toRaw: query.to,
        now,
        timeZone: student.timezone,
      });
    } catch {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid progress summary window.',
      );
    }

    const [routines, sessions, lastSession] = await Promise.all([
      this.prisma.routine.findMany({
        where: {
          traineeId: studentId,
          status: 'ACTIVE',
          kind: 'ASSIGNED',
        },
        select: {
          workouts: {
            select: {
              id: true,
              modality: true,
              scheduledDate: true,
              scheduledWeekday: true,
            },
          },
        },
      }),
      this.prisma.workoutSession.findMany({
        where: {
          traineeId: studentId,
          startedAt: { gte: window.previousFrom, lte: window.to },
          ...VISIBLE_SESSION_WHERE,
        },
        select: {
          id: true,
          workoutId: true,
          modality: true,
          startedAt: true,
          exercises: {
            select: {
              sets: {
                select: {
                  type: true,
                  reps: true,
                  loadKg: true,
                  plannedTargetReps: true,
                  plannedTargetLoadKg: true,
                },
              },
            },
          },
          runData: {
            select: {
              source: true,
              distanceMeters: true,
              movingSeconds: true,
            },
          },
        },
      }),
      this.prisma.workoutSession.findFirst({
        where: {
          traineeId: studentId,
          ...VISIBLE_SESSION_WHERE,
        },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        select: { startedAt: true },
      }),
    ]);

    const visible = sessions.map((session) => this.toVisible(session));
    const currentSessions = visible.filter((s) => isInstantInWindow(s.startedAt, window.from, window.to));
    const previousSessions = visible.filter((s) =>
      isInstantInWindow(s.startedAt, window.previousFrom, window.previousTo),
    );

    const strength = aggregateStrength(currentSessions);
    const previousStrength = aggregateStrength(previousSessions);
    const running = aggregateRunning(currentSessions);
    const previousRunning = aggregateRunning(previousSessions);
    const volumeDeltaPct = deltaPct(strength.volumeKg, previousStrength.volumeKg);
    const distanceDeltaPct = deltaPct(running.distanceMeters, previousRunning.distanceMeters);

    const workouts = routines.flatMap((routine) => routine.workouts);
    const occurrences = expandPlannedOccurrences({
      workouts,
      from: window.from,
      to: window.to,
      now,
      timeZone: student.timezone,
    });
    const adherence = matchAdherence({
      occurrences,
      sessions: currentSessions,
      timeZone: student.timezone,
    });

    const lastSessionAt = lastSession?.startedAt ?? null;
    const daysIdle = daysSinceLastSession(
      lastSessionAt,
      now,
      student.timezone,
      student.createdAt,
    );

    return {
      studentId,
      from: window.from.toISOString(),
      to: window.to.toISOString(),
      timezone: student.timezone,
      strength: {
        sessions: strength.sessions,
        sets: strength.sets,
        volumeKg: strength.volumeKg,
        sessionsWithTarget: strength.sessionsWithTarget,
        previous: {
          sessions: previousStrength.sessions,
          volumeKg: previousStrength.volumeKg,
        },
        volumeDeltaPct,
      },
      running: {
        sessions: running.sessions,
        distanceMeters: running.distanceMeters,
        movingSeconds: running.movingSeconds,
        avgPaceSecPerKm: running.avgPaceSecPerKm,
        previous: {
          sessions: previousRunning.sessions,
          distanceMeters: previousRunning.distanceMeters,
        },
        distanceDeltaPct,
      },
      adherence,
      attention: buildAttention({
        daysSinceLastSession: daysIdle,
        planned: adherence.planned,
        pct: adherence.pct,
        previousVolumeKg: previousStrength.volumeKg,
        volumeDeltaPct,
      }),
      lastSessionAt: lastSessionAt ? lastSessionAt.toISOString() : null,
    };
  }

  private toVisible(session: {
    id: string;
    workoutId: string | null;
    modality: VisibleSessionInput['modality'];
    startedAt: Date;
    exercises: Array<{
      sets: Array<{
        type: string;
        reps: number | null;
        loadKg: Prisma.Decimal | null;
        plannedTargetReps: number | null;
        plannedTargetLoadKg: Prisma.Decimal | null;
      }>;
    }>;
    runData: { source: string; distanceMeters: number; movingSeconds: number } | null;
  }): VisibleSessionInput {
    return {
      id: session.id,
      workoutId: session.workoutId,
      modality: session.modality,
      startedAt: session.startedAt,
      sets: session.exercises.flatMap((ex) =>
        ex.sets.map((set) => ({
          type: set.type,
          reps: set.reps,
          loadKg: set.loadKg !== null ? Number(set.loadKg) : null,
          plannedTargetReps: set.plannedTargetReps,
          plannedTargetLoadKg:
            set.plannedTargetLoadKg !== null ? Number(set.plannedTargetLoadKg) : null,
        })),
      ),
      run:
        session.modality === 'RUNNING' && session.runData
          ? {
              source: session.runData.source,
              distanceMeters: session.runData.distanceMeters,
              movingSeconds: session.runData.movingSeconds,
            }
          : null,
    };
  }
}
