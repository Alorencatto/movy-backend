import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import type { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import { PrismaService } from '../database/prisma.service';
import { RelationshipsService } from '../relationships/relationships.service';
import type { LoadEvolutionQueryDto } from './dto/load-evolution.dto';
import type { StudentTimelineQueryDto } from './dto/student-timeline.dto';
import {
  aggregateLoadEvolution,
  assertLoadEvolutionWindow,
  type LoadEvolutionBucket,
} from './load-evolution.util';

export interface ExerciseLastLoad {
  loadKg: number | null;
  reps: number | null;
  durationSeconds: number | null;
  recordedAt: string;
}

interface HistoryCursor {
  startedAt: string;
  sessionId: string;
}

interface TimelineCursor {
  occurredAt: string;
  id: string;
  type: string;
}

type TimelineItem =
  | {
      type: 'WORKOUT_SESSION';
      id: string;
      occurredAt: string;
      modality: string;
      workoutName: string;
      feedback: string | null;
      effortRating: number | null;
      startedAt: string;
      finishedAt: string;
    }
  | {
      type: 'PLAN_ACTIVATED';
      id: string;
      occurredAt: string;
      routineId: string;
      routineName: string;
      revision: number;
    };

@Injectable()
export class HistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
  ) {}

  async getLastLoadsForExercises(
    traineeId: string,
    exerciseIds: string[],
  ): Promise<Map<string, ExerciseLastLoad>> {
    const uniqueIds = Array.from(new Set(exerciseIds));
    const map = new Map<string, ExerciseLastLoad>();
    if (uniqueIds.length === 0) return map;

    // One latest row per exercise — avoids the previous hard take(50) truncation.
    await Promise.all(
      uniqueIds.map(async (exerciseId) => {
        const row = await this.prisma.sessionExercise.findFirst({
          where: {
            exerciseId,
            session: { traineeId },
          },
          orderBy: [{ session: { startedAt: 'desc' } }, { session: { createdAt: 'desc' } }],
          select: {
            exerciseId: true,
            session: {
              select: { finishedAt: true, startedAt: true },
            },
            sets: {
              orderBy: { position: 'desc' },
              select: {
                type: true,
                loadKg: true,
                reps: true,
                durationSeconds: true,
                completedAt: true,
              },
            },
          },
        });

        if (!row?.exerciseId) return;

        const workSetWithLoad =
          row.sets.find((s) => (s.type === 'WORK' || s.type === 'DROP') && s.loadKg !== null) ??
          row.sets.find((s) => s.type === 'WORK' || s.type === 'DROP') ??
          row.sets[0];

        if (!workSetWithLoad) return;

        map.set(row.exerciseId, {
          loadKg: workSetWithLoad.loadKg !== null ? Number(workSetWithLoad.loadKg) : null,
          reps: workSetWithLoad.reps,
          durationSeconds: workSetWithLoad.durationSeconds,
          recordedAt: (workSetWithLoad.completedAt ?? row.session.finishedAt).toISOString(),
        });
      }),
    );

    return map;
  }

  async getOwnExerciseHistory(
    userId: string,
    exerciseId: string,
    query: CursorPaginationQueryDto,
  ) {
    const exercise = await this.prisma.exercise.findUnique({
      where: { id: exerciseId },
      select: { id: true, name: true, ownerId: true, exerciseType: true },
    });

    const hasOwnHistory = await this.prisma.sessionExercise.findFirst({
      where: {
        exerciseId,
        session: { traineeId: userId },
      },
      select: { id: true },
    });

    // Allow if exercise is global, owned by user, or user already executed it in their own history
    if (
      !exercise ||
      (exercise.ownerId !== null && exercise.ownerId !== userId && !hasOwnHistory)
    ) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Exercise not found.');
    }

    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<HistoryCursor>(query.cursor) : null;

    const entries = await this.prisma.sessionExercise.findMany({
      where: {
        exerciseId,
        session: {
          traineeId: userId,
          ...(decoded
            ? {
                OR: [
                  { startedAt: { lt: new Date(decoded.startedAt) } },
                  {
                    startedAt: new Date(decoded.startedAt),
                    id: { lt: decoded.sessionId },
                  },
                ],
              }
            : {}),
        },
      },
      orderBy: [{ session: { startedAt: 'desc' } }, { sessionId: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        exerciseNameSnapshot: true,
        session: {
          select: {
            id: true,
            workoutNameSnapshot: true,
            startedAt: true,
            finishedAt: true,
          },
        },
        sets: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            position: true,
            type: true,
            reps: true,
            loadKg: true,
            durationSeconds: true,
            notes: true,
            completedAt: true,
          },
        },
      },
    });

    const lastLoads = await this.getLastLoadsForExercises(userId, [exerciseId]);

    const paginated = buildPaginatedResponse(
      entries.map((entry) => ({
        sessionExerciseId: entry.id,
        sessionId: entry.session.id,
        workoutNameSnapshot: entry.session.workoutNameSnapshot,
        exerciseNameSnapshot: entry.exerciseNameSnapshot,
        startedAt: entry.session.startedAt.toISOString(),
        finishedAt: entry.session.finishedAt.toISOString(),
        sets: entry.sets.map((s) => ({
          id: s.id,
          position: s.position,
          type: s.type,
          reps: s.reps,
          loadKg: s.loadKg !== null ? Number(s.loadKg) : null,
          durationSeconds: s.durationSeconds,
          notes: s.notes,
          completedAt: s.completedAt ? s.completedAt.toISOString() : null,
        })),
      })),
      limit,
      (last) => ({
        startedAt: last.startedAt,
        sessionId: last.sessionId,
      }),
    );

    return {
      exercise: {
        id: exercise.id,
        name: exercise.name,
        exerciseType: exercise.exerciseType,
      },
      lastLoad: lastLoads.get(exerciseId) ?? null,
      ...paginated,
    };
  }

  async getOwnLoadEvolution(userId: string, exerciseId: string, query: LoadEvolutionQueryDto) {
    return this.getLoadEvolutionForTrainee(userId, exerciseId, query);
  }

  async getStudentLoadEvolution(
    trainerId: string,
    studentId: string,
    exerciseId: string,
    query: LoadEvolutionQueryDto,
  ) {
    await this.relationshipsService.assertOpenLink(trainerId, studentId);
    return this.getLoadEvolutionForTrainee(studentId, exerciseId, query);
  }

  /**
   * Unified student timeline for the personal fiche.
   * Session dates use finishedAt (real execution), not server sync time.
   */
  async getStudentTimeline(
    trainerId: string,
    studentId: string,
    query: StudentTimelineQueryDto,
  ) {
    await this.relationshipsService.assertOpenLink(trainerId, studentId);

    const periodDays = query.periodDays ?? 90;
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<TimelineCursor>(query.cursor) : null;
    const since = new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000);

    const [sessions, activePlans] = await Promise.all([
      this.prisma.workoutSession.findMany({
        where: {
          traineeId: studentId,
          finishedAt: { gte: since },
        },
        orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
        take: 200,
        select: {
          id: true,
          modality: true,
          workoutNameSnapshot: true,
          feedback: true,
          effortRating: true,
          startedAt: true,
          finishedAt: true,
        },
      }),
      this.prisma.routine.findMany({
        where: {
          traineeId: studentId,
          authorId: trainerId,
          kind: 'ASSIGNED',
          status: 'ACTIVE',
          updatedAt: { gte: since },
        },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 50,
        select: {
          id: true,
          name: true,
          revision: true,
          updatedAt: true,
        },
      }),
    ]);

    const items: TimelineItem[] = [
      ...sessions.map(
        (s): TimelineItem => ({
          type: 'WORKOUT_SESSION',
          id: s.id,
          occurredAt: s.finishedAt.toISOString(),
          modality: s.modality,
          workoutName: s.workoutNameSnapshot,
          feedback: s.feedback,
          effortRating: s.effortRating,
          startedAt: s.startedAt.toISOString(),
          finishedAt: s.finishedAt.toISOString(),
        }),
      ),
      ...activePlans.map(
        (r): TimelineItem => ({
          type: 'PLAN_ACTIVATED',
          id: r.id,
          occurredAt: r.updatedAt.toISOString(),
          routineId: r.id,
          routineName: r.name,
          revision: r.revision,
        }),
      ),
    ];

    items.sort((a, b) => {
      const cmp = b.occurredAt.localeCompare(a.occurredAt);
      if (cmp !== 0) return cmp;
      if (a.type !== b.type) return a.type < b.type ? -1 : 1;
      return b.id.localeCompare(a.id);
    });

    const filtered = decoded
      ? items.filter((item) => {
          if (item.occurredAt < decoded.occurredAt) return true;
          if (item.occurredAt > decoded.occurredAt) return false;
          if (item.type > decoded.type) return true;
          if (item.type < decoded.type) return false;
          return item.id < decoded.id;
        })
      : items;

    return {
      periodDays,
      ...buildPaginatedResponse(filtered, limit, (last) => ({
        occurredAt: last.occurredAt,
        id: last.id,
        type: last.type,
      })),
    };
  }

  private async getLoadEvolutionForTrainee(
    traineeId: string,
    exerciseId: string,
    query: LoadEvolutionQueryDto,
  ) {
    const from = new Date(query.from);
    const to = new Date(query.to);
    try {
      assertLoadEvolutionWindow(from, to, 366);
    } catch (error) {
      const code = error instanceof Error ? error.message : 'INVALID_RANGE';
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        code === 'RANGE_TOO_LARGE'
          ? 'from/to window cannot exceed 366 days.'
          : 'Invalid from/to range.',
      );
    }

    const exercise = await this.prisma.exercise.findUnique({
      where: { id: exerciseId },
      select: { id: true },
    });
    if (!exercise) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Exercise not found.');
    }

    const rows = await this.prisma.sessionExercise.findMany({
      where: {
        exerciseId,
        session: {
          traineeId,
          startedAt: { gte: from, lte: to },
        },
      },
      select: {
        sessionId: true,
        session: { select: { startedAt: true } },
        sets: {
          select: {
            type: true,
            loadKg: true,
            reps: true,
          },
        },
      },
      orderBy: [{ session: { startedAt: 'asc' } }],
    });

    const bucket = (query.bucket ?? 'session') as LoadEvolutionBucket;
    const flat = rows.flatMap((row) =>
      row.sets.map((s) => ({
        sessionId: row.sessionId,
        startedAt: row.session.startedAt,
        type: s.type,
        loadKg: s.loadKg !== null ? Number(s.loadKg) : null,
        reps: s.reps,
      })),
    );

    return {
      exerciseId,
      unit: 'kg' as const,
      bucket,
      from: from.toISOString(),
      to: to.toISOString(),
      points: aggregateLoadEvolution(flat, bucket),
    };
  }
}
