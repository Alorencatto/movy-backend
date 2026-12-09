import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode, type WorkoutWeekday } from '@open-gym/domain';
import type { InPersonClass, InPersonClassStatus, MediaStatus } from '@prisma/client';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import { PrismaService } from '../database/prisma.service';
import { MediaService } from '../media/media.service';
import { RelationshipsService } from '../relationships/relationships.service';
import {
  assertDateWindow,
  eachYmdInclusive,
  formatYmdInTimeZone,
  rangeBoundsUtc,
  weekdayForYmd,
} from './calendar-date.util';
import type {
  CreateInPersonClassDto,
  ListInPersonClassesQueryDto,
  PatchInPersonClassDto,
  TrainerCalendarQueryDto,
} from './dto/calendar.dto';

const MAX_CLASS_DURATION_MS = 8 * 60 * 60 * 1000;
const MAX_LIST_DAYS = 366;
const MAX_CALENDAR_DAYS = 62;
const DEFAULT_TZ = 'America/Sao_Paulo';

const avatarMediaSelect = {
  id: true,
  mimeType: true,
  status: true,
} as const;

type AvatarMediaRow = { id: string; mimeType: string; status: MediaStatus } | null;

interface ClassCursor {
  startsAt: string;
  id: string;
}

type ClassWithStudent = InPersonClass & {
  student: {
    id: string;
    name: string;
    avatarMedia: AvatarMediaRow;
  };
};

