import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode, type UserRole } from '@open-gym/domain';
import { generateOpaqueToken, normalizeEmail, sha256Hex } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../database/prisma.service';
import { type AvatarView, MediaService } from '../media/media.service';
import { anonymizedDeletedEmail, anonymizedDeletedName } from './account-deletion.util';
import type { DeleteAccountDto, UpdateMeDto } from './dto/users.dto';

export interface UserProfileView {
  id: string;
  name: string;
  email: string;
  status: string;
  roles: UserRole[];
  createdAt: string;
  timezone: string;
  cref: string | null;
  avatar: AvatarView | null;
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaService: MediaService,
  ) {}

  async getMe(userId: string): Promise<UserProfileView> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        timezone: true,
        cref: true,
        createdAt: true,
        roles: {
          select: { role: true },
        },
        avatarMedia: {
          select: { id: true, mimeType: true, status: true },
        },
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'User not active.');
    }

    return this.toProfileView(user);
  }

  async updateMe(userId: string, dto: UpdateMeDto): Promise<UserProfileView> {
    if (dto.name === undefined && dto.timezone === undefined && dto.cref === undefined) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Provide at least one field to update (name, timezone, and/or cref).',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'User not active.');
    }

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.timezone !== undefined ? { timezone: dto.timezone.trim() } : {}),
        ...(dto.cref !== undefined ? { cref: dto.cref } : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        timezone: true,
        cref: true,
        createdAt: true,
        roles: { select: { role: true } },
        avatarMedia: { select: { id: true, mimeType: true, status: true } },
      },
    });

    if (updated.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'User not active.');
    }

    return this.toProfileView(updated);
  }

  private toProfileView(user: {
    id: string;
    name: string;
    email: string;
    status: string;
    timezone: string;
    cref: string | null;
    createdAt: Date;
    roles: Array<{ role: string }>;
    avatarMedia: { id: string; mimeType: string; status: string } | null;
  }): UserProfileView {
    const avatarMedia =
      user.avatarMedia && user.avatarMedia.status === 'ACTIVE'
        ? { id: user.avatarMedia.id, mimeType: user.avatarMedia.mimeType }
        : null;

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      status: user.status,
      roles: user.roles.map((r) => r.role as UserRole),
      createdAt: user.createdAt.toISOString(),
      timezone: user.timezone,
      cref: user.cref,
      avatar: this.mediaService.buildAvatarView(avatarMedia),
    };
  }

  async setMyAvatar(
    userId: string,
    file: Express.Multer.File | undefined,
    mediaId?: string,
  ): Promise<UserProfileView> {
    const trimmedMediaId = mediaId?.trim();
    if (!file && !trimmedMediaId) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Provide a multipart file or mediaId.',
      );
    }
    if (file && trimmedMediaId) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Provide either a multipart file or mediaId, not both.',
      );
    }

    let nextMediaId: string;
    if (file) {
      const uploaded = await this.mediaService.uploadMedia(
        userId,
        file,
        { source: 'profile_avatar', license: 'proprietary' },
        { imagesOnly: true },
      );
      nextMediaId = uploaded.id;
    } else {
      const asset = await this.mediaService.assertOwnedActiveImage(trimmedMediaId!, userId);
      nextMediaId = asset.id;
    }

    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        status: true,
        avatarMediaId: true,
        avatarMedia: { select: { id: true, source: true, status: true } },
      },
    });
    if (!current || current.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'User not active.');
    }

    const previousAvatarId = current.avatarMediaId;
    await this.prisma.user.update({
      where: { id: userId },
      data: { avatarMediaId: nextMediaId },
    });

    if (
      previousAvatarId &&
      previousAvatarId !== nextMediaId &&
      current.avatarMedia?.source === 'profile_avatar' &&
      current.avatarMedia.status === 'ACTIVE'
    ) {
      await this.mediaService.softDeleteOwnedMedia(userId, previousAvatarId).catch(() => undefined);
    }

    return this.getMe(userId);
  }

  async clearMyAvatar(userId: string): Promise<UserProfileView> {
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        status: true,
        avatarMediaId: true,
        avatarMedia: { select: { id: true, source: true, status: true } },
      },
    });
    if (!current || current.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'User not active.');
    }

    if (current.avatarMediaId) {
      await this.prisma.user.update({
        where: { id: userId },
        data: { avatarMediaId: null },
      });
      if (
        current.avatarMedia?.source === 'profile_avatar' &&
        current.avatarMedia.status === 'ACTIVE'
      ) {
        await this.mediaService
          .softDeleteOwnedMedia(userId, current.avatarMedia.id)
          .catch(() => undefined);
      }
    }

    return this.getMe(userId);
  }

  async deleteMe(userId: string, dto: DeleteAccountDto): Promise<{ deleted: true }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        status: true,
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'User not active.');
    }

    if (normalizeEmail(user.email) !== normalizeEmail(dto.confirmEmail)) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'confirmEmail does not match the authenticated account email.',
      );
    }

    const now = new Date();
    const scrambledPasswordHash = `deleted:${sha256Hex(generateOpaqueToken(32))}`;

    const ownedStorageKeys = await this.prisma.$transaction(async (tx) => {
      await tx.passwordResetToken.deleteMany({
        where: { userId },
      });

      await tx.refreshSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });

      // Lock the account before purging questionnaires so a concurrent write cannot recreate one.
      await tx.user.update({
        where: { id: userId },
        data: {
          status: 'DISABLED',
          name: anonymizedDeletedName(),
          email: anonymizedDeletedEmail(userId),
          passwordHash: scrambledPasswordHash,
          avatarMediaId: null,
          cref: null,
        },
      });

      const ownedMedia = await tx.mediaAsset.findMany({
        where: { ownerId: userId },
        select: { id: true, storageKey: true },
      });
      const ownedMediaIds = ownedMedia.map((media) => media.id);

      await tx.trainerStudentLink.updateMany({
        where: {
          status: { not: 'ENDED' },
          OR: [{ trainerId: userId }, { studentId: userId }],
        },
        data: {
          status: 'ENDED',
          endedAt: now,
        },
      });

      const clearedStudentProfile = {
        studentName: null,
        inviteeEmail: null,
        whatsapp: null,
        birthDate: null,
        goal: null,
        goalNotes: null,
      };
      await tx.trainerStudentLink.updateMany({
        where: { studentId: userId },
        data: clearedStudentProfile,
      });
      await tx.invitation.updateMany({
        where: { acceptedBy: userId },
        data: clearedStudentProfile,
      });
      await tx.anamnesisVersion.deleteMany({ where: { studentId: userId } });

      await tx.invitation.updateMany({
        where: {
          trainerId: userId,
          revokedAt: null,
          acceptedAt: null,
        },
        data: { revokedAt: now, ...clearedStudentProfile },
      });

      await tx.shareLink.updateMany({
        where: {
          createdBy: userId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      await tx.notificationPreference.deleteMany({ where: { userId } });

      await tx.devicePushToken.deleteMany({
        where: { userId },
      });

      await tx.outboxNotification.deleteMany({
        where: { userId, status: 'PENDING' },
      });

      // Delete chat messages sent by the user (#8 privacy policy)
      await tx.chatMessage.deleteMany({
        where: { senderId: userId },
      });

      // Delete health metric samples (#8)
      await tx.healthMetricSample.deleteMany({
        where: { traineeId: userId },
      });

      // Purge GPS routes from APP/MANUAL runs and purge STRAVA run metrics/connections (#8)
      const stravaSessions = await tx.workoutSession.findMany({
        where: {
          traineeId: userId,
          runData: { is: { source: 'STRAVA' } },
        },
        select: { id: true },
      });
      if (stravaSessions.length > 0) {
        const stravaSessionIds = stravaSessions.map((s) => s.id);
        await tx.sessionRun.deleteMany({
          where: { sessionId: { in: stravaSessionIds } },
        });
        await tx.workoutSession.updateMany({
          where: { id: { in: stravaSessionIds } },
          data: { runDataRemovedAt: now },
        });
      }

      await tx.sessionRun.updateMany({
        where: { session: { traineeId: userId } },
        data: {
          routePolyline: null,
          routeTrimmedMeters: null,
        },
      });

      await tx.externalActivity.deleteMany({
        where: { userId },
      });
      await tx.stravaConnection.deleteMany({
        where: { userId },
      });
      await tx.oauthState.deleteMany({
        where: { userId },
      });
      await tx.syncJob.deleteMany({
        where: { userId },
      });

      // Clear free-text notes/feedback on remaining anonymized workout records
      await tx.workoutSession.updateMany({
        where: { traineeId: userId, feedback: { not: null } },
        data: { feedback: null },
      });
      await tx.workoutCompletion.updateMany({
        where: { traineeId: userId, notes: { not: null } },
        data: { notes: null },
      });

      if (ownedMediaIds.length > 0) {
        await tx.exerciseMedia.deleteMany({
          where: { mediaAssetId: { in: ownedMediaIds } },
        });
        await tx.mediaAsset.updateMany({
          where: { id: { in: ownedMediaIds } },
          data: { status: 'DELETED' },
        });
      }
      return ownedMedia.map((media) => media.storageKey);
    });

    if (ownedStorageKeys.length > 0) {
      await this.mediaService.deleteStorageObjects(ownedStorageKeys);
    }

    return { deleted: true };
  }
}
