import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import { PrismaService } from '../database/prisma.service';
import { ExercisesService } from '../exercises/exercises.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/push.types';
import { RelationshipsService } from '../relationships/relationships.service';
import type {
  ApplyRoutineTemplateDto,
  CopyRoutineDto,
  CreateRoutineDto,
  ListRoutinesQueryDto,
  PlannedSetInputDto,
  RenameRoutineTemplateDto,
  ReplaceRoutineDto,
  WorkoutExerciseInputDto,
  WorkoutInputDto,
  WorkoutSegmentInputDto,
} from './dto/routines.dto';
import {
  estimateRoutineDurationMinutes,
  estimateWorkoutDurationMinutes,
} from './estimated-duration.util';

interface RoutineCursor {
  createdAt: string;
  id: string;
}

export interface SerializedWorkoutSegment {
  id: string;
  position: number;
  role: string;
  repeatCount: number | null;
  targetDistanceMeters: number | null;
  targetDurationSeconds: number | null;
  targetPaceSecPerKmMin: number | null;
  targetPaceSecPerKmMax: number | null;
  notes: string | null;
  children: SerializedWorkoutSegment[];
}

const LEAF_SEGMENT_ROLES = new Set(['WARMUP', 'WORK', 'RECOVERY', 'COOLDOWN']);

function parseScheduledDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date;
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
      segments: {
        where: { parentId: null },
        orderBy: { position: 'asc' as const },
        include: {
          children: {
            orderBy: { position: 'asc' as const },
          },
        },
      },
    },
  },
} satisfies Prisma.RoutineInclude;

type RoutineWithDetails = Prisma.RoutineGetPayload<{ include: typeof ROUTINE_DETAIL_INCLUDE }>;

