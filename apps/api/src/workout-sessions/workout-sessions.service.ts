import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { Prisma, WorkoutSessionSource } from '@prisma/client';
import { hashCanonicalPayload } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import type { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import { HistoryService } from '../history/history.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/push.types';
import { RelationshipsService } from '../relationships/relationships.service';
import { estimateWorkoutDurationMinutes } from '../routines/estimated-duration.util';
import type { PatchWorkoutSessionDto, SubmitWorkoutSessionDto } from './dto/workout-sessions.dto';

type PersonalReplyView = {
  body: string;
  senderId: string;
  createdAt: string;
} | null;

interface WorkoutCursor {
  position: number;
  id: string;
}

interface SessionCursor {
  startedAt: string;
  id: string;
}

const SESSION_DETAIL_INCLUDE = {
  exercises: {
    orderBy: { position: 'asc' as const },
    include: {
      sets: {
        orderBy: { position: 'asc' as const },
      },
    },
  },
} satisfies Prisma.WorkoutSessionInclude;

type SessionWithDetails = Prisma.WorkoutSessionGetPayload<{
  include: typeof SESSION_DETAIL_INCLUDE;
}>;

@Injectable()
export class WorkoutSessionsService {
  private readonly editWindowDays: number;
  private readonly maxDurationHours: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
    private readonly historyService: HistoryService,
    private readonly notificationsService: NotificationsService,
    configService: ConfigService<EnvConfig, true>,
  ) {
    this.editWindowDays = configService.get('SESSION_EDIT_WINDOW_DAYS', { infer: true });
    this.maxDurationHours = configService.get('SESSION_MAX_DURATION_HOURS', { infer: true });
  }

  async listAvailableWorkouts(userId: string, query: CursorPaginationQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<WorkoutCursor>(query.cursor) : null;

    const rows = await this.prisma.workout.findMany({
      where: {
        routine: {
          traineeId: userId,
          status: 'ACTIVE',
          OR: [
            { authorId: userId },
            {
              author: {
                trainerLinks: {
                  some: {
                    studentId: userId,
                    status: { not: 'ENDED' },
                  },
                },
              },
            },
          ],
        },
        ...(decoded
          ? {
              OR: [
                { position: { gt: decoded.position } },
                { position: decoded.position, id: { gt: decoded.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      select: {
        id: true,
        name: true,
        position: true,
        modality: true,
        runType: true,
        scheduledDate: true,
        scheduledWeekday: true,
        routine: {
          select: {
            id: true,
            name: true,
            revision: true,
            authorId: true,
          },
        },
        exercises: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            position: true,
            groupKey: true,
            restSeconds: true,
            plannedSets: {
              select: {
                targetReps: true,
                targetSeconds: true,
                restSeconds: true,
              },
            },
          },
        },
        segments: {
          where: { parentId: null },
          select: {
            role: true,
            repeatCount: true,
            targetDistanceMeters: true,
            targetDurationSeconds: true,
            targetPaceSecPerKmMin: true,
            targetPaceSecPerKmMax: true,
            children: {
              select: {
                role: true,
                repeatCount: true,
                targetDistanceMeters: true,
                targetDurationSeconds: true,
                targetPaceSecPerKmMin: true,
                targetPaceSecPerKmMax: true,
              },
            },
          },
        },
        _count: {
          select: {
            exercises: true,
            segments: { where: { parentId: null } },
          },
        },
      },
    });

    return buildPaginatedResponse(
      rows.map((w) => ({
        id: w.id,
        name: w.name,
        position: w.position,
        modality: w.modality,
        runType: w.runType,
        scheduledDate: w.scheduledDate?.toISOString().slice(0, 10) ?? null,
        scheduledWeekday: w.scheduledWeekday,
        routineId: w.routine.id,
        routineName: w.routine.name,
        routineRevision: w.routine.revision,
        authorId: w.routine.authorId,
        exerciseCount: w._count.exercises,
        exercises: w.exercises.map((e) => ({
          id: e.id,
          position: e.position,
          groupKey: e.groupKey,
        })),
        segmentCount: w._count.segments,
        estimatedDurationMinutes: estimateWorkoutDurationMinutes({
          modality: w.modality,
          exercises: w.exercises,
          segments: w.segments,
        }),
      })),
      limit,
      (last) => ({ position: last.position, id: last.id }),
    );
  }

  async getOfflinePackage(userId: string, workoutId: string) {
    const workout = await this.prisma.workout.findUnique({
      where: { id: workoutId },
      include: {
        routine: {
          select: {
            id: true,
            name: true,
            status: true,
            revision: true,
            authorId: true,
            traineeId: true,
          },
        },
        exercises: {
          orderBy: { position: 'asc' },
          include: {
            exercise: {
              select: {
                id: true,
                name: true,
                instructions: true,
                category: true,
                exerciseType: true,
                videoUrl: true,
                muscles: {
                  select: {
                    role: true,
                    muscle: { select: { id: true, name: true, slug: true } },
                  },
                },
                media: {
                  orderBy: { position: 'asc' },
                  select: {
                    position: true,
                    mediaAsset: {
                      select: {
                        id: true,
                        mimeType: true,
                        byteSize: true,
                      },
                    },
                  },
                },
              },
            },
            plannedSets: {
              orderBy: { position: 'asc' },
            },
          },
        },
        segments: {
          where: { parentId: null },
          orderBy: { position: 'asc' },
          include: {
            children: {
              orderBy: { position: 'asc' },
            },
          },
        },
      },
    });

    if (!workout || workout.routine.traineeId !== userId || workout.routine.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Workout not found.');
    }

    if (workout.routine.authorId !== userId) {
      const linkActive = await this.relationshipsService.hasOpenLink(
        workout.routine.authorId,
        userId,
      );
      if (!linkActive) {
        throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Workout not found.');
      }
    }

    const exerciseIds = workout.exercises.map((we) => we.exerciseId);
    const lastLoadMap = await this.historyService.getLastLoadsForExercises(userId, exerciseIds);

    const exercises = workout.exercises.map((we) => ({
      id: we.id,
      exerciseId: we.exerciseId,
      position: we.position,
      restSeconds: we.restSeconds,
      groupKey: we.groupKey,
      notes: we.notes,
      exercise: {
        id: we.exercise.id,
        name: we.exercise.name,
        instructions: we.exercise.instructions,
        category: we.exercise.category,
        exerciseType: we.exercise.exerciseType,
        videoUrl: we.exercise.videoUrl,
        muscles: we.exercise.muscles.map((m) => ({
          id: m.muscle.id,
          name: m.muscle.name,
          slug: m.muscle.slug,
          role: m.role,
        })),
        media: we.exercise.media.map((em) => ({
          id: em.mediaAsset.id,
          mimeType: em.mediaAsset.mimeType,
          byteSize: em.mediaAsset.byteSize,
          position: em.position,
        })),
      },
      lastLoad: lastLoadMap.get(we.exerciseId) ?? null,
      plannedSets: we.plannedSets.map((ps) => ({
        id: ps.id,
        position: ps.position,
        type: ps.type,
        targetReps: ps.targetReps,
        targetSeconds: ps.targetSeconds,
        targetLoadKg: ps.targetLoadKg !== null ? Number(ps.targetLoadKg) : null,
        restSeconds: ps.restSeconds,
      })),
    }));
    const segments = workout.segments.map((segment) => ({
      id: segment.id,
      position: segment.position,
      role: segment.role,
      repeatCount: segment.repeatCount,
      targetDistanceMeters: segment.targetDistanceMeters,
      targetDurationSeconds: segment.targetDurationSeconds,
      targetPaceSecPerKmMin: segment.targetPaceSecPerKmMin,
      targetPaceSecPerKmMax: segment.targetPaceSecPerKmMax,
      notes: segment.notes,
      children: segment.children.map((child) => ({
        id: child.id,
        position: child.position,
        role: child.role,
        repeatCount: child.repeatCount,
        targetDistanceMeters: child.targetDistanceMeters,
        targetDurationSeconds: child.targetDurationSeconds,
        targetPaceSecPerKmMin: child.targetPaceSecPerKmMin,
        targetPaceSecPerKmMax: child.targetPaceSecPerKmMax,
        notes: child.notes,
        children: [],
      })),
    }));

    return {
      fetchedAt: new Date().toISOString(),
      routineId: workout.routine.id,
      routineName: workout.routine.name,
      routineRevision: workout.routine.revision,
      workout: {
        id: workout.id,
        name: workout.name,
        position: workout.position,
        modality: workout.modality,
        runType: workout.runType,
        scheduledDate: workout.scheduledDate?.toISOString().slice(0, 10) ?? null,
        scheduledWeekday: workout.scheduledWeekday,
        estimatedDurationMinutes: estimateWorkoutDurationMinutes({
          modality: workout.modality,
          exercises,
          segments,
        }),
        exercises,
        segments,
      },
    };
  }

  async submitWorkoutSession(
    userId: string,
    dto: SubmitWorkoutSessionDto,
  ): Promise<{ created: boolean; body: Record<string, unknown> }> {
    const startedAt = new Date(dto.startedAt);
    const finishedAt = new Date(dto.finishedAt);

    if (Number.isNaN(startedAt.getTime()) || Number.isNaN(finishedAt.getTime())) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid session timestamps.',
      );
    }

    this.assertValidSessionWindow(startedAt, finishedAt);

    this.validateSessionStructure(dto);
    const requestHash = this.computeSessionRequestHash(dto, startedAt, finishedAt);

    // 1. Check idempotency if session already exists
    const existing = await this.prisma.workoutSession.findUnique({
      where: { id: dto.id },
      include: {
        ...SESSION_DETAIL_INCLUDE,
        routine: { select: { revision: true } },
      },
    });

    if (existing) {
      return await this.resolveExistingSessionConflictOrReplay(existing, userId, requestHash);
    }

    // 2. Verify workout ownership and active trainer-student link if trainer-authored
    const workout = await this.prisma.workout.findUnique({
      where: { id: dto.workoutId },
      select: {
        id: true,
        routineId: true,
        routine: {
          select: {
            id: true,
            authorId: true,
            traineeId: true,
            revision: true,
          },
        },
      },
    });

    if (!workout) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.WORKOUT_UNAVAILABLE,
        'Workout is no longer available. Keep local session data until resolved.',
      );
    }

    if (workout.routine.traineeId !== userId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Workout not found.');
    }

    if (workout.routine.authorId !== userId) {
      const activeLink = await this.relationshipsService.hasOpenLink(
        workout.routine.authorId,
        userId,
      );
      if (!activeLink) {
        throw new AppException(
          HttpStatus.FORBIDDEN,
          ErrorCode.LINK_REVOKED,
          'Trainer-student link has ended. Keep local session data until resolved.',
        );
      }
    }

    // 3. Validate referenced exercises exist and are visible to trainee or routine author
    const referencedExerciseIds = Array.from(new Set(dto.exercises.map((e) => e.exerciseId)));
    const allowedExercises = await this.prisma.exercise.findMany({
      where: {
        id: { in: referencedExerciseIds },
        status: 'ACTIVE',
        OR: [{ ownerId: null }, { ownerId: userId }, { ownerId: workout.routine.authorId }],
      },
      select: { id: true },
    });

    if (allowedExercises.length !== referencedExerciseIds.length) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'One or more referenced exercises are unavailable.',
      );
    }

    // Validate optional plannedSetIds if provided
    const plannedSetIds = dto.exercises
      .flatMap((e) => e.sets.map((s) => s.plannedSetId))
      .filter((id): id is string => Boolean(id));
    const validPlannedSetIds = new Set<string>();
    const plannedTargetsById = new Map<
      string,
      { targetReps: number | null; targetLoadKg: number | null }
    >();
    if (plannedSetIds.length > 0) {
      const foundPlanned = await this.prisma.plannedSet.findMany({
        where: { id: { in: plannedSetIds } },
        select: {
          id: true,
          targetReps: true,
          targetLoadKg: true,
          workoutExercise: { select: { workoutId: true } },
        },
      });
      for (const p of foundPlanned) {
        validPlannedSetIds.add(p.id);
        if (p.workoutExercise.workoutId === workout.id) {
          plannedTargetsById.set(p.id, {
            targetReps: p.targetReps,
            targetLoadKg: p.targetLoadKg !== null ? Number(p.targetLoadKg) : null,
          });
        }
      }
    }

    // 4. Transactional insert with concurrency-safe P2002 fallback
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        await tx.workoutSession.create({
          data: {
            id: dto.id,
            traineeId: userId,
            routineId: workout.routine.id,
            workoutId: workout.id,
            routineRevision: dto.routineRevision,
            workoutNameSnapshot: dto.workoutNameSnapshot.trim(),
            startedAt,
            finishedAt,
            status: 'COMPLETED',
            feedback: dto.feedback?.trim() || null,
            effortRating: dto.effortRating ?? null,
            avgHeartRate: dto.avgHeartRate ?? null,
            maxHeartRate: dto.maxHeartRate ?? null,
            calories: dto.calories ?? null,
            source: dto.source ?? WorkoutSessionSource.PHONE,
            requestHash,
          },
        });

        for (const ex of dto.exercises) {
          await tx.sessionExercise.create({
            data: {
              id: ex.id,
              sessionId: dto.id,
              exerciseId: ex.exerciseId,
              exerciseNameSnapshot: ex.nameSnapshot.trim(),
              position: ex.position,
            },
          });

          await tx.sessionSet.createMany({
            data: ex.sets.map((s) => {
              const snapshot =
                s.plannedSetId && plannedTargetsById.has(s.plannedSetId)
                  ? plannedTargetsById.get(s.plannedSetId)!
                  : null;
              return {
                id: s.id,
                sessionExerciseId: ex.id,
                plannedSetId:
                  s.plannedSetId && validPlannedSetIds.has(s.plannedSetId) ? s.plannedSetId : null,
                plannedTargetReps: snapshot?.targetReps ?? null,
                plannedTargetLoadKg: snapshot?.targetLoadKg ?? null,
                position: s.position,
                type: s.type,
                reps: s.reps ?? null,
                loadKg: s.loadKg ?? null,
                durationSeconds: s.durationSeconds ?? null,
                notes: s.notes?.trim() || null,
                completedAt: s.completedAt ? new Date(s.completedAt) : finishedAt,
              };
            }),
          });
        }

        return tx.workoutSession.findUniqueOrThrow({
          where: { id: dto.id },
          include: SESSION_DETAIL_INCLUDE,
        });
      });

      if (workout.routine.authorId !== userId) {
        await this.notificationsService.enqueue(
          workout.routine.authorId,
          NotificationType.WORKOUT_SESSION_COMPLETED,
          {
            senderId: userId,
            sessionId: saved.id,
            traineeId: userId,
            workoutName: saved.workoutNameSnapshot,
            title: `${(await this.prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? 'Seu aluno'} terminou ${saved.workoutNameSnapshot}`,
            message: [saved.effortRating ? `Esforço ${saved.effortRating}.` : '', saved.feedback].filter(Boolean).join(' '),
          },
          `strength-completed:${saved.id}`,
        );
      }

      const replies = await this.loadPersonalReplies([saved.id]);
      return {
        created: true,
        body: {
          ...this.serializeSession(saved, replies.get(saved.id) ?? null),
          planUpdateAvailable: workout.routine.revision !== dto.routineRevision,
          currentRoutineRevision: workout.routine.revision,
        },
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.prisma.workoutSession.findUnique({
          where: { id: dto.id },
          include: {
            ...SESSION_DETAIL_INCLUDE,
            routine: { select: { revision: true } },
          },
        });
        if (raced) {
          return await this.resolveExistingSessionConflictOrReplay(raced, userId, requestHash);
        }
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.IDEMPOTENCY_CONFLICT,
          'Duplicate session or item identifier conflict.',
        );
      }
      throw error;
    }
  }

  async listOwnSessions(userId: string, query: CursorPaginationQueryDto) {
    return this.listSessionsForTrainee(userId, query);
  }

  async getOwnSessionsSummary(userId: string) {
    const [strength, running, first] = await Promise.all([
      this.prisma.workoutSession.count({
        where: { traineeId: userId, modality: 'STRENGTH' },
      }),
      this.prisma.workoutSession.count({
        where: { traineeId: userId, modality: 'RUNNING' },
      }),
      this.prisma.workoutSession.findFirst({
        where: { traineeId: userId },
        orderBy: [{ finishedAt: 'asc' }, { id: 'asc' }],
        select: { finishedAt: true },
      }),
    ]);

    return {
      strength,
      running,
      since: first ? first.finishedAt.toISOString() : null,
    };
  }

  async getOwnSessionById(userId: string, sessionId: string) {
    const session = await this.prisma.workoutSession.findFirst({
      where: {
        id: sessionId,
        traineeId: userId,
      },
      include: SESSION_DETAIL_INCLUDE,
    });

    if (!session) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Workout session not found.',
      );
    }

    const replies = await this.loadPersonalReplies([session.id]);
    return this.serializeSession(session, replies.get(session.id) ?? null);
  }

  async patchOwnSession(userId: string, sessionId: string, dto: PatchWorkoutSessionDto) {
    if (
      dto.startedAt === undefined &&
      dto.finishedAt === undefined &&
      dto.feedback === undefined &&
      dto.effortRating === undefined &&
      dto.avgHeartRate === undefined &&
      dto.maxHeartRate === undefined &&
      dto.calories === undefined
    ) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'At least one updatable field is required.',
      );
    }

    const session = await this.prisma.workoutSession.findFirst({
      where: {
        id: sessionId,
        traineeId: userId,
      },
      include: SESSION_DETAIL_INCLUDE,
    });

    if (!session) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Workout session not found.',
      );
    }

    const editDeadline = new Date(
      session.createdAt.getTime() + this.editWindowDays * 24 * 60 * 60 * 1000,
    );
    if (Date.now() > editDeadline.getTime()) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.VALIDATION_ERROR,
        `Session can only be edited within ${this.editWindowDays} days of creation.`,
      );
    }

    const startedAt = dto.startedAt ? new Date(dto.startedAt) : session.startedAt;
    const finishedAt = dto.finishedAt ? new Date(dto.finishedAt) : session.finishedAt;

    if (Number.isNaN(startedAt.getTime()) || Number.isNaN(finishedAt.getTime())) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid session timestamps.',
      );
    }

    this.assertValidSessionWindow(startedAt, finishedAt);

    const updated = await this.prisma.workoutSession.update({
      where: { id: session.id },
      data: {
        startedAt,
        finishedAt,
        ...(dto.feedback !== undefined ? { feedback: dto.feedback?.trim() || null } : {}),
        ...(dto.effortRating !== undefined ? { effortRating: dto.effortRating } : {}),
        ...(dto.avgHeartRate !== undefined ? { avgHeartRate: dto.avgHeartRate } : {}),
        ...(dto.maxHeartRate !== undefined ? { maxHeartRate: dto.maxHeartRate } : {}),
        ...(dto.calories !== undefined ? { calories: dto.calories } : {}),
        editedAt: new Date(),
      },
      include: SESSION_DETAIL_INCLUDE,
    });

    const replies = await this.loadPersonalReplies([updated.id]);
    return this.serializeSession(updated, replies.get(updated.id) ?? null);
  }

  async listStudentSessions(trainerId: string, studentId: string, query: CursorPaginationQueryDto) {
    await this.relationshipsService.assertOpenLink(trainerId, studentId);
    return this.listSessionsForTrainee(studentId, query);
  }

  private assertValidSessionWindow(startedAt: Date, finishedAt: Date): void {
    if (finishedAt < startedAt) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'finishedAt must be greater than or equal to startedAt.',
      );
    }

    const maxMs = this.maxDurationHours * 60 * 60 * 1000;
    if (finishedAt.getTime() - startedAt.getTime() > maxMs) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        `Session duration cannot exceed ${this.maxDurationHours} hours.`,
      );
    }
  }

  private async listSessionsForTrainee(traineeId: string, query: CursorPaginationQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<SessionCursor>(query.cursor) : null;

    const rows = await this.prisma.workoutSession.findMany({
      where: {
        traineeId,
        ...(decoded
          ? {
              OR: [
                { startedAt: { lt: new Date(decoded.startedAt) } },
                { startedAt: new Date(decoded.startedAt), id: { lt: decoded.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: SESSION_DETAIL_INCLUDE,
    });

    const replies = await this.loadPersonalReplies(rows.map((s) => s.id));
    return buildPaginatedResponse(
      rows.map((s) => this.serializeSession(s, replies.get(s.id) ?? null)),
      limit,
      (last) => ({ startedAt: last.startedAt, id: last.id }),
    );
  }

  private async resolveExistingSessionConflictOrReplay(
    existing: SessionWithDetails & { routine: { revision: number } | null },
    userId: string,
    requestHash: string,
  ): Promise<{ created: boolean; body: Record<string, unknown> }> {
    if (existing.traineeId !== userId || existing.requestHash !== requestHash) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.IDEMPOTENCY_CONFLICT,
        'Session ID conflicts with an existing payload.',
      );
    }

    const replies = await this.loadPersonalReplies([existing.id]);
    return {
      created: false,
      body: {
        ...this.serializeSession(existing, replies.get(existing.id) ?? null),
        planUpdateAvailable:
          existing.routine !== null && existing.routineRevision !== existing.routine.revision,
        currentRoutineRevision: existing.routine?.revision ?? null,
      },
    };
  }

  private validateSessionStructure(dto: SubmitWorkoutSessionDto): void {
    const exIds = new Set<string>();
    const exPositions = new Set<number>();
    const setIds = new Set<string>();

    for (const ex of dto.exercises) {
      if (exIds.has(ex.id)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Duplicate session exercise ID.',
        );
      }
      exIds.add(ex.id);

      if (exPositions.has(ex.position)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Duplicate session exercise position.',
        );
      }
      exPositions.add(ex.position);

      const setPositions = new Set<number>();
      for (const s of ex.sets) {
        if (setIds.has(s.id)) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'Duplicate session set ID.',
          );
        }
        setIds.add(s.id);

        if (setPositions.has(s.position)) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'Duplicate set position within exercise.',
          );
        }
        setPositions.add(s.position);
      }
    }
  }

  private computeSessionRequestHash(
    dto: SubmitWorkoutSessionDto,
    startedAt: Date,
    finishedAt: Date,
  ): string {
    return hashCanonicalPayload({
      id: dto.id,
      workoutId: dto.workoutId,
      routineRevision: dto.routineRevision,
      workoutNameSnapshot: dto.workoutNameSnapshot.trim(),
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      feedback: dto.feedback?.trim() || null,
      ...(dto.effortRating != null ? { effortRating: dto.effortRating } : {}),
      avgHeartRate: dto.avgHeartRate ?? null,
      maxHeartRate: dto.maxHeartRate ?? null,
      calories: dto.calories ?? null,
      source: dto.source ?? WorkoutSessionSource.PHONE,
      exercises: dto.exercises
        .slice()
        .sort((a, b) => a.position - b.position)
        .map((ex) => ({
          id: ex.id,
          exerciseId: ex.exerciseId,
          nameSnapshot: ex.nameSnapshot.trim(),
          position: ex.position,
          sets: ex.sets
            .slice()
            .sort((a, b) => a.position - b.position)
            .map((s) => ({
              id: s.id,
              plannedSetId: s.plannedSetId ?? null,
              position: s.position,
              type: s.type,
              reps: s.reps ?? null,
              loadKg: s.loadKg !== undefined && s.loadKg !== null ? Number(s.loadKg.toFixed(2)) : null,
              durationSeconds: s.durationSeconds ?? null,
              notes: s.notes?.trim() || null,
              completedAt: s.completedAt ? new Date(s.completedAt).toISOString() : null,
            })),
        })),
    });
  }

  /** Latest non-deleted message from the thread trainer linked to each session. */
  private async loadPersonalReplies(
    sessionIds: string[],
  ): Promise<Map<string, PersonalReplyView>> {
    const map = new Map<string, PersonalReplyView>();
    if (sessionIds.length === 0) {
      return map;
    }

    const rows = await this.prisma.chatMessage.findMany({
      where: {
        workoutSessionId: { in: sessionIds },
        deletedAt: null,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        workoutSessionId: true,
        body: true,
        senderId: true,
        createdAt: true,
        thread: { select: { trainerId: true } },
      },
    });

    for (const row of rows) {
      if (!row.workoutSessionId || map.has(row.workoutSessionId)) continue;
      if (row.senderId !== row.thread.trainerId) continue;
      map.set(row.workoutSessionId, {
        body: row.body,
        senderId: row.senderId,
        createdAt: row.createdAt.toISOString(),
      });
    }

    return map;
  }

  private serializeSession(session: SessionWithDetails, personalReply: PersonalReplyView = null) {
    return {
      id: session.id,
      traineeId: session.traineeId,
      routineId: session.routineId,
      workoutId: session.workoutId,
      routineRevision: session.routineRevision,
      workoutNameSnapshot: session.workoutNameSnapshot,
      startedAt: session.startedAt.toISOString(),
      finishedAt: session.finishedAt.toISOString(),
      status: session.status,
      feedback: session.feedback,
      effortRating: session.effortRating,
      avgHeartRate: session.avgHeartRate,
      maxHeartRate: session.maxHeartRate,
      calories: session.calories,
      source: session.source,
      personalReply,
      editedAt: session.editedAt ? session.editedAt.toISOString() : null,
      createdAt: session.createdAt.toISOString(),
      exercises: session.exercises.map((ex) => ({
        id: ex.id,
        exerciseId: ex.exerciseId,
        nameSnapshot: ex.exerciseNameSnapshot,
        position: ex.position,
        sets: ex.sets.map((s) => ({
          id: s.id,
          plannedSetId: s.plannedSetId,
          position: s.position,
          type: s.type,
          reps: s.reps,
          loadKg: s.loadKg !== null ? Number(s.loadKg) : null,
          durationSeconds: s.durationSeconds,
          notes: s.notes,
          completedAt: s.completedAt ? s.completedAt.toISOString() : null,
          target:
            s.plannedTargetReps !== null || s.plannedTargetLoadKg !== null
              ? {
                  reps: s.plannedTargetReps,
                  loadKg: s.plannedTargetLoadKg !== null ? Number(s.plannedTargetLoadKg) : null,
                }
              : null,
        })),
      })),
    };
  }
}
