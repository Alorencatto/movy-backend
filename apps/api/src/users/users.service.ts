import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode, type UserRole } from '@open-gym/domain';
import { generateOpaqueToken, normalizeEmail, sha256Hex } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../database/prisma.service';
import { anonymizedDeletedEmail, anonymizedDeletedName } from './account-deletion.util';
import type { DeleteAccountDto } from './dto/users.dto';

export interface UserProfileView {
  id: string;
  name: string;
  email: string;
  status: string;
  roles: UserRole[];
  createdAt: string;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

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
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'User not active.');
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      status: user.status,
      roles: user.roles.map((r) => r.role as UserRole),
      createdAt: user.createdAt.toISOString(),
    };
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
        },
      });
    });

    return { deleted: true };
  }
}
