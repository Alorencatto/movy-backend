import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import type { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import { PrismaService } from '../database/prisma.service';
import { ExercisesService } from '../exercises/exercises.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/push.types';
import { RelationshipsService } from '../relationships/relationships.service';
import type {
  ApplyRoutineTemplateDto,
  CopyRoutineDto,
  CreateRoutineDto,
  PlannedSetInputDto,
  ReplaceRoutineDto,
  WorkoutExerciseInputDto,
  WorkoutInputDto,
} from './dto/routines.dto';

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
              videoUrl: true,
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

const ROUTINE_SUMMARY_SELECT = {
  id: true,
  authorId: true,
  traineeId: true,
  name: true,
  status: true,
  kind: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.RoutineSelect;

@Injectable()
export class RoutinesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
    private readonly exercisesService: ExercisesService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async listOwnRoutines(userId: string, query: CursorPaginationQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<RoutineCursor>(query.cursor) : null;

    const rows = await this.prisma.routine.findMany({
      where: {
        traineeId: userId,
        kind: 'ASSIGNED',
        AND: [
          {
            OR: [
              // Own routines (solo or authored for self): author can see DRAFT/ACTIVE/ARCHIVED
              { authorId: userId },
              // Routines assigned by a trainer: trainee only sees ACTIVE
              {
                authorId: { not: userId },
                status: 'ACTIVE',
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
          },
          ...(decoded
            ? [
                {
                  OR: [
                    { createdAt: { lt: new Date(decoded.createdAt) } },
                    { createdAt: new Date(decoded.createdAt), id: { lt: decoded.id } },
                  ],
                },
              ]
            : []),
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: ROUTINE_SUMMARY_SELECT,
    });

    return buildPaginatedResponse(
      rows.map((r) => this.serializeRoutineSummary(r)),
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
        kind: 'ASSIGNED',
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
      select: ROUTINE_SUMMARY_SELECT,
    });

    return buildPaginatedResponse(
      rows.map((r) => this.serializeRoutineSummary(r)),
      limit,
      (last) => ({ createdAt: last.createdAt, id: last.id }),
    );
  }

  async listTemplates(authorId: string, query: CursorPaginationQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<RoutineCursor>(query.cursor) : null;

    const rows = await this.prisma.routine.findMany({
      where: {
        authorId,
        kind: 'TEMPLATE',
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
      select: ROUTINE_SUMMARY_SELECT,
    });

    return buildPaginatedResponse(
      rows.map((r) => this.serializeRoutineSummary(r)),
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
          kind: 'ASSIGNED',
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

    if (routine.kind === 'TEMPLATE') {
      if (routine.authorId !== requesterId) {
        throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
      }
      return this.serializeRoutine(routine);
    }

    const authorized = await this.canReadRoutine(requesterId, routine.authorId, routine.traineeId);
    if (!authorized) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    // Trainee (non-author) must not read unfinished drafts
    if (routine.authorId !== requesterId && routine.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    return this.serializeRoutine(routine);
  }

  async copyRoutine(authorId: string, routineId: string, dto: CopyRoutineDto) {
    const source = await this.loadRoutineGraphForAuthor(authorId, routineId);

    if (dto.asTemplate && dto.targetTraineeId) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'asTemplate and targetTraineeId cannot be combined.',
      );
    }

    let targetTraineeId = source.traineeId;
    let kind: 'ASSIGNED' | 'TEMPLATE' = 'ASSIGNED';
    let status: 'DRAFT' | 'ACTIVE' = 'DRAFT';

    if (dto.asTemplate) {
      targetTraineeId = authorId;
      kind = 'TEMPLATE';
      status = 'DRAFT';
    } else if (dto.targetTraineeId) {
      await this.relationshipsService.assertActiveLink(authorId, dto.targetTraineeId);
      targetTraineeId = dto.targetTraineeId;
    } else if (source.kind === 'TEMPLATE') {
      // Copying a template onto itself as assigned draft for the author
      targetTraineeId = authorId;
    } else if (source.traineeId !== authorId) {
      await this.relationshipsService.assertActiveLink(authorId, source.traineeId);
    }

    const name =
      dto.name?.trim() ||
      (kind === 'TEMPLATE' ? `${source.name} (modelo)` : `${source.name} (cópia)`);

    const created = await this.prisma.$transaction(async (tx) => {
      const routine = await tx.routine.create({
        data: {
          authorId,
          traineeId: targetTraineeId,
          name,
          status,
          kind,
          revision: 1,
        },
      });

      await this.cloneWorkoutsGraph(tx, routine.id, source.workouts);

      return tx.routine.findUniqueOrThrow({
        where: { id: routine.id },
        include: ROUTINE_DETAIL_INCLUDE,
      });
    });

    return this.serializeRoutine(created);
  }

  async applyTemplate(authorId: string, templateId: string, dto: ApplyRoutineTemplateDto) {
    const template = await this.loadRoutineGraphForAuthor(authorId, templateId);
    if (template.kind !== 'TEMPLATE') {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Only TEMPLATE routines can be applied.',
      );
    }

    await this.relationshipsService.assertActiveLink(authorId, dto.traineeId);

    const created = await this.prisma.$transaction(async (tx) => {
      const routine = await tx.routine.create({
        data: {
          authorId,
          traineeId: dto.traineeId,
          name: dto.name?.trim() || template.name,
          status: 'DRAFT',
          kind: 'ASSIGNED',
          revision: 1,
        },
      });

      await this.cloneWorkoutsGraph(tx, routine.id, template.workouts);

      return tx.routine.findUniqueOrThrow({
        where: { id: routine.id },
        include: ROUTINE_DETAIL_INCLUDE,
      });
    });

    return this.serializeRoutine(created);
  }

  async replaceRoutine(authorId: string, routineId: string, dto: ReplaceRoutineDto) {
    const existing = await this.prisma.routine.findUnique({
      where: { id: routineId },
      select: {
        id: true,
        authorId: true,
        traineeId: true,
        kind: true,
        workouts: {
          select: {
            id: true,
            position: true,
            exercises: {
              select: {
                id: true,
                position: true,
                plannedSets: {
                  select: { id: true, position: true },
                },
              },
            },
          },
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

    if (existing.kind === 'ASSIGNED' && existing.traineeId !== existing.authorId) {
      await this.relationshipsService.assertActiveLink(existing.authorId, existing.traineeId);
    }

    this.validateWorkoutTree(dto.workouts);
    await this.assertReferencedExercisesVisible(authorId, dto.workouts);

    const updated = await this.prisma.$transaction(async (tx) => {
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

      await this.upsertWorkoutsGraph(tx, routineId, existing.workouts, dto.workouts);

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
      select: { id: true, authorId: true, traineeId: true, kind: true },
    });

    if (!routine) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    if (routine.authorId !== authorId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    if (routine.kind === 'TEMPLATE') {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'TEMPLATE routines cannot be activated. Apply the template to a student first.',
      );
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
        kind: true,
        revision: true,
        name: true,
        traineeId: true,
        updatedAt: true,
      },
    });

    if (updated.traineeId !== authorId) {
      await this.notificationsService.enqueue(
        updated.traineeId,
        NotificationType.ROUTINE_ASSIGNED_OR_ACTIVATED,
        {
          routineId: updated.id,
          message: `Seu plano "${updated.name}" está disponível.`,
        },
      );
    }

    return {
      id: updated.id,
      status: updated.status,
      kind: updated.kind,
      revision: updated.revision,
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  async assertAuthorAccess(authorId: string, routineId: string) {
    const routine = await this.prisma.routine.findUnique({
      where: { id: routineId },
      select: { id: true, authorId: true, traineeId: true, kind: true },
    });

    if (!routine || routine.authorId !== authorId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    if (routine.kind === 'ASSIGNED' && routine.traineeId !== routine.authorId) {
      await this.relationshipsService.assertActiveLink(routine.authorId, routine.traineeId);
    }

    return routine;
  }

  private async loadRoutineGraphForAuthor(authorId: string, routineId: string) {
    const routine = await this.prisma.routine.findUnique({
      where: { id: routineId },
      include: ROUTINE_DETAIL_INCLUDE,
    });

    if (!routine || routine.authorId !== authorId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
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
    const workoutIds = new Set<string>();
    for (const workout of workouts) {
      if (workoutPositions.has(workout.position)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Duplicate workout position in routine.',
        );
      }
      workoutPositions.add(workout.position);

      if (workout.id) {
        if (workoutIds.has(workout.id)) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'Duplicate workout id in routine payload.',
          );
        }
        workoutIds.add(workout.id);
      }

      const exercisePositions = new Set<number>();
      const exerciseIds = new Set<string>();
      for (const ex of workout.exercises) {
        if (exercisePositions.has(ex.position)) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'Duplicate exercise position in workout.',
          );
        }
        exercisePositions.add(ex.position);

        if (ex.id) {
          if (exerciseIds.has(ex.id)) {
            throw new AppException(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              'Duplicate workout-exercise id in workout payload.',
            );
          }
          exerciseIds.add(ex.id);
        }

        const setPositions = new Set<number>();
        const setIds = new Set<string>();
        for (const set of ex.plannedSets) {
          if (setPositions.has(set.position)) {
            throw new AppException(
              HttpStatus.BAD_REQUEST,
              ErrorCode.VALIDATION_ERROR,
              'Duplicate planned set position in exercise.',
            );
          }
          setPositions.add(set.position);

          if (set.id) {
            if (setIds.has(set.id)) {
              throw new AppException(
                HttpStatus.BAD_REQUEST,
                ErrorCode.VALIDATION_ERROR,
                'Duplicate planned set id in exercise payload.',
              );
            }
            setIds.add(set.id);
          }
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
    workouts: WorkoutInputDto[],
  ): Promise<void> {
    for (const workout of workouts) {
      await this.createWorkoutNode(tx, routineId, workout, workout.id ?? randomUUID());
    }
  }

  private async cloneWorkoutsGraph(
    tx: Prisma.TransactionClient,
    routineId: string,
    workouts: RoutineWithDetails['workouts'],
  ): Promise<void> {
    for (const workout of workouts) {
      const createdWorkout = await tx.workout.create({
        data: {
          id: randomUUID(),
          routineId,
          name: workout.name,
          position: workout.position,
        },
      });

      for (const ex of workout.exercises) {
        const createdWe = await tx.workoutExercise.create({
          data: {
            id: randomUUID(),
            workoutId: createdWorkout.id,
            exerciseId: ex.exerciseId,
            position: ex.position,
            restSeconds: ex.restSeconds,
            notes: ex.notes,
          },
        });

        if (ex.plannedSets.length > 0) {
          await tx.plannedSet.createMany({
            data: ex.plannedSets.map((set) => ({
              id: randomUUID(),
              workoutExerciseId: createdWe.id,
              position: set.position,
              type: set.type,
              targetReps: set.targetReps,
              targetSeconds: set.targetSeconds,
              targetLoadKg: set.targetLoadKg,
            })),
          });
        }
      }
    }
  }

  private async upsertWorkoutsGraph(
    tx: Prisma.TransactionClient,
    routineId: string,
    existingWorkouts: Array<{
      id: string;
      position: number;
      exercises: Array<{
        id: string;
        position: number;
        plannedSets: Array<{ id: string; position: number }>;
      }>;
    }>,
    workouts: WorkoutInputDto[],
  ): Promise<void> {
    const existingById = new Map(existingWorkouts.map((w) => [w.id, w]));
    const existingByPosition = new Map(existingWorkouts.map((w) => [w.position, w]));
    const claimedIds = new Set<string>();
    const keepWorkoutIds = new Set<string>();
    const resolved: Array<{
      workout: WorkoutInputDto;
      workoutId: string;
      existing: (typeof existingWorkouts)[number] | null;
    }> = [];

    for (const [index, workout] of workouts.entries()) {
      let existing: (typeof existingWorkouts)[number] | null = null;
      if (workout.id && existingById.has(workout.id) && !claimedIds.has(workout.id)) {
        existing = existingById.get(workout.id)!;
      } else {
        const positional = existingByPosition.get(workout.position);
        if (positional && !claimedIds.has(positional.id)) {
          existing = positional;
        }
      }
      if (existing) {
        claimedIds.add(existing.id);
      }

      const workoutId = existing?.id ?? randomUUID();
      keepWorkoutIds.add(workoutId);
      resolved.push({ workout, workoutId, existing });

      if (existing) {
        // Temporary high position avoids unique(routineId, position) conflicts on reorder
        // (CHECK constraints require position >= 1)
        await tx.workout.update({
          where: { id: existing.id },
          data: {
            name: workout.name.trim(),
            position: 1_000_000 + index,
          },
        });
      }
    }

    const toDelete = existingWorkouts.filter((w) => !keepWorkoutIds.has(w.id)).map((w) => w.id);
    if (toDelete.length > 0) {
      await tx.workout.deleteMany({ where: { id: { in: toDelete } } });
    }

    for (const item of resolved) {
      if (item.existing) {
        await tx.workout.update({
          where: { id: item.workoutId },
          data: { position: item.workout.position },
        });
        await this.upsertExercisesGraph(
          tx,
          item.workoutId,
          item.existing.exercises,
          item.workout.exercises,
        );
      } else {
        await this.createWorkoutNode(tx, routineId, item.workout, item.workoutId);
      }
    }
  }

  private async upsertExercisesGraph(
    tx: Prisma.TransactionClient,
    workoutId: string,
    existingExercises: Array<{
      id: string;
      position: number;
      plannedSets: Array<{ id: string; position: number }>;
    }>,
    exercises: WorkoutExerciseInputDto[],
  ): Promise<void> {
    const existingById = new Map(existingExercises.map((e) => [e.id, e]));
    const existingByPosition = new Map(existingExercises.map((e) => [e.position, e]));
    const claimedIds = new Set<string>();
    const keepIds = new Set<string>();
    const resolved: Array<{
      ex: WorkoutExerciseInputDto;
      id: string;
      existing: (typeof existingExercises)[number] | null;
    }> = [];

    for (const [index, ex] of exercises.entries()) {
      let existing: (typeof existingExercises)[number] | null = null;
      if (ex.id && existingById.has(ex.id) && !claimedIds.has(ex.id)) {
        existing = existingById.get(ex.id)!;
      } else {
        const positional = existingByPosition.get(ex.position);
        if (positional && !claimedIds.has(positional.id)) {
          existing = positional;
        }
      }
      if (existing) {
        claimedIds.add(existing.id);
      }

      const id = existing?.id ?? randomUUID();
      keepIds.add(id);
      resolved.push({ ex, id, existing });

      if (existing) {
        await tx.workoutExercise.update({
          where: { id: existing.id },
          data: {
            exerciseId: ex.exerciseId,
            position: 1_000_000 + index,
            restSeconds: ex.restSeconds ?? null,
            notes: ex.notes?.trim() || null,
          },
        });
      }
    }

    const toDelete = existingExercises.filter((e) => !keepIds.has(e.id)).map((e) => e.id);
    if (toDelete.length > 0) {
      await tx.workoutExercise.deleteMany({ where: { id: { in: toDelete } } });
    }

    for (const item of resolved) {
      if (item.existing) {
        await tx.workoutExercise.update({
          where: { id: item.id },
          data: { position: item.ex.position },
        });
        await this.upsertPlannedSetsGraph(
          tx,
          item.id,
          item.existing.plannedSets,
          item.ex.plannedSets,
        );
      } else {
        await this.createExerciseNode(tx, workoutId, item.ex, item.id);
      }
    }
  }

  private async upsertPlannedSetsGraph(
    tx: Prisma.TransactionClient,
    workoutExerciseId: string,
    existingSets: Array<{ id: string; position: number }>,
    plannedSets: PlannedSetInputDto[],
  ): Promise<void> {
    const existingById = new Map(existingSets.map((s) => [s.id, s]));
    const existingByPosition = new Map(existingSets.map((s) => [s.position, s]));
    const claimedIds = new Set<string>();
    const keepIds = new Set<string>();
    const resolved: Array<{
      set: PlannedSetInputDto;
      id: string;
      existing: (typeof existingSets)[number] | null;
    }> = [];

    for (const [index, set] of plannedSets.entries()) {
      let existing: (typeof existingSets)[number] | null = null;
      if (set.id && existingById.has(set.id) && !claimedIds.has(set.id)) {
        existing = existingById.get(set.id)!;
      } else {
        const positional = existingByPosition.get(set.position);
        if (positional && !claimedIds.has(positional.id)) {
          existing = positional;
        }
      }
      if (existing) {
        claimedIds.add(existing.id);
      }

      const id = existing?.id ?? randomUUID();
      keepIds.add(id);
      resolved.push({ set, id, existing });

      if (existing) {
        await tx.plannedSet.update({
          where: { id: existing.id },
          data: {
            position: 1_000_000 + index,
            type: set.type,
            targetReps: set.targetReps ?? null,
            targetSeconds: set.targetSeconds ?? null,
            targetLoadKg: set.targetLoadKg ?? null,
          },
        });
      }
    }

    const toDelete = existingSets.filter((s) => !keepIds.has(s.id)).map((s) => s.id);
    if (toDelete.length > 0) {
      await tx.plannedSet.deleteMany({ where: { id: { in: toDelete } } });
    }

    for (const item of resolved) {
      if (item.existing) {
        await tx.plannedSet.update({
          where: { id: item.id },
          data: { position: item.set.position },
        });
      } else {
        await tx.plannedSet.create({
          data: {
            id: item.id,
            workoutExerciseId,
            position: item.set.position,
            type: item.set.type,
            targetReps: item.set.targetReps ?? null,
            targetSeconds: item.set.targetSeconds ?? null,
            targetLoadKg: item.set.targetLoadKg ?? null,
          },
        });
      }
    }
  }

  private async createWorkoutNode(
    tx: Prisma.TransactionClient,
    routineId: string,
    workout: WorkoutInputDto,
    workoutId: string,
  ): Promise<void> {
    await tx.workout.create({
      data: {
        id: workoutId,
        routineId,
        name: workout.name.trim(),
        position: workout.position,
      },
    });

    for (const ex of workout.exercises) {
      await this.createExerciseNode(tx, workoutId, ex, ex.id ?? randomUUID());
    }
  }

  private async createExerciseNode(
    tx: Prisma.TransactionClient,
    workoutId: string,
    ex: WorkoutExerciseInputDto,
    workoutExerciseId: string,
  ): Promise<void> {
    await tx.workoutExercise.create({
      data: {
        id: workoutExerciseId,
        workoutId,
        exerciseId: ex.exerciseId,
        position: ex.position,
        restSeconds: ex.restSeconds ?? null,
        notes: ex.notes?.trim() || null,
      },
    });

    if (ex.plannedSets.length > 0) {
      await tx.plannedSet.createMany({
        data: ex.plannedSets.map((set) => ({
          id: set.id ?? randomUUID(),
          workoutExerciseId,
          position: set.position,
          type: set.type,
          targetReps: set.targetReps ?? null,
          targetSeconds: set.targetSeconds ?? null,
          targetLoadKg: set.targetLoadKg ?? null,
        })),
      });
    }
  }

  private serializeRoutineSummary(
    routine: Prisma.RoutineGetPayload<{ select: typeof ROUTINE_SUMMARY_SELECT }>,
  ) {
    return {
      id: routine.id,
      authorId: routine.authorId,
      traineeId: routine.traineeId,
      name: routine.name,
      status: routine.status,
      kind: routine.kind,
      revision: routine.revision,
      createdAt: routine.createdAt.toISOString(),
      updatedAt: routine.updatedAt.toISOString(),
    };
  }

  private serializeRoutine(routine: RoutineWithDetails) {
    return {
      id: routine.id,
      authorId: routine.authorId,
      traineeId: routine.traineeId,
      name: routine.name,
      status: routine.status,
      kind: routine.kind,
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
