import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorCode } from '@open-gym/domain';
import { EmailDeliveryStatus, UserRole } from '@prisma/client';
import { generateOpaqueToken, normalizeEmail, sha256Hex } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import type { CursorPaginationQueryDto } from '../common/pagination/pagination-query.dto';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import { EMAIL_PROVIDER, type EmailProvider } from '../email/email.types';
import { MediaService } from '../media/media.service';
import type {
  AcceptInvitationDto,
  CreateInvitationDto,
  ResendInvitationDto,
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

@Injectable()
export class RelationshipsService {
  private readonly defaultInvitationTtlHours: number;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService<EnvConfig, true>,
    @Inject(EMAIL_PROVIDER) private readonly emailProvider: EmailProvider,
    private readonly mediaService: MediaService,
  ) {
    this.defaultInvitationTtlHours = configService.get('INVITATION_TTL_HOURS', { infer: true });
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
    return link !== null;
  }

  async assertActiveLink(trainerId: string, studentId: string): Promise<void> {
    const active = await this.hasActiveLink(trainerId, studentId);
    if (!active) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student link not found.');
    }
  }

  async listStudentsAndInvitations(trainerId: string, query: CursorPaginationQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<LinkCursor>(query.cursor) : null;
    const now = new Date();

    const links = await this.prisma.trainerStudentLink.findMany({
      where: {
        trainerId,
        status: 'ACTIVE',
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
          name: l.student.name,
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
    const inviteeEmail = dto.email ? normalizeEmail(dto.email) : null;

    const invitation = await this.prisma.invitation.create({
      data: {
        trainerId,
        tokenHash,
        expiresAt,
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
      where: { id: invitation.id },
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
        expiresAt: true,
        revokedAt: true,
        acceptedBy: true,
        acceptedAt: true,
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
      // Atomic claim prevents concurrent acceptance race conditions
      const claimed = await tx.invitation.updateMany({
        where: {
          id: invitation.id,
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

      const existingActiveLink = await tx.trainerStudentLink.findFirst({
        where: {
          trainerId: invitation.trainerId,
          studentId: userId,
          status: 'ACTIVE',
        },
        select: { id: true },
      });

      if (existingActiveLink) {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.LINK_ALREADY_EXISTS,
          'An active link with this trainer already exists.',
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

      return tx.trainerStudentLink.create({
        data: {
          trainerId: invitation.trainerId,
          studentId: userId,
          status: 'ACTIVE',
          acceptedAt: now,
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
    });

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
    const link = await this.prisma.trainerStudentLink.findFirst({
      where: {
        trainerId,
        studentId,
        status: 'ACTIVE',
      },
      select: {
        id: true,
        acceptedAt: true,
        student: {
          select: {
            id: true,
            name: true,
            avatarMedia: { select: avatarMediaSelect },
          },
        },
      },
    });

    if (!link) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student not found.');
    }

    const lastWorkoutByStudent = await this.getLastWorkoutAtByTraineeIds([link.student.id]);
    const lastWorkoutAt = lastWorkoutByStudent.get(link.student.id) ?? null;

    return {
      id: link.student.id,
      name: link.student.name,
      linkId: link.id,
      linkedAt: link.acceptedAt.toISOString(),
      lastWorkoutAt: lastWorkoutAt?.toISOString() ?? null,
      daysSinceLastWorkout: lastWorkoutAt ? daysSinceUtc(lastWorkoutAt) : null,
      avatar: this.mediaService.buildAvatarView(this.activeAvatar(link.student.avatarMedia)),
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
        status: 'ACTIVE',
        OR: [
          { trainerId: actorId, studentId: targetUserId },
          { studentId: actorId, trainerId: targetUserId },
        ],
      },
      select: { id: true },
    });

    if (!link) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Active link not found.');
    }

    await this.prisma.trainerStudentLink.update({
      where: { id: link.id },
      data: {
        status: 'ENDED',
        endedAt: now,
      },
    });

    return { ended: true, endedAt: now.toISOString() };
  }

  private serializePendingInvitation(inv: {
    id: string;
    expiresAt: Date;
    createdAt: Date;
    inviteeEmail: string | null;
    lastEmailSentAt: Date | null;
    emailDeliveryStatus: EmailDeliveryStatus;
  }) {
    return {
      id: inv.id,
      expiresAt: inv.expiresAt.toISOString(),
      createdAt: inv.createdAt.toISOString(),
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
