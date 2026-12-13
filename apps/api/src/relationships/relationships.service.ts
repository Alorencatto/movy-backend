import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/push.types';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { EmailDeliveryStatus, Prisma, StudentGoal, UserRole } from '@prisma/client';
import { generateOpaqueToken, normalizeEmail, sha256Hex } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import { EMAIL_PROVIDER, type EmailProvider } from '../email/email.types';
import { MediaService } from '../media/media.service';
import type {
  AcceptInvitationDto,
  CreateInvitationDto,
  ListStudentsQueryDto,
  ResendInvitationDto,
  UpdateStudentDto,
} from './dto/relationships.dto';
import { buildInvitationEmailContent } from './invitation-email.util';
import { daysSinceUtc } from './last-workout.util';

interface LinkCursor {
  acceptedAt: string;
  id: string;
}

const avatarMediaSelect = {
  id: true,
  mimeType: true,
  status: true,
} as const;

const studentProfileSelect = {
  status: true,
  studentName: true,
  inviteeEmail: true,
  whatsapp: true,
  birthDate: true,
  goal: true,
  goalNotes: true,
} as const;

@Injectable()
export class RelationshipsService {
  private readonly defaultInvitationTtlHours: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    configService: ConfigService<EnvConfig, true>,
    @Inject(EMAIL_PROVIDER) private readonly emailProvider: EmailProvider,
    private readonly mediaService: MediaService,
  ) {
    this.defaultInvitationTtlHours = configService.get('INVITATION_TTL_HOURS', { infer: true });
  }

  /**
   * Home/portfolio summary for the personal: counters + actionable alerts.
   * Inactivity uses session finishedAt (real execution time), threshold 7 days.
   */
  async getPortfolio(trainerId: string) {
    const inactivityDaysThreshold = 7;
    const now = new Date();
    const dayMs = 24 * 60 * 60 * 1000;
    const since7d = new Date(now.getTime() - 7 * dayMs);
    const since30d = new Date(now.getTime() - 30 * dayMs);

    const links = await this.prisma.trainerStudentLink.findMany({
      where: { trainerId, status: 'ACTIVE' },
      select: {
        studentId: true,
        whatsapp: true,
        studentName: true,
        student: { select: { id: true, name: true } },
      },
    });

    const studentIds = links.map((l) => l.studentId);
    const active = studentIds.length;

    if (active === 0) {
      return {
        inactivityDaysThreshold,
        totals: {
          active: 0,
          stalled: 0,
          withoutActivePlan: 0,
          adherence7dPercent: null,
          adherence30dPercent: null,
        },
        alerts: [],
      };
    }

    const [lastWorkoutByStudent, activePlanRows, trained7d, trained30d] = await Promise.all([
      this.getLastWorkoutAtByTraineeIds(studentIds),
      this.prisma.routine.findMany({
        where: {
          traineeId: { in: studentIds },
          kind: 'ASSIGNED',
          status: 'ACTIVE',
        },
        select: { traineeId: true },
        distinct: ['traineeId'],
      }),
      this.prisma.workoutSession.findMany({
        where: {
          traineeId: { in: studentIds },
          finishedAt: { gte: since7d },
        },
        select: { traineeId: true },
        distinct: ['traineeId'],
      }),
      this.prisma.workoutSession.findMany({
        where: {
          traineeId: { in: studentIds },
          finishedAt: { gte: since30d },
        },
        select: { traineeId: true },
        distinct: ['traineeId'],
      }),
    ]);

    const withActivePlan = new Set(activePlanRows.map((r) => r.traineeId));
    const trained7dSet = new Set(trained7d.map((r) => r.traineeId));
    const trained30dSet = new Set(trained30d.map((r) => r.traineeId));

    type Alert = {
      studentId: string;
      name: string;
      whatsapp: string | null;
      kind: 'INACTIVE' | 'NO_ACTIVE_PLAN';
      lastWorkoutAt: string | null;
      daysSinceLastWorkout: number | null;
    };

    const alerts: Alert[] = [];
    let stalled = 0;
    let withoutActivePlan = 0;

    for (const link of links) {
      const lastWorkoutAt = lastWorkoutByStudent.get(link.studentId) ?? null;
      const days = lastWorkoutAt ? daysSinceUtc(lastWorkoutAt, now) : null;
      const isStalled = days === null || days >= inactivityDaysThreshold;
      const hasPlan = withActivePlan.has(link.studentId);
      const name = link.studentName?.trim() || link.student.name;

      if (isStalled) stalled += 1;
      if (!hasPlan) withoutActivePlan += 1;

      if (!hasPlan) {
        alerts.push({
          studentId: link.studentId,
          name,
          whatsapp: link.whatsapp,
          kind: 'NO_ACTIVE_PLAN',
          lastWorkoutAt: lastWorkoutAt?.toISOString() ?? null,
          daysSinceLastWorkout: days,
        });
      } else if (isStalled) {
        alerts.push({
          studentId: link.studentId,
          name,
          whatsapp: link.whatsapp,
          kind: 'INACTIVE',
          lastWorkoutAt: lastWorkoutAt?.toISOString() ?? null,
          daysSinceLastWorkout: days,
        });
      }
    }

    alerts.sort((a, b) => {
      if (a.kind !== b.kind) {
        return a.kind === 'NO_ACTIVE_PLAN' ? -1 : 1;
      }
      const da = a.daysSinceLastWorkout ?? Number.POSITIVE_INFINITY;
      const db = b.daysSinceLastWorkout ?? Number.POSITIVE_INFINITY;
      return db - da;
    });

    const pct = (count: number) => Math.round((count / active) * 100);

    return {
      inactivityDaysThreshold,
      totals: {
        active,
        stalled,
        withoutActivePlan,
        adherence7dPercent: pct(trained7dSet.size),
        adherence30dPercent: pct(trained30dSet.size),
      },
      alerts: alerts.slice(0, 50),
    };
  }

  async hasActiveLink(trainerId: string, studentId: string): Promise<boolean> {
    const link = await this.prisma.trainerStudentLink.findFirst({
      where: {
        trainerId,
        studentId,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    if (link !== null) return true;
    return this.hasStudioCoachAccess(trainerId, studentId, 'active');
  }

  async assertActiveLink(trainerId: string, studentId: string): Promise<void> {
    const active = await this.hasActiveLink(trainerId, studentId);
    if (!active) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student link not found.');
    }
  }

  async hasOpenLink(trainerId: string, studentId: string): Promise<boolean> {
    const link = await this.prisma.trainerStudentLink.findFirst({
      where: { trainerId, studentId, status: { not: 'ENDED' } },
      select: { id: true },
    });
    if (link !== null) return true;
    return this.hasStudioCoachAccess(trainerId, studentId, 'open');
  }

  async assertOpenLink(trainerId: string, studentId: string): Promise<void> {
    if (!(await this.hasOpenLink(trainerId, studentId))) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student link not found.');
    }
  }

  /** Studio-aware alias used by new call sites; same rules as assertActiveLink. */
  async assertCoachCanAccessStudent(actorId: string, studentId: string): Promise<void> {
    await this.assertActiveLink(actorId, studentId);
  }

  /**
   * OWNER/ADMIN of a studio see all ACTIVE (or non-ENDED) studio students.
   * COACH only sees students where primaryCoachId === actorId.
   */
  private async hasStudioCoachAccess(
    actorId: string,
    studentId: string,
    mode: 'active' | 'open',
  ): Promise<boolean> {
    const studioStudents = await this.prisma.studioStudent.findMany({
      where: {
        studentId,
        status: mode === 'active' ? 'ACTIVE' : { not: 'ENDED' },
      },
      select: { studioId: true, primaryCoachId: true },
    });
    if (studioStudents.length === 0) return false;

    for (const row of studioStudents) {
      const membership = await this.prisma.studioMembership.findUnique({
        where: { studioId_userId: { studioId: row.studioId, userId: actorId } },
        select: { role: true },
      });
      if (!membership) continue;
      if (membership.role === 'OWNER' || membership.role === 'ADMIN') return true;
      if (membership.role === 'COACH' && row.primaryCoachId === actorId) return true;
    }
    return false;
  }

  async listStudentsAndInvitations(trainerId: string, query: ListStudentsQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<LinkCursor>(query.cursor) : null;
    const now = new Date();

    const links = await this.prisma.trainerStudentLink.findMany({
      where: {
        trainerId,
        status: query.status === 'ALL' ? { not: 'ENDED' } : query.status ?? 'ACTIVE',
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
        acceptedAt: true,
        ...studentProfileSelect,
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });

    const lastWorkoutByStudent = await this.getLastWorkoutAtByTraineeIds(
      links.map((l) => l.student.id),
    );

    const paginated = buildPaginatedResponse(
      links.map((l) => {
        const lastWorkoutAt = lastWorkoutByStudent.get(l.student.id) ?? null;
        return {
          linkId: l.id,
          studentId: l.student.id,
          ...this.studentProfileView(l),
          acceptedAt: l.acceptedAt.toISOString(),
          lastWorkoutAt: lastWorkoutAt?.toISOString() ?? null,
          daysSinceLastWorkout: lastWorkoutAt ? daysSinceUtc(lastWorkoutAt, now) : null,
          avatar: this.mediaService.buildAvatarView(this.activeAvatar(l.student.avatarMedia)),
        };
      }),
      limit,
      (last) => ({ acceptedAt: last.acceptedAt, id: last.linkId }),
    );

    const pendingInvitations = await this.prisma.invitation.findMany({
      where: {
        trainerId,
        revokedAt: null,
        acceptedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        expiresAt: true,
        createdAt: true,
        studentName: true,
        goal: true,
        inviteeEmail: true,
        lastEmailSentAt: true,
        emailDeliveryStatus: true,
      },
    });

    return {
      ...paginated,
      pendingInvitations: pendingInvitations.map((inv) => this.serializePendingInvitation(inv)),
    };
  }

  async createInvitation(trainerId: string, dto: CreateInvitationDto) {
    const ttlHours = dto.expiresInHours ?? this.defaultInvitationTtlHours;
    const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
    const token = generateOpaqueToken(32);
    const tokenHash = sha256Hex(token);
    const profileData = this.studentProfileData(dto);
    const inviteeEmail = profileData.inviteeEmail ?? null;

    const invitation = await this.prisma.$transaction(async (tx) => {
      await this.assertActiveInviteParticipants(tx, [trainerId]);
      return tx.invitation.create({
        data: {
          trainerId,
          tokenHash,
          expiresAt,
          ...profileData,
          inviteeEmail,
          emailDeliveryStatus: inviteeEmail ? EmailDeliveryStatus.PENDING : EmailDeliveryStatus.SKIPPED,
        },
        select: {
          id: true,
          expiresAt: true,
          createdAt: true,
          inviteeEmail: true,
          lastEmailSentAt: true,
          emailDeliveryStatus: true,
        },
      });
    });

    let emailDeliveryStatus = invitation.emailDeliveryStatus;
    let lastEmailSentAt = invitation.lastEmailSentAt;

    if (inviteeEmail) {
      const delivery = await this.deliverInvitationEmail(trainerId, inviteeEmail, token, expiresAt);
      emailDeliveryStatus = delivery.status;
      lastEmailSentAt = delivery.sentAt;
      await this.prisma.invitation.update({
        where: { id: invitation.id },
        data: {
          emailDeliveryStatus,
          lastEmailSentAt,
        },
      });
    }

    return {
      id: invitation.id,
      token,
      expiresAt: invitation.expiresAt.toISOString(),
      createdAt: invitation.createdAt.toISOString(),
      inviteeEmail,
      emailDeliveryStatus,
      lastEmailSentAt: lastEmailSentAt ? lastEmailSentAt.toISOString() : null,
    };
  }

  async resendInvitation(trainerId: string, invitationId: string, dto: ResendInvitationDto) {
    const invitation = await this.prisma.invitation.findFirst({
      where: {
        id: invitationId,
        trainerId,
      },
      select: {
        id: true,
        expiresAt: true,
        revokedAt: true,
        acceptedAt: true,
        inviteeEmail: true,
        createdAt: true,
      },
    });

    if (!invitation) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Invitation not found.');
    }

    if (invitation.acceptedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.INVITATION_ALREADY_USED,
        'Accepted invitation cannot be resent.',
      );
    }

    if (invitation.revokedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.INVITATION_REVOKED,
        'Revoked invitation cannot be resent.',
      );
    }

    if (invitation.expiresAt <= new Date()) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.INVITATION_EXPIRED,
        'Expired invitation cannot be resent.',
      );
    }

    const inviteeEmail = dto.email
      ? normalizeEmail(dto.email)
      : invitation.inviteeEmail
        ? normalizeEmail(invitation.inviteeEmail)
        : null;

    if (!inviteeEmail) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'email is required to resend an invitation without inviteeEmail.',
      );
    }

    const token = generateOpaqueToken(32);
    const tokenHash = sha256Hex(token);
    const delivery = await this.deliverInvitationEmail(
      trainerId,
      inviteeEmail,
      token,
      invitation.expiresAt,
    );

    const updated = await this.prisma.invitation.update({
      where: {
        id: invitation.id,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: {
        tokenHash,
        inviteeEmail,
        emailDeliveryStatus: delivery.status,
        lastEmailSentAt: delivery.sentAt,
      },
      select: {
        id: true,
        expiresAt: true,
        createdAt: true,
        inviteeEmail: true,
        lastEmailSentAt: true,
        emailDeliveryStatus: true,
      },
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.INVITATION_ALREADY_USED,
          'Invitation is no longer available.',
        );
      }
      throw error;
    });

    return {
      id: updated.id,
      token,
      expiresAt: updated.expiresAt.toISOString(),
      createdAt: updated.createdAt.toISOString(),
      inviteeEmail: updated.inviteeEmail,
      emailDeliveryStatus: updated.emailDeliveryStatus,
      lastEmailSentAt: updated.lastEmailSentAt ? updated.lastEmailSentAt.toISOString() : null,
    };
  }

  async acceptInvitation(userId: string, dto: AcceptInvitationDto) {
    const tokenHash = sha256Hex(dto.token);
    const now = new Date();

    const invitation = await this.prisma.invitation.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        trainerId: true,
        studioId: true,
        expiresAt: true,
        revokedAt: true,
        acceptedBy: true,
        acceptedAt: true,
        studentName: true,
        inviteeEmail: true,
        whatsapp: true,
        birthDate: true,
        goal: true,
        goalNotes: true,
      },
    });

    if (!invitation) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.INVITATION_INVALID,
        'Invitation is invalid or unavailable.',
      );
    }

    if (invitation.trainerId === userId) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.INVITATION_SELF_ACCEPT,
        'You cannot accept your own invitation.',
      );
    }

    if (invitation.acceptedBy === userId) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.INVITATION_ALREADY_USED,
        'This invitation has already been accepted by your account.',
      );
    }

    if (invitation.acceptedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.INVITATION_ALREADY_USED,
        'Invitation has already been used.',
      );
    }

    if (invitation.revokedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.INVITATION_REVOKED,
        'Invitation has been revoked.',
      );
    }

    if (invitation.expiresAt <= now) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.INVITATION_EXPIRED,
        'Invitation has expired.',
      );
    }

    const link = await this.prisma.$transaction(async (tx) => {
      await this.assertActiveInviteParticipants(tx, [userId, invitation.trainerId]);
      // Atomic claim prevents concurrent acceptance race conditions
      const claimed = await tx.invitation.updateMany({
        where: {
          id: invitation.id,
          tokenHash,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          acceptedBy: userId,
          acceptedAt: now,
        },
      });

      if (claimed.count !== 1) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.INVITATION_ALREADY_USED,
          'Invitation is no longer available.',
        );
      }

      const existingLink = await tx.trainerStudentLink.findFirst({
        where: {
          trainerId: invitation.trainerId,
          studentId: userId,
          status: { not: 'ENDED' },
        },
        select: { id: true },
      });

      if (existingLink) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.LINK_ALREADY_EXISTS,
          'A link with this trainer already exists.',
        );
      }

      await tx.userRoleAssignment.upsert({
        where: {
          userId_role: {
            userId,
            role: UserRole.TRAINEE,
          },
        },
        create: {
          userId,
          role: UserRole.TRAINEE,
        },
        update: {},
      });

      const link = await tx.trainerStudentLink.create({
        data: {
          trainerId: invitation.trainerId,
          studentId: userId,
          status: 'ACTIVE',
          acceptedAt: now,
          studentName: invitation.studentName,
          inviteeEmail: invitation.inviteeEmail,
          whatsapp: invitation.whatsapp,
          birthDate: invitation.birthDate,
          goal: invitation.goal,
          goalNotes: invitation.goalNotes,
        },
        select: {
          id: true,
          trainerId: true,
          studentId: true,
          status: true,
          acceptedAt: true,
          trainer: {
            select: {
              id: true,
              name: true,
              avatarMedia: { select: avatarMediaSelect },
            },
          },
        },
      });

      if (invitation.studioId) {
        await tx.studioStudent.upsert({
          where: {
            studioId_studentId: {
              studioId: invitation.studioId,
              studentId: userId,
            },
          },
          create: {
            studioId: invitation.studioId,
            studentId: userId,
            primaryCoachId: invitation.trainerId,
            status: 'ACTIVE',
            acceptedAt: now,
          },
          update: {
            primaryCoachId: invitation.trainerId,
            status: 'ACTIVE',
            endedAt: null,
            acceptedAt: now,
          },
        });
      }

      return link;
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.LINK_ALREADY_EXISTS,
          'A link with this trainer already exists.',
        );
      }
      throw error;
    });

    const student = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } });
    await this.notifications.enqueue(link.trainerId, NotificationType.LINK_CREATED, {
      senderId: userId, traineeId: userId, title: `${student.name} entrou na sua turma`,
      message: 'Monte o primeiro treino',
    }, `link-created:${link.id}`);
    return {
      linkId: link.id,
      trainerId: link.trainerId,
      studentId: link.studentId,
      status: link.status,
      acceptedAt: link.acceptedAt.toISOString(),
      trainer: {
        id: link.trainer.id,
        name: link.trainer.name,
        avatar: this.mediaService.buildAvatarView(this.activeAvatar(link.trainer.avatarMedia)),
      },
    };
  }

  async listMyTrainers(studentId: string) {
    const links = await this.prisma.trainerStudentLink.findMany({
      where: {
        studentId,
        status: 'ACTIVE',
      },
      orderBy: [{ acceptedAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        acceptedAt: true,
        trainer: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });

    return {
      items: links.map((link) => ({
        linkId: link.id,
        trainerId: link.trainer.id,
        name: link.trainer.name,
        acceptedAt: link.acceptedAt.toISOString(),
        avatar: this.mediaService.buildAvatarView(this.activeAvatar(link.trainer.avatarMedia)),
      })),
    };
  }

  async revokeInvitation(trainerId: string, invitationId: string) {
    const invitation = await this.prisma.invitation.findFirst({
      where: {
        id: invitationId,
        trainerId,
      },
      select: {
        id: true,
        revokedAt: true,
        acceptedAt: true,
      },
    });

    if (!invitation) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Invitation not found.');
    }

    if (invitation.acceptedAt !== null) {
      throw new AppException(
        HttpStatus.CONFLICT,
        ErrorCode.INVITATION_ALREADY_USED,
        'Accepted invitation cannot be revoked.',
      );
    }

    if (invitation.revokedAt === null) {
      await this.prisma.invitation.update({
        where: { id: invitation.id },
        data: { revokedAt: new Date() },
      });
    }

    return { revoked: true };
  }

  async getStudentSummary(trainerId: string, studentId: string) {
    let link = await this.prisma.trainerStudentLink.findFirst({
      where: {
        trainerId,
        studentId,
        status: { not: 'ENDED' },
      },
      select: {
        id: true,
        acceptedAt: true,
        ...studentProfileSelect,
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });

    // OWNER/ADMIN (or primary COACH) may read via StudioStudent without a direct legacy link.
    if (!link && (await this.hasStudioCoachAccess(trainerId, studentId, 'open'))) {
      const studioStudent = await this.prisma.studioStudent.findFirst({
        where: {
          studentId,
          status: { not: 'ENDED' },
          OR: [
            { primaryCoachId: trainerId },
            {
              studio: {
                memberships: {
                  some: {
                    userId: trainerId,
                    role: { in: ['OWNER', 'ADMIN'] },
                  },
                },
              },
            },
          ],
        },
        select: { primaryCoachId: true },
      });
      if (studioStudent) {
        link = await this.prisma.trainerStudentLink.findFirst({
          where: {
            studentId,
            trainerId: studioStudent.primaryCoachId,
            status: { not: 'ENDED' },
          },
          select: {
            id: true,
            acceptedAt: true,
            ...studentProfileSelect,
            student: {
              select: {
                id: true,
                name: true,
                avatarMedia: { select: avatarMediaSelect },
              },
            },
          },
        });
      }
    }

    if (!link) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student not found.');
    }

    const lastWorkoutByStudent = await this.getLastWorkoutAtByTraineeIds([link.student.id]);
    const lastWorkoutAt = lastWorkoutByStudent.get(link.student.id) ?? null;

    return {
      id: link.student.id,
      ...this.studentProfileView(link),
      linkId: link.id,
      linkedAt: link.acceptedAt.toISOString(),
      lastWorkoutAt: lastWorkoutAt?.toISOString() ?? null,
      daysSinceLastWorkout: lastWorkoutAt ? daysSinceUtc(lastWorkoutAt) : null,
      avatar: this.mediaService.buildAvatarView(this.activeAvatar(link.student.avatarMedia)),
    };
  }

  async updateStudent(trainerId: string, studentId: string, dto: UpdateStudentDto) {
    const data = this.studentProfileData(dto);
    if (Object.values(data).every((value) => value === undefined)) {
      return this.getStudentSummary(trainerId, studentId);
    }
    const updated = await this.prisma.trainerStudentLink.updateMany({
      where: { trainerId, studentId, status: { not: 'ENDED' } },
      data,
    });
    if (updated.count === 0) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student not found.');
    }
    return this.getStudentSummary(trainerId, studentId);
  }

  async setStudentStatus(trainerId: string, studentId: string, status: 'ACTIVE' | 'INACTIVE') {
    const updated = await this.prisma.trainerStudentLink.updateMany({
      where: { trainerId, studentId, status: { not: 'ENDED' } },
      data: { status },
    });
    if (updated.count === 0) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student not found.');
    }
    return { status };
  }

  private async assertActiveInviteParticipants(tx: Prisma.TransactionClient, ids: string[]) {
    // Account deletion locks the user before clearing invitation and link data.
    const activeUsers = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users
      WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))}) AND status = 'ACTIVE'
      ORDER BY id FOR SHARE
    `;
    if (activeUsers.length !== ids.length) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.INVITATION_INVALID,
        'Invitation is invalid or unavailable.',
      );
    }
  }

  private studentProfileData(dto: UpdateStudentDto) {
    const { name, email, whatsapp, birthDate, goal, goalNotes } = dto;
    return {
      studentName: name,
      inviteeEmail: email == null ? email : normalizeEmail(email),
      whatsapp,
      birthDate: birthDate == null ? birthDate : new Date(birthDate),
      goal,
      goalNotes,
    };
  }

  private studentProfileView(link: Prisma.TrainerStudentLinkGetPayload<{
    select: typeof studentProfileSelect & { student: { select: { name: true } } };
  }>) {
    return {
      status: link.status,
      name: link.studentName ?? link.student.name,
      email: link.inviteeEmail,
      whatsapp: link.whatsapp,
      birthDate: link.birthDate?.toISOString().slice(0, 10) ?? null,
      goal: link.goal,
      goalNotes: link.goalNotes,
    };
  }

  private activeAvatar(
    media: { id: string; mimeType: string; status: string } | null | undefined,
  ): { id: string; mimeType: string } | null {
    if (!media || media.status !== 'ACTIVE') {
      return null;
    }
    return { id: media.id, mimeType: media.mimeType };
  }

  private async getLastWorkoutAtByTraineeIds(
    traineeIds: string[],
  ): Promise<Map<string, Date>> {
    const uniqueIds = Array.from(new Set(traineeIds));
    const map = new Map<string, Date>();
    if (uniqueIds.length === 0) {
      return map;
    }

    const rows = await this.prisma.workoutSession.groupBy({
      by: ['traineeId'],
      where: { traineeId: { in: uniqueIds } },
      _max: { finishedAt: true },
    });

    for (const row of rows) {
      if (row._max.finishedAt) {
        map.set(row.traineeId, row._max.finishedAt);
      }
    }

    return map;
  }

  async endLink(actorId: string, targetUserId: string) {
    const now = new Date();
    const link = await this.prisma.trainerStudentLink.findFirst({
      where: {
        status: { not: 'ENDED' },
        OR: [
          { trainerId: actorId, studentId: targetUserId },
          { studentId: actorId, trainerId: targetUserId },
        ],
      },
      select: { id: true, trainerId: true, studentId: true },
    });

    if (!link) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student link not found.');
    }

    const ended = await this.prisma.trainerStudentLink.updateMany({
      where: { id: link.id, status: { not: 'ENDED' } },
      data: {
        status: 'ENDED',
        endedAt: now,
      },
    });

    if (ended.count) {
      const actor = await this.prisma.user.findUniqueOrThrow({ where: { id: actorId }, select: { name: true } });
      await this.notifications.enqueue(targetUserId, NotificationType.LINK_ENDED, {
        senderId: actorId, traineeId: link.studentId,
        message: actorId === link.trainerId
          ? `${actor.name} encerrou o acompanhamento`
          : `${actor.name} saiu da sua turma`,
      }, `link-ended:${link.id}`);
    }

    return { ended: true, endedAt: now.toISOString() };
  }

  private serializePendingInvitation(inv: {
    id: string;
    expiresAt: Date;
    createdAt: Date;
    studentName: string | null;
    goal: StudentGoal | null;
    inviteeEmail: string | null;
    lastEmailSentAt: Date | null;
    emailDeliveryStatus: EmailDeliveryStatus;
  }) {
    return {
      id: inv.id,
      expiresAt: inv.expiresAt.toISOString(),
      createdAt: inv.createdAt.toISOString(),
      name: inv.studentName,
      goal: inv.goal,
      status: 'PENDING' as const,
      inviteeEmail: inv.inviteeEmail,
      emailDeliveryStatus: inv.emailDeliveryStatus,
      lastEmailSentAt: inv.lastEmailSentAt ? inv.lastEmailSentAt.toISOString() : null,
    };
  }

  private async deliverInvitationEmail(
    trainerId: string,
    inviteeEmail: string,
    token: string,
    expiresAt: Date,
  ): Promise<{ status: EmailDeliveryStatus; sentAt: Date }> {
    const trainer = await this.prisma.user.findUnique({
      where: { id: trainerId },
      select: { name: true },
    });
    const trainerName = trainer?.name?.trim() || 'Seu personal';
    const content = buildInvitationEmailContent({
      trainerName,
      token,
      expiresAt,
    });
    const sentAt = new Date();

    try {
      await this.emailProvider.send({
        to: inviteeEmail,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });
      return { status: EmailDeliveryStatus.SENT, sentAt };
    } catch {
      return { status: EmailDeliveryStatus.FAILED, sentAt };
    }
  }
}
