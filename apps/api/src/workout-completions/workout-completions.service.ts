import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/push.types';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { isValidYmd } from '../calendar/calendar-date.util';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../database/prisma.service';
import { RelationshipsService } from '../relationships/relationships.service';
import type { MarkWorkoutCompletionDto } from './dto/workout-completions.dto';

@Injectable()
export class WorkoutCompletionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly relationshipsService: RelationshipsService,
  ) {}

  async markOwn(userId: string, dto: MarkWorkoutCompletionDto) {
    return this.markForTrainee(userId, userId, dto);
  }

  async markForStudent(trainerId: string, studentId: string, dto: MarkWorkoutCompletionDto) {
    await this.relationshipsService.assertActiveLink(trainerId, studentId);
    return this.markForTrainee(trainerId, studentId, dto);
  }

  async unmarkOwn(userId: string, completionId: string) {
    return this.unmark(userId, userId, completionId, false);
  }

  async unmarkForStudent(trainerId: string, studentId: string, completionId: string) {
    await this.relationshipsService.assertActiveLink(trainerId, studentId);
    return this.unmark(trainerId, studentId, completionId, true);
  }

  private async markForTrainee(
    actorId: string,
    traineeId: string,
    dto: MarkWorkoutCompletionDto,
  ) {
    if (!isValidYmd(dto.completedOn)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'completedOn must be a valid YYYY-MM-DD date.',
      );
    }

    const workout = await this.assertCompletableWorkout(actorId, traineeId, dto.workoutId);
    const completedOn = new Date(`${dto.completedOn}T00:00:00.000Z`);

    const existing = await this.prisma.workoutCompletion.findUnique({
      where: {
        traineeId_workoutId_completedOn: {
          traineeId,
          workoutId: dto.workoutId,
          completedOn,
        },
      },
    });

    if (existing) {
      const updated = await this.prisma.workoutCompletion.update({
        where: { id: existing.id },
        data: {
          markedById: actorId,
          notes: dto.notes !== undefined ? dto.notes?.trim() || null : existing.notes,
        },
      });
      return this.serialize(updated, workout.modality, workout.name);
    }

    const created = await this.prisma.workoutCompletion.create({
      data: {
        traineeId,
        workoutId: dto.workoutId,
        completedOn,
        markedById: actorId,
        notes: dto.notes?.trim() || null,
      },
    });

    if (actorId === traineeId && workout.routine.authorId !== traineeId) {
      const trainee = await this.prisma.user.findUniqueOrThrow({ where: { id: traineeId }, select: { name: true } });
      await this.notifications.enqueue(workout.routine.authorId, NotificationType.WORKOUT_MARKED_DONE, {
        senderId: actorId, traineeId, workoutId: workout.id,
        title: `${trainee.name} marcou ${workout.name} como feito`,
      }, `workout-completed:${created.id}`);
    }

    return this.serialize(created, workout.modality, workout.name);
  }

  private async unmark(
    actorId: string,
    traineeId: string,
    completionId: string,
    _asTrainer: boolean,
  ) {
    void actorId;
    const existing = await this.prisma.workoutCompletion.findFirst({
      where: { id: completionId, traineeId },
    });
    if (!existing) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Workout completion not found.',
      );
    }

    await this.prisma.workoutCompletion.delete({ where: { id: existing.id } });
    return { deleted: true as const, id: existing.id };
  }

  private async assertCompletableWorkout(
    actorId: string,
    traineeId: string,
    workoutId: string,
  ) {
    const workout = await this.prisma.workout.findFirst({
      where: { id: workoutId },
      select: {
        id: true,
        name: true,
        modality: true,
        routine: {
          select: {
            id: true,
            status: true,
            kind: true,
            authorId: true,
            traineeId: true,
          },
        },
      },
    });

    if (!workout || workout.routine.kind !== 'ASSIGNED' || workout.routine.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Workout not found.');
    }

    if (workout.routine.traineeId !== traineeId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Workout not found.');
    }

    // Trainee marking own workout
    if (actorId === traineeId) {
      if (workout.routine.authorId === traineeId) {
        return workout;
      }
      const linked = await this.relationshipsService.hasOpenLink(
        workout.routine.authorId,
        traineeId,
      );
      if (!linked) {
        throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Workout not found.');
      }
      return workout;
    }

    // Personal marking for student: must be author
    if (workout.routine.authorId !== actorId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Workout not found.');
    }

    return workout;
  }

  private serialize(
    row: {
      id: string;
      traineeId: string;
      workoutId: string;
      completedOn: Date;
      markedById: string;
      notes: string | null;
      createdAt: Date;
      updatedAt: Date;
    },
    modality: string,
    workoutName: string,
  ) {
    return {
      id: row.id,
      traineeId: row.traineeId,
      workoutId: row.workoutId,
      workoutName,
      modality,
      completedOn: row.completedOn.toISOString().slice(0, 10),
      markedById: row.markedById,
      notes: row.notes,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
