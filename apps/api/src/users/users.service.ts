import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode, type UserRole } from '@open-gym/domain';
import { generateOpaqueToken, normalizeEmail, sha256Hex } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../database/prisma.service';
import { type AvatarView, MediaService } from '../media/media.service';
import { anonymizedDeletedEmail, anonymizedDeletedName } from './account-deletion.util';
import type { DeleteAccountDto } from './dto/users.dto';

export interface UserProfileView {
  id: string;
  name: string;
  email: string;
  status: string;
  roles: UserRole[];
  createdAt: string;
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

    await this.prisma.$transaction(async (tx) => {
      await tx.refreshSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.trainerStudentLink.updateMany({
        where: {
          status: 'ACTIVE',
          OR: [{ trainerId: userId }, { studentId: userId }],
        },
        data: {
          status: 'ENDED',
          endedAt: now,
        },
      });

      await tx.invitation.updateMany({
        where: {
          trainerId: userId,
          revokedAt: null,
          acceptedAt: null,
        },
        data: { revokedAt: now },
      });

      await tx.shareLink.updateMany({
        where: {
          createdBy: userId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      await tx.devicePushToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });

      await tx.healthMetricSample.deleteMany({
        where: { traineeId: userId },
      });

      await tx.user.update({
        where: { id: userId },
        data: {
          status: 'DISABLED',
          name: anonymizedDeletedName(),
          email: anonymizedDeletedEmail(userId),
          passwordHash: scrambledPasswordHash,
          avatarMediaId: null,
        },
      });
    });

    return { deleted: true };
  }
}
