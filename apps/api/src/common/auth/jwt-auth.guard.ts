import { ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ErrorCode, type UserRole } from '@open-gym/domain';
import { Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import type { EnvConfig } from '../../config/env.schema';
import { PrismaService } from '../../database/prisma.service';
import { AppException } from '../errors/app.exception';
import { type AuthUser, IS_PUBLIC_KEY } from './decorators';

export const DEV_USER_EMAIL = 'dev@opengym.local';
export const DEV_USER_NAME = 'Dev User';
export const DEV_USER_ID_HEADER = 'x-dev-user-id';

/** Hash sintaticamente válido apenas para satisfazer o schema; login do usuário dev não é esperado. */
const DEV_PASSWORD_HASH = 'auth-disabled-dev-user';

interface RequestWithDevHeaders {
  headers: Record<string, string | string[] | undefined>;
  user?: AuthUser;
}

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private readonly reflector: Reflector,
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    if (this.configService.get('AUTH_DISABLED', { infer: true })) {
      const request = context.switchToHttp().getRequest<RequestWithDevHeaders>();
      request.user = await this.resolveDevUser(request.headers[DEV_USER_ID_HEADER]);
      return true;
    }

    return super.canActivate(context) as boolean | Promise<boolean>;
  }

  handleRequest<TUser>(err: unknown, user: TUser): TUser {
    if (err || !user) {
      throw new AppException(
        HttpStatus.UNAUTHORIZED,
        ErrorCode.UNAUTHORIZED,
        'Authentication required.',
      );
    }
    return user;
  }

  /**
   * Resolve a identidade usada no modo sem autenticação.
   *
   * Prioridade:
   * 1. header X-Dev-User-Id (permite alternar entre personal/aluno no frontend);
   * 2. DEV_USER_ID do ambiente;
   * 3. usuário dev padrão (dev@opengym.local), criado sob demanda com os dois papéis.
   */
  private async resolveDevUser(headerValue: string | string[] | undefined): Promise<AuthUser> {
    const rawHeader = Array.isArray(headerValue) ? headerValue[0] : headerValue;
    const configuredId = this.configService.get('DEV_USER_ID', { infer: true });
    const requestedId = (rawHeader?.trim() || configuredId?.trim()) ?? null;

    if (requestedId) {
      if (!isUUID(requestedId)) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          `${DEV_USER_ID_HEADER} must be a valid UUID.`,
        );
      }

      const user = await this.prisma.user.findUnique({
        where: { id: requestedId },
        select: {
          id: true,
          status: true,
          roles: { select: { role: true } },
        },
      });

      if (!user || user.status !== 'ACTIVE') {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Dev user not found or inactive.',
        );
      }

      return this.toAuthUser(user.id, user.roles);
    }

    const existing = await this.prisma.user.findUnique({
      where: { email: DEV_USER_EMAIL },
      select: {
        id: true,
        status: true,
        roles: { select: { role: true } },
      },
    });

    if (existing) {
      if (existing.status !== 'ACTIVE') {
        await this.prisma.user.update({
          where: { id: existing.id },
          data: { status: 'ACTIVE' },
        });
      }
      return this.toAuthUser(existing.id, existing.roles);
    }

    try {
      const created = await this.prisma.user.create({
        data: {
          name: DEV_USER_NAME,
          email: DEV_USER_EMAIL,
          passwordHash: DEV_PASSWORD_HASH,
          roles: {
            createMany: {
              data: [{ role: 'PERSONAL' }, { role: 'TRAINEE' }],
            },
          },
        },
        select: {
          id: true,
          roles: { select: { role: true } },
        },
      });
      return this.toAuthUser(created.id, created.roles);
    } catch (error) {
      // Corrida entre duas primeiras requisições: relê o usuário criado pela outra.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.prisma.user.findUnique({
          where: { email: DEV_USER_EMAIL },
          select: {
            id: true,
            roles: { select: { role: true } },
          },
        });
        if (raced) {
          return this.toAuthUser(raced.id, raced.roles);
        }
      }
      throw error;
    }
  }

  private toAuthUser(
    id: string,
    roles: Array<{ role: string }>,
  ): AuthUser {
    return {
      id,
      roles: roles.map((assignment) => assignment.role as UserRole),
    };
  }
}
