import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import type { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import { PrismaService } from '../database/prisma.service';
import { ExercisesService } from '../exercises/exercises.service';
import { RelationshipsService } from '../relationships/relationships.service';
import type { CreateRoutineDto, ReplaceRoutineDto, WorkoutInputDto } from './dto/routines.dto';

interface RoutineCursor {
  createdAt: string;
  id: string;
}

const ROUTINE_DETAIL_INCLUDE = {
  workouts: {
    orderBy: { position: 'asc' as const },
    include: {
      exercises: {
        orderBy: { position: 'asc' as const },
        include: {
          exercise: {
            select: {
              id: true,
              name: true,
              category: true,
              exerciseType: true,
              instructions: true,
            },
          },
          plannedSets: {
            orderBy: { position: 'asc' as const },
          },
        },
      },
    },
  },
} satisfies Prisma.RoutineInclude;

type RoutineWithDetails = Prisma.RoutineGetPayload<{ include: typeof ROUTINE_DETAIL_INCLUDE }>;

@Injectable()
export class RoutinesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
    private readonly exercisesService: ExercisesService,
  ) {}

  async listOwnRoutines(userId: string, query: CursorPaginationQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<RoutineCursor>(query.cursor) : null;

    const rows = await this.prisma.routine.findMany({
      where: {
        traineeId: userId,
        OR: [
          { authorId: userId },
          {
            author: {
              trainerLinks: {
                some: {
                  studentId: userId,
                  status: 'ACTIVE',
                },
              },
            },
          },
        ],
        ...(decoded
          ? {
              AND: [
                {
                  OR: [
                    { createdAt: { lt: new Date(decoded.createdAt) } },
                    { createdAt: new Date(decoded.createdAt), id: { lt: decoded.id } },
                  ],
                },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        authorId: true,
        traineeId: true,
        name: true,
        status: true,
        revision: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return buildPaginatedResponse(
      rows.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      limit,
      (last) => ({ createdAt: last.createdAt, id: last.id }),
    );
  }

  async listStudentRoutines(trainerId: string, studentId: string, query: CursorPaginationQueryDto) {
    await this.relationshipsService.assertActiveLink(trainerId, studentId);

    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<RoutineCursor>(query.cursor) : null;

    const rows = await this.prisma.routine.findMany({
      where: {
        authorId: trainerId,
        traineeId: studentId,
        ...(decoded
          ? {
              OR: [
                { createdAt: { lt: new Date(decoded.createdAt) } },
                { createdAt: new Date(decoded.createdAt), id: { lt: decoded.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        authorId: true,
        traineeId: true,
        name: true,
        status: true,
        revision: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return buildPaginatedResponse(
      rows.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      limit,
      (last) => ({ createdAt: last.createdAt, id: last.id }),
    );
  }

  async createRoutine(authorId: string, traineeId: string, dto: CreateRoutineDto) {
    if (authorId !== traineeId) {
      await this.relationshipsService.assertActiveLink(authorId, traineeId);
    }

    const workouts = dto.workouts ?? [];
    this.validateWorkoutTree(workouts);
    await this.assertReferencedExercisesVisible(authorId, workouts);

    const created = await this.prisma.$transaction(async (tx) => {
      const routine = await tx.routine.create({
        data: {
          authorId,
          traineeId,
          name: dto.name.trim(),
          status: 'DRAFT',
          revision: 1,
        },
      });

      await this.insertWorkoutsGraph(tx, routine.id, workouts);

      return tx.routine.findUniqueOrThrow({
        where: { id: routine.id },
        include: ROUTINE_DETAIL_INCLUDE,
      });
    });

    return this.serializeRoutine(created);
  }

  async getRoutineById(requesterId: string, routineId: string) {
    const routine = await this.prisma.routine.findUnique({
      where: { id: routineId },
      include: ROUTINE_DETAIL_INCLUDE,
    });

    if (!routine) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    const authorized = await this.canReadRoutine(requesterId, routine.authorId, routine.traineeId);
    if (!authorized) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    return this.serializeRoutine(routine);
  }

  async replaceRoutine(authorId: string, routineId: string, dto: ReplaceRoutineDto) {
    const existing = await this.prisma.routine.findUnique({
      where: { id: routineId },
      select: {
        id: true,
        authorId: true,
        traineeId: true,
        workouts: {
          orderBy: { position: 'asc' },
          select: { id: true, position: true },
        },
      },
    });

    if (!existing) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    if (existing.authorId !== authorId) {
      if (existing.traineeId === authorId) {
        const linkActive = await this.relationshipsService.hasActiveLink(
          existing.authorId,
          existing.traineeId,
        );
        if (!linkActive) {
          throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
        }
        throw new AppException(
          HttpStatus.FORBIDDEN,
          ErrorCode.FORBIDDEN,
          'Only the routine author can modify this plan.',
        );
      }
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    if (existing.traineeId !== existing.authorId) {
      await this.relationshipsService.assertActiveLink(existing.authorId, existing.traineeId);
    }

    this.validateWorkoutTree(dto.workouts);
    await this.assertReferencedExercisesVisible(authorId, dto.workouts);

    const existingWorkoutIds = new Set(existing.workouts.map((w) => w.id));
    const existingByPosition = new Map(existing.workouts.map((w) => [w.position, w.id]));

    const updated = await this.prisma.$transaction(async (tx) => {
      // Atomic optimistic concurrency check on revision
      const bumped = await tx.routine.updateMany({
        where: {
          id: routineId,
          revision: dto.baseRevision,
        },
        data: {
          name: dto.name.trim(),
          revision: { increment: 1 },
        },
      });

      if (bumped.count !== 1) {
        const latest = await tx.routine.findUnique({
          where: { id: routineId },
          select: { revision: true },
        });
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.ROUTINE_REVISION_CONFLICT,
          'A rotina foi alterada.',
          { currentRevision: latest?.revision ?? null },
        );
      }

      // Remove previous workouts cleanly (sessions keep snapshots and nullable workoutId via ON DELETE SET NULL)
      await tx.workout.deleteMany({ where: { routineId } });

      // Preserve existing workout IDs when explicitly supplied or matching slot position
      const claimedIds = new Set<string>();
      const normalizedWorkouts = dto.workouts.map((w) => {
        let resolvedId: string | undefined;
        if (w.id && existingWorkoutIds.has(w.id) && !claimedIds.has(w.id)) {
          resolvedId = w.id;
        } else {
          const positionalId = existingByPosition.get(w.position);
          if (positionalId && !claimedIds.has(positionalId)) {
            resolvedId = positionalId;
          }
        }
        if (resolvedId) {
          claimedIds.add(resolvedId);
        }
        return {
          ...w,
          resolvedId: resolvedId ?? randomUUID(),
        };
      });

      await this.insertWorkoutsGraph(tx, routineId, normalizedWorkouts);

      return tx.routine.findUniqueOrThrow({
        where: { id: routineId },
        include: ROUTINE_DETAIL_INCLUDE,
      });
    });

    return this.serializeRoutine(updated);
  }

  async activateRoutine(authorId: string, routineId: string) {
    const routine = await this.prisma.routine.findUnique({
      where: { id: routineId },
      select: { id: true, authorId: true, traineeId: true },
    });

    if (!routine) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    if (routine.authorId !== authorId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    if (routine.traineeId !== routine.authorId) {
      await this.relationshipsService.assertActiveLink(routine.authorId, routine.traineeId);
    }

    const updated = await this.prisma.routine.update({
      where: { id: routineId },
      data: { status: 'ACTIVE' },
      select: {
        id: true,
        status: true,
        revision: true,
        updatedAt: true,
      },
    });

    return {
      ...updated,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async assertAuthorAccess(authorId: string, routineId: string) {
    const routine = await this.prisma.routine.findUnique({
      where: { id: routineId },
      select: { id: true, authorId: true, traineeId: true },
    });

    if (!routine || routine.authorId !== authorId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    if (routine.traineeId !== routine.authorId) {
      await this.relationshipsService.assertActiveLink(routine.authorId, routine.traineeId);
    }

    return routine;
  }

  private async canReadRoutine(
    requesterId: string,
    authorId: string,
    traineeId: string,
  ): Promise<boolean> {
    if (authorId === requesterId && traineeId === requesterId) {
      return true;
    }
    if (authorId === requesterId || traineeId === requesterId) {
      return this.relationshipsService.hasActiveLink(authorId, traineeId);
    }
    return false;
  }

  private validateWorkoutTree(workouts: WorkoutInputDto[]): void {
    const workoutPositions = new Set<number>();
    for (const workout of workouts) {
      if (workoutPositions.has(workout.position)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Duplicate workout position in routine.',
        );
      }
      workoutPositions.add(workout.position);

      const exercisePositions = new Set<number>();
      for (const ex of workout.exercises) {
        if (exercisePositions.has(ex.position)) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'Duplicate exercise position in workout.',
          );
        }
        exercisePositions.add(ex.position);

        const setPositions = new Set<number>();
        for (const set of ex.plannedSets) {
          if (setPositions.has(set.position)) {
            throw new AppException(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              'Duplicate planned set position in exercise.',
            );
          }
          setPositions.add(set.position);
        }
      }
    }
  }

  private async assertReferencedExercisesVisible(
    authorId: string,
    workouts: WorkoutInputDto[],
  ): Promise<void> {
    const exerciseIds: string[] = [];
    for (const workout of workouts) {
      for (const ex of workout.exercises) {
        exerciseIds.push(ex.exerciseId);
      }
    }
    await this.exercisesService.assertExercisesVisibleToUser(authorId, exerciseIds);
  }

  private async insertWorkoutsGraph(
    tx: Prisma.TransactionClient,
    routineId: string,
    workouts: Array<WorkoutInputDto & { resolvedId?: string }>,
  ): Promise<void> {
    for (const workout of workouts) {
      const createdWorkout = await tx.workout.create({
        data: {
          id: workout.resolvedId ?? workout.id ?? randomUUID(),
          routineId,
          name: workout.name.trim(),
          position: workout.position,
        },
      });

      for (const ex of workout.exercises) {
        const createdWe = await tx.workoutExercise.create({
          data: {
            workoutId: createdWorkout.id,
            exerciseId: ex.exerciseId,
            position: ex.position,
            restSeconds: ex.restSeconds ?? null,
            notes: ex.notes?.trim() || null,
          },
        });

        if (ex.plannedSets.length > 0) {
          await tx.plannedSet.createMany({
            data: ex.plannedSets.map((set) => ({
              workoutExerciseId: createdWe.id,
              position: set.position,
              type: set.type,
              targetReps: set.targetReps ?? null,
              targetSeconds: set.targetSeconds ?? null,
              targetLoadKg: set.targetLoadKg ?? null,
            })),
          });
        }
      }
    }
  }

  private serializeRoutine(routine: RoutineWithDetails) {
    return {
      id: routine.id,
      authorId: routine.authorId,
      traineeId: routine.traineeId,
      name: routine.name,
      status: routine.status,
      revision: routine.revision,
      createdAt: routine.createdAt.toISOString(),
      updatedAt: routine.updatedAt.toISOString(),
      workouts: routine.workouts.map((w) => ({
        id: w.id,
        name: w.name,
        position: w.position,
        exercises: w.exercises.map((we) => ({
          id: we.id,
          exerciseId: we.exerciseId,
          position: we.position,
          restSeconds: we.restSeconds,
          notes: we.notes,
          exercise: we.exercise,
          plannedSets: we.plannedSets.map((ps) => ({
            id: ps.id,
            position: ps.position,
            type: ps.type,
            targetReps: ps.targetReps,
            targetSeconds: ps.targetSeconds,
            targetLoadKg: ps.targetLoadKg !== null ? Number(ps.targetLoadKg) : null,
          })),
        })),
      })),
    };
  }
}
