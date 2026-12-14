import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/push.types';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { Prisma, type RunExecutionSource } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { hashCanonicalPayload } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import type { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import { PrismaService } from '../database/prisma.service';
import { RelationshipsService } from '../relationships/relationships.service';
import type { SubmitRunSessionDto } from './dto/run-sessions.dto';

interface RunListCursor {
  finishedAt: string;
  id: string;
}

const RUN_INCLUDE = {
  runData: {
    include: {
      segments: { orderBy: { position: 'asc' as const } },
    },
  },
} satisfies Prisma.WorkoutSessionInclude;

type RunSessionRow = Prisma.WorkoutSessionGetPayload<{ include: typeof RUN_INCLUDE }>;

@Injectable()
export class RunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly relationshipsService: RelationshipsService,
  ) {}

  async submitRunSession(userId: string, dto: SubmitRunSessionDto) {
    const startedAt = new Date(dto.startedAt);
    const finishedAt = new Date(dto.finishedAt);
    if (Number.isNaN(startedAt.getTime()) || Number.isNaN(finishedAt.getTime())) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid startedAt or finishedAt.',
      );
    }
    if (finishedAt < startedAt) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'finishedAt must be >= startedAt.',
      );
    }

    this.validateSegments(dto);
    const requestHash = this.computeRequestHash(dto, startedAt, finishedAt);

    const existing = await this.prisma.workoutSession.findUnique({
      where: { id: dto.id },
      include: RUN_INCLUDE,
    });
    if (existing) {
      if (existing.traineeId !== userId || existing.requestHash !== requestHash) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.IDEMPOTENCY_CONFLICT,
          'Session ID conflicts with an existing payload.',
        );
      }
      return { created: false, body: this.serialize(existing) };
    }

    let routineId: string | null = null;
    let trainerId: string | undefined;
    const workoutId: string | null = dto.workoutId ?? null;
    let routineRevision: number | null = dto.routineRevision ?? null;

    if (workoutId) {
      const workout = await this.prisma.workout.findUnique({
        where: { id: workoutId },
        include: { routine: true },
      });
      if (!workout || workout.modality !== 'RUNNING' || workout.routine.traineeId !== userId) {
        throw new AppException(
          HttpStatus.NOT_FOUND,
          ErrorCode.WORKOUT_UNAVAILABLE,
          'Running workout not found for this trainee.',
        );
      }
      routineId = workout.routineId;
      trainerId = workout.routine.authorId;
      if (routineRevision == null) routineRevision = workout.routine.revision;
    }

    const avgPace =
      dto.avgPaceSecPerKm ??
      (dto.distanceMeters > 0
        ? Math.round((dto.movingSeconds / dto.distanceMeters) * 1000)
        : null);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await tx.workoutSession.create({
          data: {
            id: dto.id,
            traineeId: userId,
            routineId,
            workoutId,
            routineRevision,
            workoutNameSnapshot: dto.workoutNameSnapshot.trim(),
            modality: 'RUNNING',
            startedAt,
            finishedAt,
            status: 'COMPLETED',
            feedback: dto.feedback?.trim() || null,
      ...(dto.effortRating != null ? { effortRating: dto.effortRating } : {}),
            requestHash,
          },
        });

        const runId = randomUUID();
        await tx.sessionRun.create({
          data: {
            id: runId,
            sessionId: dto.id,
            source: dto.source,
            distanceMeters: dto.distanceMeters,
            movingSeconds: dto.movingSeconds,
            elapsedSeconds: dto.elapsedSeconds,
            avgPaceSecPerKm: avgPace,
            bestPaceSecPerKm: dto.bestPaceSecPerKm ?? null,
            avgHeartRate: dto.avgHeartRate ?? null,
            maxHeartRate: dto.maxHeartRate ?? null,
            elevationGainM: dto.elevationGainM ?? null,
            calories: dto.calories ?? null,
            routePolyline: dto.route?.polyline ?? null,
            routeTrimmedMeters: dto.route ? (dto.route.trimmedMeters ?? null) : null,
            segments: {
              create: (dto.segments ?? []).map((s) => ({
                id: s.id,
                position: s.position,
                kind: s.kind,
                targetSegmentId: s.targetSegmentId ?? null,
                distanceMeters: s.distanceMeters ?? null,
                durationSeconds: s.durationSeconds ?? null,
                avgPaceSecPerKm: s.avgPaceSecPerKm ?? null,
                avgHeartRate: s.avgHeartRate ?? null,
                maxHeartRate: s.maxHeartRate ?? null,
                elevationGainM: s.elevationGainM ?? null,
              })),
            },
          },
        });

        return tx.workoutSession.findUniqueOrThrow({
          where: { id: dto.id },
          include: RUN_INCLUDE,
        });
      });

      const trainers = trainerId && trainerId !== userId
        ? [{ trainerId }]
        : await this.prisma.trainerStudentLink.findMany({
            where: { studentId: userId, status: 'ACTIVE' }, select: { trainerId: true },
          });
      if (trainers.length) {
        const trainee = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } });
        for (const recipient of trainers) {
          await this.notifications.enqueue(recipient.trainerId, NotificationType.RUN_SESSION_COMPLETED, {
            senderId: userId, traineeId: userId, sessionId: dto.id,
            title: `${trainee.name} correu ${(dto.distanceMeters / 1000).toLocaleString('pt-BR')} km`,
            message: `${Math.round(dto.movingSeconds / 60)} min`,
          }, `run-completed:${dto.id}:${recipient.trainerId}`);
        }
      }
      return { created: true, body: this.serialize(created) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.prisma.workoutSession.findUnique({
          where: { id: dto.id },
          include: RUN_INCLUDE,
        });
        if (again && again.traineeId === userId && again.requestHash === requestHash) {
          return { created: false, body: this.serialize(again) };
        }
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.IDEMPOTENCY_CONFLICT,
          'Session ID conflicts with an existing payload.',
        );
      }
      throw error;
    }
  }

  async getOwnRunSession(userId: string, sessionId: string) {
    const row = await this.prisma.workoutSession.findFirst({
      where: { id: sessionId, traineeId: userId, modality: 'RUNNING' },
      include: RUN_INCLUDE,
    });
    if (!row || (!row.runData && !row.runDataRemovedAt)) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Run session not found.');
    }
    return this.serialize(row);
  }

  async getStudentRunSession(trainerId: string, studentId: string, sessionId: string) {
    await this.relationshipsService.assertOpenLink(trainerId, studentId);
    const row = await this.prisma.workoutSession.findFirst({
      where: { id: sessionId, traineeId: studentId, modality: 'RUNNING' },
      include: RUN_INCLUDE,
    });
    if (!row || (!row.runData && !row.runDataRemovedAt)) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Run session not found.');
    }
    if (row.runData?.source === 'STRAVA') {
      return this.serialize({ ...row, runData: null });
    }
    return this.serialize(row);
  }

  async listOwnRunSessions(userId: string, query: CursorPaginationQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<RunListCursor>(query.cursor) : null;

    const rows = await this.prisma.workoutSession.findMany({
      where: {
        traineeId: userId,
        modality: 'RUNNING',
        ...(decoded
          ? {
              OR: [
                { finishedAt: { lt: new Date(decoded.finishedAt) } },
                { finishedAt: new Date(decoded.finishedAt), id: { lt: decoded.id } },
              ],
            }
          : {}),
      },
      include: RUN_INCLUDE,
      orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    return buildPaginatedResponse(
      rows.map((r) => this.serializeListItem(r)),
      limit,
      (last) => ({ finishedAt: last.finishedAt, id: last.id }),
    );
  }

  async listStudentRunSessions(trainerId: string, studentId: string) {
    await this.relationshipsService.assertOpenLink(trainerId, studentId);
    const rows = await this.prisma.workoutSession.findMany({
      where: {
        traineeId: studentId,
        modality: 'RUNNING',
        runData: {
          is: {
            source: { not: 'STRAVA' },
            dataRemovedAt: null,
          },
        },
      },
      include: RUN_INCLUDE,
      orderBy: { startedAt: 'desc' },
      take: 50,
    });
    return { items: rows.map((r) => this.serializeForPersonal(r)) };
  }

  async createFromExternalActivity(params: {
    traineeId: string;
    workoutId: string | null;
    routineId: string | null;
    routineRevision: number | null;
    workoutNameSnapshot: string;
    startedAt: Date;
    finishedAt: Date;
    externalActivityId: string;
    distanceMeters: number;
    movingSeconds: number;
    elapsedSeconds: number;
    avgPaceSecPerKm: number | null;
    bestPaceSecPerKm: number | null;
    avgHeartRate: number | null;
    maxHeartRate: number | null;
    elevationGainM: number | null;
    calories: number | null;
    segments: Array<{
      position: number;
      kind: string;
      targetSegmentId?: string | null;
      distanceMeters?: number | null;
      durationSeconds?: number | null;
      avgPaceSecPerKm?: number | null;
      avgHeartRate?: number | null;
      maxHeartRate?: number | null;
      elevationGainM?: number | null;
    }>;
  }) {
    const existingRun = await this.prisma.sessionRun.findUnique({
      where: { externalActivityId: params.externalActivityId },
      include: { session: { include: RUN_INCLUDE } },
    });
    if (existingRun) {
      return existingRun.session;
    }

    const sessionId = randomUUID();
    const requestHash = hashCanonicalPayload({
      source: 'STRAVA',
      externalActivityId: params.externalActivityId,
      distanceMeters: params.distanceMeters,
      movingSeconds: params.movingSeconds,
      elapsedSeconds: params.elapsedSeconds,
    });

    return this.prisma.$transaction(async (tx) => {
      await tx.workoutSession.create({
        data: {
          id: sessionId,
          traineeId: params.traineeId,
          routineId: params.routineId,
          workoutId: params.workoutId,
          routineRevision: params.routineRevision,
          workoutNameSnapshot: params.workoutNameSnapshot,
          modality: 'RUNNING',
          startedAt: params.startedAt,
          finishedAt: params.finishedAt,
          status: 'COMPLETED',
          requestHash,
        },
      });

      await tx.sessionRun.create({
        data: {
          id: randomUUID(),
          sessionId,
          source: 'STRAVA' satisfies RunExecutionSource,
          externalActivityId: params.externalActivityId,
          distanceMeters: params.distanceMeters,
          movingSeconds: params.movingSeconds,
          elapsedSeconds: params.elapsedSeconds,
          avgPaceSecPerKm: params.avgPaceSecPerKm,
          bestPaceSecPerKm: params.bestPaceSecPerKm,
          avgHeartRate: params.avgHeartRate,
          maxHeartRate: params.maxHeartRate,
          elevationGainM: params.elevationGainM,
          calories: params.calories,
          segments: {
            create: params.segments.map((s) => ({
              id: randomUUID(),
              position: s.position,
              kind: s.kind,
              targetSegmentId: s.targetSegmentId ?? null,
              distanceMeters: s.distanceMeters ?? null,
              durationSeconds: s.durationSeconds ?? null,
              avgPaceSecPerKm: s.avgPaceSecPerKm ?? null,
              avgHeartRate: s.avgHeartRate ?? null,
              maxHeartRate: s.maxHeartRate ?? null,
              elevationGainM: s.elevationGainM ?? null,
            })),
          },
        },
      });

      return tx.workoutSession.findUniqueOrThrow({
        where: { id: sessionId },
        include: RUN_INCLUDE,
      });
    });
  }

  serialize(session: RunSessionRow) {
    const run =
      session.runDataRemovedAt || !session.runData || session.runData.dataRemovedAt
        ? null
        : session.runData;
    return {
      id: session.id,
      traineeId: session.traineeId,
      routineId: session.routineId,
      workoutId: session.workoutId,
      routineRevision: session.routineRevision,
      workoutNameSnapshot: session.workoutNameSnapshot,
      modality: session.modality,
      startedAt: session.startedAt.toISOString(),
      finishedAt: session.finishedAt.toISOString(),
      status: session.status,
      feedback: session.feedback,
      effortRating: session.effortRating,
      runDataRemovedAt: session.runDataRemovedAt?.toISOString() ?? null,
      createdAt: session.createdAt.toISOString(),
      run: run
        ? {
            id: run.id,
            source: run.source,
            externalActivityId: run.externalActivityId,
            distanceMeters: run.distanceMeters,
            movingSeconds: run.movingSeconds,
            elapsedSeconds: run.elapsedSeconds,
            avgPaceSecPerKm: run.avgPaceSecPerKm,
            bestPaceSecPerKm: run.bestPaceSecPerKm,
            avgHeartRate: run.avgHeartRate,
            maxHeartRate: run.maxHeartRate,
            elevationGainM: run.elevationGainM,
            calories: run.calories,
            route: run.routePolyline ? { polyline: run.routePolyline } : null,
            segments: run.segments.map((s) => ({
              id: s.id,
              position: s.position,
              kind: s.kind,
              targetSegmentId: s.targetSegmentId,
              distanceMeters: s.distanceMeters,
              durationSeconds: s.durationSeconds,
              avgPaceSecPerKm: s.avgPaceSecPerKm,
              avgHeartRate: s.avgHeartRate,
              maxHeartRate: s.maxHeartRate,
              elevationGainM: s.elevationGainM,
            })),
          }
        : null,
    };
  }

  /** List item for athlete and personal (same shape as StudentRunSessionItem). */
  serializeListItem(session: RunSessionRow) {
    const full = this.serialize(session);
    const run =
      session.runDataRemovedAt || !session.runData || session.runData.dataRemovedAt
        ? null
        : session.runData;
    return {
      id: full.id,
      traineeId: full.traineeId,
      workoutId: full.workoutId,
      workoutNameSnapshot: full.workoutNameSnapshot,
      modality: full.modality,
      startedAt: full.startedAt,
      finishedAt: full.finishedAt,
      status: full.status,
      effortRating: full.effortRating,
      executed: true as const,
      source: run?.source ?? null,
      distanceMeters: run?.distanceMeters ?? null,
      movingSeconds: run?.movingSeconds ?? null,
      avgPaceSecPerKm: run?.avgPaceSecPerKm ?? null,
    };
  }

  /** Personal view: no Strava-derived metrics (source already filtered). */
  serializeForPersonal(session: RunSessionRow) {
    return this.serializeListItem(session);
  }

  private validateSegments(dto: SubmitRunSessionDto): void {
    const ids = new Set<string>();
    const positions = new Set<number>();
    for (const s of dto.segments ?? []) {
      if (ids.has(s.id) || positions.has(s.position)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Duplicate run segment id or position.',
        );
      }
      ids.add(s.id);
      positions.add(s.position);
    }
  }

  private computeRequestHash(
    dto: SubmitRunSessionDto,
    startedAt: Date,
    finishedAt: Date,
  ): string {
    return hashCanonicalPayload({
      id: dto.id,
      source: dto.source,
      workoutId: dto.workoutId ?? null,
      routineRevision: dto.routineRevision ?? null,
      workoutNameSnapshot: dto.workoutNameSnapshot.trim(),
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      feedback: dto.feedback?.trim() || null,
      ...(dto.effortRating != null ? { effortRating: dto.effortRating } : {}),
      distanceMeters: dto.distanceMeters,
      movingSeconds: dto.movingSeconds,
      elapsedSeconds: dto.elapsedSeconds,
      avgPaceSecPerKm: dto.avgPaceSecPerKm ?? null,
      bestPaceSecPerKm: dto.bestPaceSecPerKm ?? null,
      avgHeartRate: dto.avgHeartRate ?? null,
      maxHeartRate: dto.maxHeartRate ?? null,
      elevationGainM: dto.elevationGainM ?? null,
      calories: dto.calories ?? null,
      route: dto.route
        ? {
            polyline: dto.route.polyline,
            trimmedMeters: dto.route.trimmedMeters ?? null,
          }
        : null,
      segments: (dto.segments ?? [])
        .slice()
        .sort((a, b) => a.position - b.position)
        .map((s) => ({
          id: s.id,
          position: s.position,
          kind: s.kind,
          targetSegmentId: s.targetSegmentId ?? null,
          distanceMeters: s.distanceMeters ?? null,
          durationSeconds: s.durationSeconds ?? null,
          avgPaceSecPerKm: s.avgPaceSecPerKm ?? null,
          avgHeartRate: s.avgHeartRate ?? null,
          maxHeartRate: s.maxHeartRate ?? null,
          elevationGainM: s.elevationGainM ?? null,
        })),
    });
  }
}
