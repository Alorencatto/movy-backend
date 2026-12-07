import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ErrorCode, type UserRole } from '@open-gym/domain';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { AuthUser } from '../common/auth/decorators';
import { AppException } from '../common/errors/app.exception';
import type { EnvConfig } from '../config/env.schema';
import { PrismaService } from '../database/prisma.service';

export interface JwtPayload {
  sub: string;
  roles: UserRole[];
  type: 'access';
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService<EnvConfig, true>,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get('JWT_ACCESS_SECRET', { infer: true }),
    });
  }

  async validate(payload: JwtPayload): Promise<AuthUser> {
    if (!payload?.sub || payload.type !== 'access') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'Invalid token.');
    }

    // Load fresh active user and roles from database rather than trusting stale token claims
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        status: true,
        roles: { select: { role: true } },
      },
    });

    if (!user || user.status !== 'ACTIVE') {
      throw new AppException(HttpStatus.UNAUTHORIZED, ErrorCode.UNAUTHORIZED, 'Session invalid.');
    }

    return {
      id: user.id,
      roles: user.roles.map((r) => r.role as UserRole),
    };
  }
}