@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
    private readonly mediaService: MediaService,
  ) {}

  async createInPersonClass(trainerId: string, dto: CreateInPersonClassDto) {
    await this.relationshipsService.assertActiveLink(trainerId, dto.studentId);
    const { startsAt, endsAt } = this.parseAndAssertWindow(dto.startsAt, dto.endsAt);

    const created = await this.prisma.inPersonClass.create({
      data: {
        trainerId,
        studentId: dto.studentId,
        startsAt,
        endsAt,
        title: dto.title?.trim() || null,
        location: dto.location?.trim() || null,
        notes: dto.notes?.trim() || null,
      },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });

    return this.serializeClass(created);
  }

  async listInPersonClasses(trainerId: string, query: ListInPersonClassesQueryDto) {
    const { fromYmd, toYmd } = this.resolveListRange(query.from, query.to, MAX_LIST_DAYS);
    const timezone = await this.getTrainerTimezone(trainerId);
    const { rangeStart, rangeEndExclusive } = rangeBoundsUtc(fromYmd, toYmd, timezone);

    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<ClassCursor>(query.cursor) : null;

    const rows = await this.prisma.inPersonClass.findMany({
      where: {
        trainerId,
        startsAt: { gte: rangeStart, lt: rangeEndExclusive },
        ...(query.studentId ? { studentId: query.studentId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(decoded
          ? {
              OR: [
                { startsAt: { gt: new Date(decoded.startsAt) } },
                { startsAt: new Date(decoded.startsAt), id: { gt: decoded.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      include: {
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });

    return buildPaginatedResponse(
      rows.map((r) => this.serializeClass(r)),
      limit,
      (last) => ({ startsAt: last.startsAt, id: last.id }),
    );
  }

  async getInPersonClass(trainerId: string, classId: string) {
    const row = await this.prisma.inPersonClass.findFirst({
      where: { id: classId, trainerId },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });
    if (!row) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'In-person class not found.');
    }
    return this.serializeClass(row);
  }

  async patchInPersonClass(trainerId: string, classId: string, dto: PatchInPersonClassDto) {
    if (
      dto.studentId === undefined &&
      dto.startsAt === undefined &&
      dto.endsAt === undefined &&
      dto.status === undefined &&
      dto.title === undefined &&
      dto.location === undefined &&
      dto.notes === undefined
    ) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'At least one field is required.',
      );
    }

    const existing = await this.prisma.inPersonClass.findFirst({
      where: { id: classId, trainerId },
    });
    if (!existing) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'In-person class not found.');
    }

    const studentId = dto.studentId ?? existing.studentId;
    if (dto.studentId && dto.studentId !== existing.studentId) {
      await this.relationshipsService.assertActiveLink(trainerId, dto.studentId);
    }

    const startsAt = dto.startsAt ? new Date(dto.startsAt) : existing.startsAt;
    const endsAt = dto.endsAt ? new Date(dto.endsAt) : existing.endsAt;
    if (dto.startsAt || dto.endsAt) {
      this.assertValidClassWindow(startsAt, endsAt);
    }

    const updated = await this.prisma.inPersonClass.update({
      where: { id: existing.id },
      data: {
        studentId,
        startsAt,
        endsAt,
        ...(dto.status !== undefined ? { status: dto.status as InPersonClassStatus } : {}),
        ...(dto.title !== undefined ? { title: dto.title?.trim() || null } : {}),
        ...(dto.location !== undefined ? { location: dto.location?.trim() || null } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
      },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });

    return this.serializeClass(updated);
  }

  async cancelInPersonClass(trainerId: string, classId: string) {
    const existing = await this.prisma.inPersonClass.findFirst({
      where: { id: classId, trainerId },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });
    if (!existing) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'In-person class not found.');
    }

    if (existing.status === 'CANCELLED') {
      return this.serializeClass(existing);
    }

    const updated = await this.prisma.inPersonClass.update({
      where: { id: existing.id },
      data: { status: 'CANCELLED' },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });

    return this.serializeClass(updated);
  }

  async getTrainerCalendar(trainerId: string, query: TrainerCalendarQueryDto) {
    let fromYmd: string;
    let toYmd: string;
    try {
      ({ fromYmd, toYmd } = assertDateWindow(
        this.normalizeToYmd(query.from),
        this.normalizeToYmd(query.to),
        MAX_CALENDAR_DAYS,
      ));
    } catch (error) {
      this.throwRangeError(error);
    }

    const timezone = await this.getTrainerTimezone(trainerId);
    const { rangeStart, rangeEndExclusive } = rangeBoundsUtc(fromYmd, toYmd, timezone);
    const days = eachYmdInclusive(fromYmd, toYmd);
    const weekdayByDate = new Map<string, WorkoutWeekday>();
    for (const d of days) {
      weekdayByDate.set(d, weekdayForYmd(d, timezone));
    }
    const weekdaysInRange = new Set(weekdayByDate.values());

    const activeLinks = await this.prisma.trainerStudentLink.findMany({
      where: { trainerId, status: 'ACTIVE' },
      select: {
        studentId: true,
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });
    const studentIds = activeLinks.map((l) => l.studentId);
    const studentById = new Map(activeLinks.map((l) => [l.studentId, l.student]));

    const [classes, routines, sessions, completions] = await Promise.all([
      this.prisma.inPersonClass.findMany({
        where: {
          trainerId,
          startsAt: { gte: rangeStart, lt: rangeEndExclusive },
          status: { not: 'CANCELLED' },
        },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
        include: {
          student: {
            select: {
              id: true,
              name: true,
              avatarMedia: { select: avatarMediaSelect },
            },
          },
        },
      }),
      studentIds.length === 0
        ? Promise.resolve([])
        : this.prisma.routine.findMany({
            where: {
              authorId: trainerId,
              traineeId: { in: studentIds },
              status: 'ACTIVE',
              kind: 'ASSIGNED',
            },
            select: {
              id: true,
              name: true,
              traineeId: true,
              workouts: {
                where: {
                  OR: [
                    {
                      scheduledDate: {
                        gte: new Date(`${fromYmd}T00:00:00.000Z`),
                        lte: new Date(`${toYmd}T00:00:00.000Z`),
                      },
                    },
                    {
                      scheduledWeekday: { in: Array.from(weekdaysInRange) as never[] },
                      scheduledDate: null,
                    },
                  ],
                },
                select: {
                  id: true,
                  name: true,
                  modality: true,
                  runType: true,
                  scheduledDate: true,
                  scheduledWeekday: true,
                },
              },
            },
          }),
      studentIds.length === 0
        ? Promise.resolve([])
        : this.prisma.workoutSession.findMany({
            where: {
              traineeId: { in: studentIds },
              startedAt: { gte: rangeStart, lt: rangeEndExclusive },
              workoutId: { not: null },
            },
            select: {
              traineeId: true,
              workoutId: true,
              startedAt: true,
            },
          }),
      studentIds.length === 0
        ? Promise.resolve([])
        : this.prisma.workoutCompletion.findMany({
            where: {
              traineeId: { in: studentIds },
              completedOn: {
                gte: new Date(`${fromYmd}T00:00:00.000Z`),
                lte: new Date(`${toYmd}T00:00:00.000Z`),
              },
            },
            select: {
              id: true,
              traineeId: true,
              workoutId: true,
              completedOn: true,
            },
          }),
    ]);

    const detailedKeys = new Set(
      sessions.map((s) => {
        const localDate = formatYmdInTimeZone(s.startedAt, timezone);
        return `${s.traineeId}:${s.workoutId}:${localDate}`;
      }),
    );

    const completionByKey = new Map<string, string>();
    for (const c of completions) {
      const ymd = c.completedOn.toISOString().slice(0, 10);
      completionByKey.set(`${c.traineeId}:${c.workoutId}:${ymd}`, c.id);
    }

    type Proposed = {
      studentId: string;
      studentName: string;
      studentAvatar: ReturnType<MediaService['buildAvatarView']>;
      routineId: string;
      routineName: string;
      workoutId: string;
      workoutName: string;
      modality: string;
      runType: string | null;
      scheduleSource: 'DATE' | 'WEEKDAY';
      scheduledDate: string | null;
      scheduledWeekday: WorkoutWeekday | null;
      /** Quick-check or detailed session for that day. */
      isCompleted: boolean;
      /** Detailed WorkoutSession (sets / run metrics) exists for that day. */
      hasDetailedSession: boolean;
      /** Present when a quick-check completion exists. */
      completionId: string | null;
      /** @deprecated Prefer isCompleted. */
      hasCompletedStrengthSession: boolean;
    };

    const buildProposed = (
      student: { id: string; name: string },
      avatar: ReturnType<MediaService['buildAvatarView']>,
      routine: { id: string; name: string },
      workout: {
        id: string;
        name: string;
        modality: string;
        runType: string | null;
        scheduledWeekday: string | null;
      },
      ymd: string,
      scheduleSource: 'DATE' | 'WEEKDAY',
      scheduledDate: string | null,
      scheduledWeekday: WorkoutWeekday | null,
    ): Proposed => {
      const key = `${student.id}:${workout.id}:${ymd}`;
      const completionId = completionByKey.get(key) ?? null;
      const hasDetailedSession = detailedKeys.has(key);
      const isCompleted = Boolean(completionId) || hasDetailedSession;
      return {
        studentId: student.id,
        studentName: student.name,
        studentAvatar: avatar,
        routineId: routine.id,
        routineName: routine.name,
        workoutId: workout.id,
        workoutName: workout.name,
        modality: workout.modality,
        runType: workout.runType,
        scheduleSource,
        scheduledDate,
        scheduledWeekday,
        isCompleted,
        hasDetailedSession,
        completionId,
        hasCompletedStrengthSession: workout.modality === 'STRENGTH' && isCompleted,
      };
    };

    const proposedByDate = new Map<string, Proposed[]>();
    for (const d of days) {
      proposedByDate.set(d, []);
    }

    for (const routine of routines) {
      const student = studentById.get(routine.traineeId);
      if (!student) continue;
      const avatar = this.mediaService.buildAvatarView(
        student.avatarMedia?.status === 'ACTIVE'
          ? { id: student.avatarMedia.id, mimeType: student.avatarMedia.mimeType }
          : null,
      );

      for (const workout of routine.workouts) {
        if (workout.scheduledDate) {
          const ymd = workout.scheduledDate.toISOString().slice(0, 10);
          if (!proposedByDate.has(ymd)) continue;
          proposedByDate.get(ymd)!.push(
            buildProposed(student, avatar, routine, workout, ymd, 'DATE', ymd, null),
          );
          continue;
        }

        if (workout.scheduledWeekday) {
          for (const d of days) {
            if (weekdayByDate.get(d) !== workout.scheduledWeekday) continue;
            proposedByDate.get(d)!.push(
              buildProposed(
                student,
                avatar,
                routine,
                workout,
                d,
                'WEEKDAY',
                null,
                workout.scheduledWeekday as WorkoutWeekday,
              ),
            );
          }
        }
      }
    }

    const classesByDate = new Map<string, ReturnType<CalendarService['serializeClass']>[]>();
    for (const d of days) {
      classesByDate.set(d, []);
    }
    for (const row of classes) {
      const ymd = formatYmdInTimeZone(row.startsAt, timezone);
      if (!classesByDate.has(ymd)) continue;
      classesByDate.get(ymd)!.push(this.serializeClass(row));
    }

    return {
      timezone,
      from: fromYmd,
      to: toYmd,
      days: days.map((date) => ({
        date,
        inPersonClasses: classesByDate.get(date) ?? [],
        proposedWorkouts: proposedByDate.get(date) ?? [],
      })),
    };
  }

  private serializeClass(row: ClassWithStudent) {
    return {
      id: row.id,
      trainerId: row.trainerId,
      studentId: row.studentId,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      status: row.status,
      title: row.title,
      location: row.location,
      notes: row.notes,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      student: {
        id: row.student.id,
        name: row.student.name,
        avatar: this.mediaService.buildAvatarView(
          row.student.avatarMedia?.status === 'ACTIVE'
            ? { id: row.student.avatarMedia.id, mimeType: row.student.avatarMedia.mimeType }
            : null,
        ),
      },
    };
  }

  private async getTrainerTimezone(trainerId: string): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: trainerId },
      select: { timezone: true },
    });
    return user?.timezone || DEFAULT_TZ;
  }

  private parseAndAssertWindow(startsAtRaw: string, endsAtRaw: string): {
    startsAt: Date;
    endsAt: Date;
  } {
    const startsAt = new Date(startsAtRaw);
    const endsAt = new Date(endsAtRaw);
    this.assertValidClassWindow(startsAt, endsAt);
    return { startsAt, endsAt };
  }

  private assertValidClassWindow(startsAt: Date, endsAt: Date): void {
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Invalid startsAt/endsAt.',
      );
    }
    if (endsAt <= startsAt) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'endsAt must be greater than startsAt.',
      );
    }
    if (endsAt.getTime() - startsAt.getTime() > MAX_CLASS_DURATION_MS) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Class duration cannot exceed 8 hours.',
      );
    }
  }

  private normalizeToYmd(value: string): string {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const dt = new Date(trimmed);
    if (Number.isNaN(dt.getTime())) {
      throw new Error('INVALID_RANGE');
    }
    return dt.toISOString().slice(0, 10);
  }

  private resolveListRange(fromRaw: string, toRaw: string, maxDays: number): {
    fromYmd: string;
    toYmd: string;
  } {
    try {
      return assertDateWindow(this.normalizeToYmd(fromRaw), this.normalizeToYmd(toRaw), maxDays);
    } catch (error) {
      this.throwRangeError(error);
    }
  }

  private throwRangeError(error: unknown): never {
    const code = error instanceof Error ? error.message : 'INVALID_RANGE';
    if (code === 'RANGE_TOO_LARGE') {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'from/to window is too large.',
      );
    }
    if (code === 'INVALID_RANGE_ORDER') {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'to must be greater than or equal to from.',
      );
    }
    throw new AppException(
      HttpStatus.BAD_REQUEST,
      ErrorCode.VALIDATION_ERROR,
      'Invalid from/to range.',
    );
  }
}
