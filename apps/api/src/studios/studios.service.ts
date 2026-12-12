import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode, UserRole } from '@open-gym/domain';
import {
  Prisma,
  StudioMemberRole,
  StudioStatus,
  StudioStudentStatus,
} from '@prisma/client';
import { generateOpaqueToken, normalizeEmail, sha256Hex } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import { PrismaService } from '../database/prisma.service';
import type {
  AddStudioMemberDto,
  CreateStudioDto,
  CreateStudioStudentInvitationDto,
  ListStudioStudentsQueryDto,
  UpdateStudioDto,
  UpdateStudioMemberDto,
  UpdateStudioStudentDto,
} from './dto/studios.dto';

interface StudentCursor {
  acceptedAt: string;
  id: string;
}

@Injectable()
export class StudiosService {
  constructor(private readonly prisma: PrismaService) {}

  async createStudio(userId: string, dto: CreateStudioDto) {
    await this.assertUserHasPersonalRole(userId);

    const studio = await this.prisma.$transaction(async (tx) => {
      const created = await tx.studio.create({
        data: {
          name: dto.name.trim(),
          memberships: {
            create: {
              userId,
              role: StudioMemberRole.OWNER,
            },
          },
        },
        select: {
          id: true,
          name: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          memberships: {
            where: { userId },
            select: { role: true },
            take: 1,
          },
        },
      });
      return created;
    });

    return this.serializeStudio(studio, studio.memberships[0]?.role ?? StudioMemberRole.OWNER);
  }

  async listMyStudios(userId: string) {
    const memberships = await this.prisma.studioMembership.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: {
        role: true,
        studio: {
          select: {
            id: true,
            name: true,
            status: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    return {
      items: memberships.map((m) => this.serializeStudio(m.studio, m.role)),
    };
  }

  async updateStudio(userId: string, studioId: string, dto: UpdateStudioDto) {
    await this.assertMembership(userId, studioId, [StudioMemberRole.OWNER, StudioMemberRole.ADMIN]);

    if (dto.name === undefined && dto.status === undefined) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Provide at least one field to update.',
      );
    }

    const updated = await this.prisma.studio.update({
      where: { id: studioId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
      },
      select: {
        id: true,
        name: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    const membership = await this.prisma.studioMembership.findUnique({
      where: { studioId_userId: { studioId, userId } },
      select: { role: true },
    });

    return this.serializeStudio(updated, membership!.role);
  }

  async listMembers(userId: string, studioId: string) {
    await this.assertMembership(userId, studioId, [
      StudioMemberRole.OWNER,
      StudioMemberRole.ADMIN,
      StudioMemberRole.COACH,
    ]);

    const members = await this.prisma.studioMembership.findMany({
      where: { studioId },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        role: true,
        createdAt: true,
        user: {
          select: { id: true, name: true, email: true, status: true },
        },
      },
    });

    return {
      items: members.map((m) => ({
        id: m.id,
        role: m.role,
        createdAt: m.createdAt.toISOString(),
        user: {
          id: m.user.id,
          name: m.user.name,
          email: m.user.email,
          status: m.user.status,
        },
      })),
    };
  }

  async addMember(actorId: string, studioId: string, dto: AddStudioMemberDto) {
    await this.assertMembership(actorId, studioId, [StudioMemberRole.OWNER, StudioMemberRole.ADMIN]);

    if (!dto.userId && !dto.email) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Provide userId or email.',
      );
    }
    if (dto.userId && dto.email) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Provide either userId or email, not both.',
      );
    }

