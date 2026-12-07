import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ErrorCode, type UserRole } from '@open-gym/domain';
import { Prisma, UserRole as PrismaUserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { generateOpaqueToken, normalizeEmail, sha256Hex } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';
import type { LoginDto, LogoutDto, RefreshDto, RegisterDto } from './dto/auth.dto';

// Pre-computed dummy Argon2id hash for constant-time rejection when email does not exist
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

@Injectable()
export class AuthService {
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlDays: number;
  private readonly argon2Options: argon2.Options;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    configService: ConfigService<EnvConfig, true>,
  ) {
    this.accessTtlSeconds = configService.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
    this.refreshTtlDays = configService.get('REFRESH_TOKEN_TTL_DAYS', { infer: true });
    this.argon2Options = {
      type: argon2.argon2id,
      memoryCost: configService.get('ARGON2_MEMORY_COST', { infer: true }),
      timeCost: configService.get('ARGON2_TIME_COST', { infer: true }),
      parallelism: configService.get('ARGON2_PARALLELISM', { infer: true }),
    };
  }

  async register(dto: RegisterDto) {
    const email = normalizeEmail(dto.email);
    const roles: PrismaUserRole[] =
      dto.roles && dto.roles.length > 0 ? Array.from(new Set(dto.roles)) : [PrismaUserRole.TRAINEE];

    const passwordHash = await argon2.hash(dto.password, this.argon2Options);
    const refreshToken = generateOpaqueToken(32);
    const refreshTokenHash = sha256Hex(refreshToken);
    const expiresAt = new Date(Date.now() + this.refreshTtlDays * 24 * 60 * 60 * 1000);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            name: dto.name.trim(),
            email,
            passwordHash,
            roles: {
              createMany: {
                data: roles.map((role) => ({ role })),
              },
            },
          },
          select: {
            id: true,
            name: true,
            email: true,
            status: true,
            createdAt: true,
            roles: { select: { role: true } },
          },
        });

        await tx.refreshSession.create({
          data: {
            userId: user.id,
            tokenHash: refreshTokenHash,
            expiresAt,
          },
        });

        return user;
      });

      const userRoles = created.roles.map((r) => r.role as UserRole);
      const accessToken = await this.signAccessToken(created.id, userRoles);

      return {
        accessToken,
        refreshToken,
        tokenType: 'Bearer',
        expiresIn: this.accessTtlSeconds,
        user: {
          id: created.id,
          name: created.name,
          email: created.email,
          status: created.status,
          roles: userRoles,
          createdAt: created.createdAt.toISOString(),
        },
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new AppException(
          HttpStatus.CONFLICT,
          ErrorCode.EMAIL_ALREADY_IN_USE,
          'Unable to complete registration with this email.',
        );
      }
      throw error;
    }
  }

  async login(dto: LoginDto) {
    const email = normalizeEmail(dto.email);

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        status: true,
        createdAt: true,
        roles: { select: { role: true } },
      },
    });

    const hashToVerify = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    let passwordMatches = false;
    try {
      passwordMatches = await argon2.verify(hashToVerify, dto.password);
    } catch {
      passwordMatches = false;
    }

    if (!user || !passwordMatches || user.status !== 'ACTIVE') {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.INVALID_CREDENTIALS,
        'Invalid email or password.',
      );
    }

    const refreshToken = generateOpaqueToken(32);
    const refreshTokenHash = sha256Hex(refreshToken);
    const expiresAt = new Date(Date.now() + this.refreshTtlDays * 24 * 60 * 60 * 1000);

    await this.prisma.refreshSession.create({
      data: {
        userId: user.id,
        tokenHash: refreshTokenHash,
        expiresAt,
      },
    });

    const userRoles = user.roles.map((r) => r.role as UserRole);
    const accessToken = await this.signAccessToken(user.id, userRoles);

    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: this.accessTtlSeconds,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        status: user.status,
        roles: userRoles,
        createdAt: user.createdAt.toISOString(),
      },
    };
  }

  async refresh(dto: RefreshDto) {
    const tokenHash = sha256Hex(dto.refreshToken);
    const now = new Date();

    const existing = await this.prisma.refreshSession.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: {
            id: true,
            status: true,
            roles: { select: { role: true } },
          },
        },
      },
    });

    if (!existing) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.UNAUTHORIZED,
        'Invalid refresh session.',
      );
    }

    // Reuse or revoked token detection: revoke all active sessions for this user
    if (existing.rotatedAt !== null || existing.revokedAt !== null) {
      await this.prisma.refreshSession.updateMany({
        where: { userId: existing.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.REFRESH_TOKEN_REUSED,
        'Refresh token is no longer valid.',
      );
    }

    if (existing.expiresAt <= now) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.TOKEN_EXPIRED,
        'Refresh session has expired.',
      );
    }

    if (existing.user.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'Account inactive.');
    }

    const newRefreshToken = generateOpaqueToken(32);
    const newRefreshHash = sha256Hex(newRefreshToken);
    const newSessionId = randomUUID();
    const newExpiresAt = new Date(Date.now() + this.refreshTtlDays * 24 * 60 * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.refreshSession.updateMany({
        where: {
          id: existing.id,
          rotatedAt: null,
          revokedAt: null,
        },
        data: {
          rotatedAt: now,
          revokedAt: now,
          replacedById: newSessionId,
        },
      });

      if (updated.count !== 1) {
        // Concurrent rotation attempt detected
        await tx.refreshSession.updateMany({
          where: { userId: existing.userId, revokedAt: null },
          data: { revokedAt: now },
        });
        throw new AppException(
          HttpStatus.UNAUTHORIZED,
          ErrorCode.REFRESH_TOKEN_REUSED,
          'Refresh token has already been used.',
        );
      }

      await tx.refreshSession.create({
        data: {
          id: newSessionId,
          userId: existing.userId,
          tokenHash: newRefreshHash,
          expiresAt: newExpiresAt,
        },
      });
    });

    const userRoles = existing.user.roles.map((r) => r.role as UserRole);
    const accessToken = await this.signAccessToken(existing.user.id, userRoles);

    return {
      accessToken,
      refreshToken: newRefreshToken,
      tokenType: 'Bearer',
      expiresIn: this.accessTtlSeconds,
    };
  }

  async logout(userId: string, dto: LogoutDto) {
    const now = new Date();
    if (dto.refreshToken) {
      const tokenHash = sha256Hex(dto.refreshToken);
      await this.prisma.refreshSession.updateMany({
        where: {
          userId,
          tokenHash,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
    } else {
      await this.prisma.refreshSession.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
    }

    return { success: true };
  }

  private async signAccessToken(userId: string, roles: UserRole[]): Promise<string> {
    return this.jwtService.signAsync(
      {
        sub: userId,
        roles,
        type: 'access',
      },
      {
        expiresIn: this.accessTtlSeconds,
      },
    );
  }
}