/** Prescription fields needed to compute estimatedDurationMinutes on summaries. */
const WORKOUT_DURATION_SELECT = {
  modality: true,
  exercises: {
    select: {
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
} satisfies Prisma.WorkoutSelect;

const ROUTINE_SUMMARY_SELECT = {
  id: true,
  authorId: true,
  traineeId: true,
  studioId: true,
  name: true,
  status: true,
  kind: true,
  isSystem: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
  workouts: {
    orderBy: { position: 'asc' as const },
    select: WORKOUT_DURATION_SELECT,
  },
} satisfies Prisma.RoutineSelect;

@Injectable()
export class RoutinesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
    private readonly exercisesService: ExercisesService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async listOwnRoutines(userId: string, query: ListRoutinesQueryDto, includeAuthored = false) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<RoutineCursor>(query.cursor) : null;

    const rows = await this.prisma.routine.findMany({
      where: {
        ...(includeAuthored ? {} : { traineeId: userId, kind: 'ASSIGNED' }),
        status: query.status,
        AND: [
          {
            OR: [
              // Own routines (solo or authored for self): author can see DRAFT/ACTIVE/ARCHIVED
              { authorId: userId },
              // Routines assigned by a trainer: trainee only sees ACTIVE
              {
                traineeId: userId,
                kind: 'ASSIGNED',
                authorId: { not: userId },
                status: 'ACTIVE',
                author: {
                  trainerLinks: {
                    some: {
                      studentId: userId,
                      status: { in: ['ACTIVE', 'INACTIVE'] },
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

  async listStudentRoutines(trainerId: string, studentId: string, query: ListRoutinesQueryDto) {
    await this.relationshipsService.assertOpenLink(trainerId, studentId);

    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<RoutineCursor>(query.cursor) : null;

    const rows = await this.prisma.routine.findMany({
      where: {
        authorId: trainerId,
        traineeId: studentId,
        kind: 'ASSIGNED',
        status: query.status,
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

  async listTemplates(authorId: string, query: ListRoutinesQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<RoutineCursor>(query.cursor) : null;
    const studioIds = await this.listMemberStudioIds(authorId);
    const scope = query.scope ?? 'all';

    if (scope === 'studio' && query.studioId && !studioIds.includes(query.studioId)) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Studio not found.');
    }

    const ownershipFilter: Prisma.RoutineWhereInput = (() => {
      if (scope === 'system') {
        return { isSystem: true };
      }
      if (scope === 'mine') {
        return { authorId, studioId: null, isSystem: false };
      }
      if (scope === 'studio') {
        if (query.studioId) {
          return { studioId: query.studioId, isSystem: false };
        }
        if (studioIds.length === 0) {
          return { id: { in: [] } };
        }
        return { studioId: { in: studioIds }, isSystem: false };
      }
      return {
        OR: [
          { isSystem: true },
          { authorId, studioId: null, isSystem: false },
          ...(studioIds.length > 0 ? [{ studioId: { in: studioIds }, isSystem: false }] : []),
        ],
      };
    })();

    const rows = await this.prisma.routine.findMany({
      where: {
        kind: 'TEMPLATE',
        status: query.status,
        AND: [
          ownershipFilter,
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
      const canReadTemplate =
        routine.isSystem ||
        routine.authorId === requesterId ||
        (routine.studioId != null && (await this.isStudioMember(requesterId, routine.studioId)));
      if (!canReadTemplate) {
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

    let studioId: string | null = null;
    if (dto.asTemplate) {
      targetTraineeId = authorId;
      kind = 'TEMPLATE';
      status = 'DRAFT';
      if (dto.studioId) {
        await this.assertStudioMember(authorId, dto.studioId);
        studioId = dto.studioId;
      }
    } else if (dto.targetTraineeId) {
      await this.relationshipsService.assertActiveLink(authorId, dto.targetTraineeId);
      targetTraineeId = dto.targetTraineeId;
    } else if (source.kind === 'TEMPLATE') {
      // Copying a template onto itself as assigned draft for the author
      targetTraineeId = authorId;
    } else if (source.traineeId !== authorId) {
      await this.relationshipsService.assertActiveLink(authorId, source.traineeId);
    }

    if (dto.studioId && !dto.asTemplate) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'studioId requires asTemplate=true.',
      );
    }

    const name =
      dto.name?.trim() ||
      (kind === 'TEMPLATE' ? `${source.name} (modelo)` : `${source.name} (cópia)`);

    const created = await this.prisma.$transaction(async (tx) => {
      const routine = await tx.routine.create({
        data: {
          authorId,
          traineeId: targetTraineeId,
          studioId,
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

  async renameTemplate(authorId: string, templateId: string, dto: RenameRoutineTemplateDto) {
    const template = await this.prisma.routine.findFirst({
      where: { id: templateId, kind: 'TEMPLATE' },
      select: { id: true, authorId: true, isSystem: true },
    });
    if (!template) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }
    if (template.isSystem) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'System templates cannot be renamed.',
      );
    }
    if (template.authorId !== authorId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    const updated = await this.prisma.routine.update({
      where: { id: template.id },
      data: { name: dto.name.trim() },
      select: ROUTINE_SUMMARY_SELECT,
    });
    return this.serializeRoutineSummary(updated);
  }

  /**
   * Hard-deletes a TEMPLATE. Applied ASSIGNED clones are independent rows and are not affected.
   * Share links for the template cascade via FK.
   */
  async deleteTemplate(authorId: string, templateId: string) {
    const template = await this.prisma.routine.findFirst({
      where: { id: templateId, kind: 'TEMPLATE' },
      select: { id: true, authorId: true, isSystem: true },
    });
    if (!template) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }
    if (template.isSystem) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'System templates cannot be deleted.',
      );
    }
    if (template.authorId !== authorId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    await this.prisma.routine.delete({ where: { id: template.id } });
    return { deleted: true, id: template.id };
  }

  /**
   * Clones one workout to the end of the same routine. Does not touch finished sessions.
   */
  async duplicateWorkout(
    authorId: string,
    routineId: string,
    workoutId: string,
    dto: { name?: string },
  ) {
    const routine = await this.prisma.routine.findUnique({
      where: { id: routineId },
      select: { id: true, authorId: true, kind: true, isSystem: true, revision: true },
    });
    if (!routine || routine.authorId !== authorId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }
    if (routine.isSystem) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'System templates cannot be edited. Apply or copy them first.',
      );
    }

    const source = await this.prisma.routine.findUnique({
      where: { id: routineId },
      include: ROUTINE_DETAIL_INCLUDE,
    });
    const workout = source?.workouts.find((w) => w.id === workoutId);
    if (!workout) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Workout not found.');
    }

    const maxPosition = Math.max(0, ...(source?.workouts.map((w) => w.position) ?? [0]));
    const cloneName = dto.name?.trim() || `${workout.name} (cópia)`;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.cloneWorkoutsGraph(tx, routineId, [
        {
          ...workout,
          name: cloneName,
          position: maxPosition + 1,
          scheduledDate: null,
          scheduledWeekday: null,
        },
      ]);

      return tx.routine.update({
        where: { id: routineId },
        data: { revision: { increment: 1 } },
        include: ROUTINE_DETAIL_INCLUDE,
      });
    });

    return this.serializeRoutine(updated);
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
        isSystem: true,
        workouts: {
          select: {
            id: true,
            position: true,
            scheduledDate: true,
            scheduledWeekday: true,
            exercises: {
              select: {
                id: true,
                position: true,
                plannedSets: {
                  select: { id: true, position: true },
                },
              },
            },
            segments: {
              where: { parentId: null },
              select: {
                id: true,
                position: true,
                children: {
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

    if (existing.isSystem) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'System templates cannot be edited. Apply or copy them first.',
      );
    }

    if (existing.kind === 'ASSIGNED' && existing.traineeId !== existing.authorId) {
      await this.relationshipsService.assertActiveLink(existing.authorId, existing.traineeId);
    }

    this.validateWorkoutTree(dto.workouts);
    await this.assertReferencedExercisesVisible(authorId, dto.workouts);

    const updated = await this.prisma.$transaction(async (tx) => {
      const prior = await tx.routine.findUniqueOrThrow({
        where: { id: routineId },
        include: ROUTINE_DETAIL_INCLUDE,
      });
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

      const updated = await tx.routine.findUniqueOrThrow({
        where: { id: routineId },
        include: ROUTINE_DETAIL_INCLUDE,
      });
      if (updated.status === 'ACTIVE' && updated.traineeId !== authorId
        && JSON.stringify(this.serializeRoutine(prior).workouts) !== JSON.stringify(this.serializeRoutine(updated).workouts)) {
        const trainer = await tx.user.findUniqueOrThrow({ where: { id: authorId }, select: { name: true } });
        await this.notificationsService.enqueue(updated.traineeId, NotificationType.ROUTINE_UPDATED, {
          senderId: authorId,
          routineId,
          message: `${trainer.name} mudou seu treino`,
        }, `routine-updated:${routineId}:${updated.revision}`, tx);
      }
      return updated;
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

    const updated = await this.prisma.$transaction(async (tx) => {
      // Serialize activations for the same trainee, including across authors.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${routine.traineeId}::uuid FOR UPDATE`;
      if (routine.traineeId !== authorId) {
        const links = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM trainer_student_links
          WHERE trainer_id = ${authorId}::uuid AND student_id = ${routine.traineeId}::uuid
            AND status = 'ACTIVE'
          FOR SHARE
        `;
        if (links.length === 0) {
          throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student link not found.');
        }
      }
      await tx.routine.updateMany({
        where: {
          id: { not: routineId },
          traineeId: routine.traineeId,
          kind: 'ASSIGNED',
          status: 'ACTIVE',
        },
        data: { status: 'ARCHIVED' },
      });

      return tx.routine.update({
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
    });

    if (updated.traineeId !== authorId) {
      await this.notificationsService.enqueue(
        updated.traineeId,
        NotificationType.ROUTINE_ASSIGNED_OR_ACTIVATED,
        {
          senderId: authorId,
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

  async setArchived(authorId: string, routineId: string, archived: boolean) {
    const routine = await this.prisma.routine.findFirst({
      where: { id: routineId, authorId },
      select: { id: true },
    });
    if (!routine) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }
    await this.prisma.routine.updateMany({
      where: {
        id: routine.id,
        ...(archived ? { status: { not: 'ARCHIVED' } } : { status: 'ARCHIVED' }),
      },
      data: { status: archived ? 'ARCHIVED' : 'DRAFT' },
    });
    const updated = await this.prisma.routine.findUniqueOrThrow({
      where: { id: routine.id },
      select: { id: true, status: true, kind: true, revision: true, updatedAt: true },
    });
    return { ...updated, updatedAt: updated.updatedAt.toISOString() };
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

    if (!routine) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
    }

    if (routine.authorId === authorId) {
      return routine;
    }

    if (routine.kind === 'TEMPLATE' && routine.isSystem) {
      return routine;
    }

    if (
      routine.kind === 'TEMPLATE' &&
      routine.studioId &&
      (await this.isStudioMember(authorId, routine.studioId))
    ) {
      return routine;
    }

    throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Routine not found.');
  }

  private async listMemberStudioIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.studioMembership.findMany({
      where: { userId, studio: { status: 'ACTIVE' } },
      select: { studioId: true },
    });
    return rows.map((r) => r.studioId);
  }

  private async isStudioMember(userId: string, studioId: string): Promise<boolean> {
    const membership = await this.prisma.studioMembership.findFirst({
      where: { userId, studioId, studio: { status: 'ACTIVE' } },
      select: { id: true },
    });
    return membership !== null;
  }

  private async assertStudioMember(userId: string, studioId: string): Promise<void> {
    if (!(await this.isStudioMember(userId, studioId))) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Studio not found.');
    }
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
      return this.relationshipsService.hasOpenLink(authorId, traineeId);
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

      const modality = workout.modality ?? 'STRENGTH';
      const exercises = workout.exercises ?? [];
      const segments = workout.segments ?? [];

      if (workout.scheduledDate && workout.scheduledWeekday) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Workout cannot define both scheduledDate and scheduledWeekday.',
        );
      }

      if (modality === 'STRENGTH') {
        if (workout.runType != null) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'STRENGTH workouts cannot have runType.',
          );
        }
        if (segments.length > 0) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'STRENGTH workouts cannot have segments.',
          );
        }
        this.validateStrengthExercises(exercises);
      } else {
        if (!workout.runType) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'RUNNING workouts require runType.',
          );
        }
        if (exercises.length > 0) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'RUNNING workouts cannot have strength exercises.',
          );
        }
        if (segments.length === 0) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'RUNNING workouts require at least one segment.',
          );
        }
        this.validateRunningSegments(segments, false);
      }
    }
  }

  private validateStrengthExercises(exercises: WorkoutExerciseInputDto[]): void {
    const exercisePositions = new Set<number>();
    const exerciseIds = new Set<string>();
    for (const ex of exercises) {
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

  private validateRunningSegments(segments: WorkoutSegmentInputDto[], nested: boolean): void {
    const positions = new Set<number>();
    const ids = new Set<string>();

    for (const segment of segments) {
      if (positions.has(segment.position)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Duplicate segment position in workout.',
        );
      }
      positions.add(segment.position);

      if (segment.id) {
        if (ids.has(segment.id)) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'Duplicate segment id in workout payload.',
          );
        }
        ids.add(segment.id);
      }

      const children = segment.children ?? [];

      if (segment.role === 'REPEAT_GROUP') {
        if (nested) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'Nested REPEAT_GROUP is not allowed.',
          );
        }
        if (segment.repeatCount == null || segment.repeatCount < 2) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'REPEAT_GROUP requires repeatCount >= 2.',
          );
        }
        if (
          segment.targetDistanceMeters != null ||
          segment.targetDurationSeconds != null ||
          segment.targetPaceSecPerKmMin != null ||
          segment.targetPaceSecPerKmMax != null
        ) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'REPEAT_GROUP cannot have distance, duration, or pace targets.',
          );
        }
        if (children.length === 0) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'REPEAT_GROUP requires at least one child segment.',
          );
        }
        this.validateRunningSegments(children, true);
        continue;
      }

      if (!LEAF_SEGMENT_ROLES.has(segment.role)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `Invalid segment role: ${segment.role}.`,
        );
      }

      if (segment.repeatCount != null) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Leaf segments cannot have repeatCount.',
        );
      }
      if (children.length > 0) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Leaf segments cannot have children.',
        );
      }

      const hasTarget =
        segment.targetDistanceMeters != null ||
        segment.targetDurationSeconds != null ||
        segment.targetPaceSecPerKmMin != null ||
        segment.targetPaceSecPerKmMax != null ||
        Boolean(segment.notes?.trim());

      if (!hasTarget) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Leaf segments require at least one target or notes.',
        );
      }

      if (
        segment.targetPaceSecPerKmMin != null &&
        segment.targetPaceSecPerKmMax != null &&
        segment.targetPaceSecPerKmMin > segment.targetPaceSecPerKmMax
      ) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'targetPaceSecPerKmMin cannot be greater than targetPaceSecPerKmMax.',
        );
      }
    }
  }

  private async assertReferencedExercisesVisible(
    authorId: string,
    workouts: WorkoutInputDto[],
  ): Promise<void> {
    const exerciseIds: string[] = [];
    for (const workout of workouts) {
      for (const ex of workout.exercises ?? []) {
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
          modality: workout.modality,
          runType: workout.runType,
          scheduledDate: workout.scheduledDate,
          scheduledWeekday: workout.scheduledWeekday,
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
            groupKey: ex.groupKey,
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
              restSeconds: set.restSeconds ?? null,
            })),
          });
        }
      }

      for (const segment of workout.segments) {
        const parentId = randomUUID();
        await tx.workoutSegment.create({
          data: {
            id: parentId,
            workoutId: createdWorkout.id,
            parentId: null,
            position: segment.position,
            role: segment.role,
            repeatCount: segment.repeatCount,
            targetDistanceMeters: segment.targetDistanceMeters,
            targetDurationSeconds: segment.targetDurationSeconds,
            targetPaceSecPerKmMin: segment.targetPaceSecPerKmMin,
            targetPaceSecPerKmMax: segment.targetPaceSecPerKmMax,
            notes: segment.notes,
          },
        });

        if (segment.children.length > 0) {
          await tx.workoutSegment.createMany({
            data: segment.children.map((child) => ({
              id: randomUUID(),
              workoutId: createdWorkout.id,
              parentId,
              position: child.position,
              role: child.role,
              repeatCount: child.repeatCount,
              targetDistanceMeters: child.targetDistanceMeters,
              targetDurationSeconds: child.targetDurationSeconds,
              targetPaceSecPerKmMin: child.targetPaceSecPerKmMin,
              targetPaceSecPerKmMax: child.targetPaceSecPerKmMax,
              notes: child.notes,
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
      segments: Array<{
        id: string;
        position: number;
        children: Array<{ id: string; position: number }>;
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
        const modality = workout.modality ?? 'STRENGTH';
        // Temporary high position avoids unique(routineId, position) conflicts on reorder
        // (CHECK constraints require position >= 1)
        await tx.workout.update({
          where: { id: existing.id },
          data: {
            name: workout.name.trim(),
            modality,
            runType: modality === 'RUNNING' ? (workout.runType ?? null) : null,
            scheduledDate: parseScheduledDate(workout.scheduledDate),
            scheduledWeekday: workout.scheduledWeekday ?? null,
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
        const modality = item.workout.modality ?? 'STRENGTH';
        if (modality === 'STRENGTH') {
          await tx.workoutSegment.deleteMany({ where: { workoutId: item.workoutId } });
          await this.upsertExercisesGraph(
            tx,
            item.workoutId,
            item.existing.exercises,
            item.workout.exercises ?? [],
          );
        } else {
          await tx.workoutExercise.deleteMany({ where: { workoutId: item.workoutId } });
          await this.upsertSegmentsGraph(
            tx,
            item.workoutId,
            item.existing.segments,
            item.workout.segments ?? [],
          );
        }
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
            groupKey: ex.groupKey ?? null,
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
            restSeconds: set.restSeconds ?? null,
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
            restSeconds: item.set.restSeconds ?? null,
          },
        });
      }
    }
  }

  private async upsertSegmentsGraph(
    tx: Prisma.TransactionClient,
    workoutId: string,
    existingRoots: Array<{
      id: string;
      position: number;
      children: Array<{ id: string; position: number }>;
    }>,
    segments: WorkoutSegmentInputDto[],
  ): Promise<void> {
    const existingById = new Map(existingRoots.map((s) => [s.id, s]));
    const existingByPosition = new Map(existingRoots.map((s) => [s.position, s]));
    const claimedIds = new Set<string>();
    const keepIds = new Set<string>();
    const resolved: Array<{
      segment: WorkoutSegmentInputDto;
      id: string;
      existing: (typeof existingRoots)[number] | null;
    }> = [];

    for (const [index, segment] of segments.entries()) {
      let existing: (typeof existingRoots)[number] | null = null;
      if (segment.id && existingById.has(segment.id) && !claimedIds.has(segment.id)) {
        existing = existingById.get(segment.id)!;
      } else {
        const positional = existingByPosition.get(segment.position);
        if (positional && !claimedIds.has(positional.id)) {
          existing = positional;
        }
      }
      if (existing) {
        claimedIds.add(existing.id);
      }

      const id = existing?.id ?? randomUUID();
      keepIds.add(id);
      resolved.push({ segment, id, existing });

      if (existing) {
        await tx.workoutSegment.update({
          where: { id: existing.id },
          data: {
            ...this.segmentScalarData(segment),
            position: 1_000_000 + index,
          },
        });
      }
    }

    const toDelete = existingRoots.filter((s) => !keepIds.has(s.id)).map((s) => s.id);
    if (toDelete.length > 0) {
      await tx.workoutSegment.deleteMany({ where: { id: { in: toDelete } } });
    }

    for (const item of resolved) {
      if (item.existing) {
        await tx.workoutSegment.update({
          where: { id: item.id },
          data: { position: item.segment.position },
        });
        await this.upsertChildSegmentsGraph(
          tx,
          workoutId,
          item.id,
          item.existing.children,
          item.segment.children ?? [],
        );
      } else {
        await this.createSegmentNode(tx, workoutId, null, item.segment, item.id);
      }
    }
  }

  private async upsertChildSegmentsGraph(
    tx: Prisma.TransactionClient,
    workoutId: string,
    parentId: string,
    existingChildren: Array<{ id: string; position: number }>,
    children: WorkoutSegmentInputDto[],
  ): Promise<void> {
    const existingById = new Map(existingChildren.map((s) => [s.id, s]));
    const existingByPosition = new Map(existingChildren.map((s) => [s.position, s]));
    const claimedIds = new Set<string>();
    const keepIds = new Set<string>();
    const resolved: Array<{
      segment: WorkoutSegmentInputDto;
      id: string;
      existing: (typeof existingChildren)[number] | null;
    }> = [];

    for (const [index, segment] of children.entries()) {
      let existing: (typeof existingChildren)[number] | null = null;
      if (segment.id && existingById.has(segment.id) && !claimedIds.has(segment.id)) {
        existing = existingById.get(segment.id)!;
      } else {
        const positional = existingByPosition.get(segment.position);
        if (positional && !claimedIds.has(positional.id)) {
          existing = positional;
        }
      }
      if (existing) {
        claimedIds.add(existing.id);
      }

      const id = existing?.id ?? randomUUID();
      keepIds.add(id);
      resolved.push({ segment, id, existing });

      if (existing) {
        await tx.workoutSegment.update({
          where: { id: existing.id },
          data: {
            ...this.segmentScalarData(segment),
            position: 1_000_000 + index,
          },
        });
      }
    }

    const toDelete = existingChildren.filter((s) => !keepIds.has(s.id)).map((s) => s.id);
    if (toDelete.length > 0) {
      await tx.workoutSegment.deleteMany({ where: { id: { in: toDelete } } });
    }

    for (const item of resolved) {
      if (item.existing) {
        await tx.workoutSegment.update({
          where: { id: item.id },
          data: { position: item.segment.position },
        });
      } else {
        await this.createSegmentNode(tx, workoutId, parentId, item.segment, item.id);
      }
    }
  }

  private segmentScalarData(segment: WorkoutSegmentInputDto) {
    return {
      role: segment.role,
      repeatCount: segment.role === 'REPEAT_GROUP' ? (segment.repeatCount ?? null) : null,
      targetDistanceMeters:
        segment.role === 'REPEAT_GROUP' ? null : (segment.targetDistanceMeters ?? null),
      targetDurationSeconds:
        segment.role === 'REPEAT_GROUP' ? null : (segment.targetDurationSeconds ?? null),
      targetPaceSecPerKmMin:
        segment.role === 'REPEAT_GROUP' ? null : (segment.targetPaceSecPerKmMin ?? null),
      targetPaceSecPerKmMax:
        segment.role === 'REPEAT_GROUP' ? null : (segment.targetPaceSecPerKmMax ?? null),
      notes: segment.notes?.trim() || null,
    };
  }

  private async createSegmentNode(
    tx: Prisma.TransactionClient,
    workoutId: string,
    parentId: string | null,
    segment: WorkoutSegmentInputDto,
    segmentId: string,
  ): Promise<void> {
    await tx.workoutSegment.create({
      data: {
        id: segmentId,
        workoutId,
        parentId,
        position: segment.position,
        ...this.segmentScalarData(segment),
      },
    });

    for (const child of segment.children ?? []) {
      await this.createSegmentNode(tx, workoutId, segmentId, child, child.id ?? randomUUID());
    }
  }

  private async createWorkoutNode(
    tx: Prisma.TransactionClient,
    routineId: string,
    workout: WorkoutInputDto,
    workoutId: string,
  ): Promise<void> {
    const modality = workout.modality ?? 'STRENGTH';
    await tx.workout.create({
      data: {
        id: workoutId,
        routineId,
        name: workout.name.trim(),
        position: workout.position,
        modality,
        runType: modality === 'RUNNING' ? (workout.runType ?? null) : null,
        scheduledDate: parseScheduledDate(workout.scheduledDate),
        scheduledWeekday: workout.scheduledWeekday ?? null,
      },
    });

    if (modality === 'STRENGTH') {
      for (const ex of workout.exercises ?? []) {
        await this.createExerciseNode(tx, workoutId, ex, ex.id ?? randomUUID());
      }
    } else {
      for (const segment of workout.segments ?? []) {
        await this.createSegmentNode(tx, workoutId, null, segment, segment.id ?? randomUUID());
      }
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
        groupKey: ex.groupKey ?? null,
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
          restSeconds: set.restSeconds ?? null,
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
      studioId: routine.studioId,
      name: routine.name,
      status: routine.status,
      kind: routine.kind,
      isSystem: routine.isSystem,
      revision: routine.revision,
      createdAt: routine.createdAt.toISOString(),
      updatedAt: routine.updatedAt.toISOString(),
      workoutCount: routine.workouts.length,
      estimatedDurationMinutes: estimateRoutineDurationMinutes(routine.workouts),
    };
  }

  private serializeSegment(
    segment: {
      id: string;
      position: number;
      role: string;
      repeatCount: number | null;
      targetDistanceMeters: number | null;
      targetDurationSeconds: number | null;
      targetPaceSecPerKmMin: number | null;
      targetPaceSecPerKmMax: number | null;
      notes: string | null;
    },
    children: Array<{
      id: string;
      position: number;
      role: string;
      repeatCount: number | null;
      targetDistanceMeters: number | null;
      targetDurationSeconds: number | null;
      targetPaceSecPerKmMin: number | null;
      targetPaceSecPerKmMax: number | null;
      notes: string | null;
    }> = [],
  ): SerializedWorkoutSegment {
    return {
      id: segment.id,
      position: segment.position,
      role: segment.role,
      repeatCount: segment.repeatCount,
      targetDistanceMeters: segment.targetDistanceMeters,
      targetDurationSeconds: segment.targetDurationSeconds,
      targetPaceSecPerKmMin: segment.targetPaceSecPerKmMin,
      targetPaceSecPerKmMax: segment.targetPaceSecPerKmMax,
      notes: segment.notes,
      children: children.map((child) => this.serializeSegment(child)),
    };
  }

  private serializeRoutine(routine: RoutineWithDetails) {
    return {
      id: routine.id,
      authorId: routine.authorId,
      traineeId: routine.traineeId,
      studioId: routine.studioId,
      name: routine.name,
      status: routine.status,
      kind: routine.kind,
      isSystem: routine.isSystem,
      revision: routine.revision,
      createdAt: routine.createdAt.toISOString(),
      updatedAt: routine.updatedAt.toISOString(),
      workouts: routine.workouts.map((w) => {
        const exercises = w.exercises.map((we) => ({
          id: we.id,
          exerciseId: we.exerciseId,
          position: we.position,
          restSeconds: we.restSeconds,
          groupKey: we.groupKey,
          notes: we.notes,
          exercise: we.exercise,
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
        const segments = w.segments.map((segment) =>
          this.serializeSegment(segment, segment.children),
        );
        return {
          id: w.id,
          name: w.name,
          position: w.position,
          modality: w.modality,
          runType: w.runType,
          scheduledDate: w.scheduledDate?.toISOString().slice(0, 10) ?? null,
          scheduledWeekday: w.scheduledWeekday,
          estimatedDurationMinutes: estimateWorkoutDurationMinutes({
            modality: w.modality,
            exercises,
            segments,
          }),
          exercises,
          segments,
        };
      }),
      estimatedDurationMinutes: estimateRoutineDurationMinutes(routine.workouts),
    };
  }
}