    const role = dto.role ?? StudioMemberRole.COACH;
    if (role === StudioMemberRole.OWNER) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Cannot assign OWNER via add member; transfer ownership separately.',
      );
    }

    const user = dto.userId
      ? await this.prisma.user.findUnique({
          where: { id: dto.userId },
          select: {
            id: true,
            name: true,
            email: true,
            status: true,
            roles: { select: { role: true } },
          },
        })
      : await this.prisma.user.findUnique({
          where: { email: normalizeEmail(dto.email!) },
          select: {
            id: true,
            name: true,
            email: true,
            status: true,
            roles: { select: { role: true } },
          },
        });

    if (!user || user.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'User not found.');
    }

    if (!user.roles.some((r) => r.role === UserRole.PERSONAL)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Studio members must have the PERSONAL role.',
      );
    }

    try {
      const membership = await this.prisma.studioMembership.create({
        data: {
          studioId,
          userId: user.id,
          role,
        },
        select: {
          id: true,
          role: true,
          createdAt: true,
        },
      });

      return {
        id: membership.id,
        role: membership.role,
        createdAt: membership.createdAt.toISOString(),
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          status: user.status,
        },
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.LINK_ALREADY_EXISTS,
          'User is already a member of this studio.',
        );
      }
      throw error;
    }
  }

  async updateMember(
    actorId: string,
    studioId: string,
    memberUserId: string,
    dto: UpdateStudioMemberDto,
  ) {
    await this.assertMembership(actorId, studioId, [StudioMemberRole.OWNER, StudioMemberRole.ADMIN]);

    const membership = await this.prisma.studioMembership.findUnique({
      where: { studioId_userId: { studioId, userId: memberUserId } },
      select: { id: true, role: true },
    });
    if (!membership) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Membership not found.');
    }

    if (dto.remove) {
      if (membership.role === StudioMemberRole.OWNER) {
        const ownerCount = await this.prisma.studioMembership.count({
          where: { studioId, role: StudioMemberRole.OWNER },
        });
        if (ownerCount <= 1) {
          throw new AppException(
            HttpStatus.BAD_REQUEST,
            ErrorCode.VALIDATION_ERROR,
            'Cannot remove the last OWNER of the studio.',
          );
        }
      }
      await this.prisma.studioMembership.delete({ where: { id: membership.id } });
      return { removed: true as const };
    }

    if (dto.role === undefined) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Provide role or remove.',
      );
    }

    if (membership.role === StudioMemberRole.OWNER && dto.role !== StudioMemberRole.OWNER) {
      const ownerCount = await this.prisma.studioMembership.count({
        where: { studioId, role: StudioMemberRole.OWNER },
      });
      if (ownerCount <= 1) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Cannot demote the last OWNER of the studio.',
        );
      }
    }

    const updated = await this.prisma.studioMembership.update({
      where: { id: membership.id },
      data: { role: dto.role },
      select: {
        id: true,
        role: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true, status: true } },
      },
    });

    return {
      id: updated.id,
      role: updated.role,
      createdAt: updated.createdAt.toISOString(),
      user: updated.user,
    };
  }

  async createStudentInvitation(
    actorId: string,
    studioId: string,
    dto: CreateStudioStudentInvitationDto,
  ) {
    const membership = await this.assertMembership(actorId, studioId, [
      StudioMemberRole.OWNER,
      StudioMemberRole.ADMIN,
      StudioMemberRole.COACH,
    ]);

    const primaryCoachId = dto.primaryCoachId ?? actorId;
    if (
      membership.role === StudioMemberRole.COACH &&
      primaryCoachId !== actorId
    ) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'Coaches can only invite students assigned to themselves.',
      );
    }

    await this.assertMembership(primaryCoachId, studioId, [
      StudioMemberRole.OWNER,
      StudioMemberRole.ADMIN,
      StudioMemberRole.COACH,
    ]);

    const expiresInHours = dto.expiresInHours ?? 168;
    if (expiresInHours < 1 || expiresInHours > 720) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'expiresInHours must be between 1 and 720.',
      );
    }

    const token = generateOpaqueToken(32);
    const tokenHash = sha256Hex(token);
    const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000);
    const inviteeEmail = dto.email ? normalizeEmail(dto.email) : null;

    const invitation = await this.prisma.invitation.create({
      data: {
        trainerId: primaryCoachId,
        studioId,
        tokenHash,
        expiresAt,
        inviteeEmail,
        studentName: dto.name ?? null,
        emailDeliveryStatus: inviteeEmail ? 'PENDING' : 'SKIPPED',
      },
      select: {
        id: true,
        expiresAt: true,
        createdAt: true,
        inviteeEmail: true,
        emailDeliveryStatus: true,
        lastEmailSentAt: true,
        studioId: true,
        trainerId: true,
      },
    });

    return {
      id: invitation.id,
      token,
      expiresAt: invitation.expiresAt.toISOString(),
      createdAt: invitation.createdAt.toISOString(),
      inviteeEmail: invitation.inviteeEmail,
      emailDeliveryStatus: invitation.emailDeliveryStatus,
      lastEmailSentAt: invitation.lastEmailSentAt
        ? invitation.lastEmailSentAt.toISOString()
        : null,
      studioId: invitation.studioId,
      primaryCoachId: invitation.trainerId,
    };
  }

  async listStudents(actorId: string, studioId: string, query: ListStudioStudentsQueryDto) {
    const membership = await this.assertMembership(actorId, studioId, [
      StudioMemberRole.OWNER,
      StudioMemberRole.ADMIN,
      StudioMemberRole.COACH,
    ]);

    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<StudentCursor>(query.cursor) : null;

    let coachFilter: string | undefined;
    if (membership.role === StudioMemberRole.COACH) {
      coachFilter = actorId;
    } else if (query.coachId) {
      coachFilter = query.coachId;
    }

    const statusFilter =
      query.status === 'ALL'
        ? undefined
        : ((query.status ?? 'ACTIVE') as StudioStudentStatus);

    const rows = await this.prisma.studioStudent.findMany({
      where: {
        studioId,
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(coachFilter ? { primaryCoachId: coachFilter } : {}),
        ...(decoded
          ? {
              OR: [
                { acceptedAt: { lt: new Date(decoded.acceptedAt) } },
                {
                  acceptedAt: new Date(decoded.acceptedAt),
                  id: { lt: decoded.id },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        status: true,
        acceptedAt: true,
        endedAt: true,
        primaryCoachId: true,
        student: {
          select: { id: true, name: true, email: true, status: true },
        },
        primaryCoach: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    return buildPaginatedResponse(
      rows.map((row) => ({
        id: row.id,
        status: row.status,
        acceptedAt: row.acceptedAt.toISOString(),
        endedAt: row.endedAt ? row.endedAt.toISOString() : null,
        student: row.student,
        primaryCoach: row.primaryCoach,
      })),
      limit,
      (last) => ({
        acceptedAt: last.acceptedAt,
        id: last.id,
      }),
    );
  }

  async updateStudent(
    actorId: string,
    studioId: string,
    studentId: string,
    dto: UpdateStudioStudentDto,
  ) {
    await this.assertMembership(actorId, studioId, [StudioMemberRole.OWNER, StudioMemberRole.ADMIN]);

    const row = await this.prisma.studioStudent.findUnique({
      where: { studioId_studentId: { studioId, studentId } },
      select: { id: true, status: true, primaryCoachId: true },
    });
    if (!row || row.status === 'ENDED') {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Studio student not found.');
    }

    if (dto.primaryCoachId) {
      await this.assertMembership(dto.primaryCoachId, studioId, [
        StudioMemberRole.OWNER,
        StudioMemberRole.ADMIN,
        StudioMemberRole.COACH,
      ]);
    }

    if (dto.primaryCoachId === undefined && dto.status === undefined) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Provide primaryCoachId or status.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.studioStudent.update({
        where: { id: row.id },
        data: {
          ...(dto.primaryCoachId !== undefined ? { primaryCoachId: dto.primaryCoachId } : {}),
          ...(dto.status !== undefined
            ? {
                status: dto.status,
                endedAt: null,
              }
            : {}),
        },
        select: {
          id: true,
          status: true,
          acceptedAt: true,
          endedAt: true,
          primaryCoachId: true,
          student: { select: { id: true, name: true, email: true, status: true } },
          primaryCoach: { select: { id: true, name: true, email: true } },
        },
      });

      if (dto.primaryCoachId && dto.primaryCoachId !== row.primaryCoachId) {
        // Ensure a TrainerStudentLink exists with the new primary coach for chat/agenda 1:1.
        const existing = await tx.trainerStudentLink.findFirst({
          where: {
            trainerId: dto.primaryCoachId,
            studentId,
            status: { not: 'ENDED' },
          },
          select: { id: true },
        });
        if (!existing) {
          await tx.trainerStudentLink.create({
            data: {
              trainerId: dto.primaryCoachId,
              studentId,
              status: 'ACTIVE',
            },
          });
        }
      }

      return next;
    });

    return {
      id: updated.id,
      status: updated.status,
      acceptedAt: updated.acceptedAt.toISOString(),
      endedAt: updated.endedAt ? updated.endedAt.toISOString() : null,
      student: updated.student,
      primaryCoach: updated.primaryCoach,
    };
  }

  async migrateMyStudents(actorId: string, studioId: string) {
    const membership = await this.assertMembership(actorId, studioId, [StudioMemberRole.OWNER]);
    void membership;

    const links = await this.prisma.trainerStudentLink.findMany({
      where: { trainerId: actorId, status: 'ACTIVE' },
      select: { studentId: true, acceptedAt: true },
    });

    let created = 0;
    let skipped = 0;

    for (const link of links) {
      try {
        await this.prisma.studioStudent.create({
          data: {
            studioId,
            studentId: link.studentId,
            primaryCoachId: actorId,
            status: StudioStudentStatus.ACTIVE,
            acceptedAt: link.acceptedAt,
          },
        });
        created += 1;
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          skipped += 1;
          continue;
        }
        throw error;
      }
    }

    return { migrated: created, skipped, totalLinks: links.length };
  }

  async getDashboard(actorId: string, studioId: string) {
    const membership = await this.assertMembership(actorId, studioId, [
      StudioMemberRole.OWNER,
      StudioMemberRole.ADMIN,
      StudioMemberRole.COACH,
    ]);

    const coachFilter =
      membership.role === StudioMemberRole.COACH ? actorId : undefined;

    const students = await this.prisma.studioStudent.findMany({
      where: {
        studioId,
        status: { in: [StudioStudentStatus.ACTIVE, StudioStudentStatus.INACTIVE] },
        ...(coachFilter ? { primaryCoachId: coachFilter } : {}),
      },
      select: {
        studentId: true,
        primaryCoachId: true,
        status: true,
        primaryCoach: { select: { id: true, name: true } },
      },
    });

    const studentIds = students.map((s) => s.studentId);
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const trainedToday =
      studentIds.length === 0
        ? []
        : await this.prisma.workoutSession.findMany({
            where: {
              traineeId: { in: studentIds },
              startedAt: { gte: startOfDay },
            },
            select: { traineeId: true },
            distinct: ['traineeId'],
          });

    const trainedSet = new Set(trainedToday.map((t) => t.traineeId));

    const byCoach = new Map<
      string,
      { coachId: string; coachName: string; active: number; inactive: number; trainedToday: number }
    >();

    for (const student of students) {
      const key = student.primaryCoachId;
      const entry =
        byCoach.get(key) ??
        {
          coachId: student.primaryCoach.id,
          coachName: student.primaryCoach.name,
          active: 0,
          inactive: 0,
          trainedToday: 0,
        };
      if (student.status === 'ACTIVE') entry.active += 1;
      else entry.inactive += 1;
      if (trainedSet.has(student.studentId)) entry.trainedToday += 1;
      byCoach.set(key, entry);
    }

    const active = students.filter((s) => s.status === 'ACTIVE').length;
    const inactive = students.filter((s) => s.status === 'INACTIVE').length;
    const trainedTodayCount = trainedSet.size;
    const stalled = Math.max(0, active - trainedTodayCount);

    return {
      studioId,
      totals: {
        active,
        inactive,
        trainedToday: trainedTodayCount,
        stalled,
      },
      byCoach: Array.from(byCoach.values()),
    };
  }

  private serializeStudio(
    studio: {
      id: string;
      name: string;
      status: StudioStatus;
      createdAt: Date;
      updatedAt: Date;
    },
    role: StudioMemberRole,
  ) {
    return {
      id: studio.id,
      name: studio.name,
      status: studio.status,
      role,
      createdAt: studio.createdAt.toISOString(),
      updatedAt: studio.updatedAt.toISOString(),
    };
  }

  private async assertUserHasPersonalRole(userId: string): Promise<void> {
    const role = await this.prisma.userRoleAssignment.findUnique({
      where: { userId_role: { userId, role: UserRole.PERSONAL } },
      select: { userId: true },
    });
    if (!role) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'Only PERSONAL accounts can create a studio.',
      );
    }
  }

  private async assertMembership(
    userId: string,
    studioId: string,
    allowedRoles: StudioMemberRole[],
  ) {
    const studio = await this.prisma.studio.findUnique({
      where: { id: studioId },
      select: { id: true, status: true },
    });
    if (!studio || studio.status === 'DISABLED') {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Studio not found.');
    }

    const membership = await this.prisma.studioMembership.findUnique({
      where: { studioId_userId: { studioId, userId } },
      select: { role: true },
    });
    if (!membership || !allowedRoles.includes(membership.role)) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Studio not found.');
    }
    return membership;
  }
}
