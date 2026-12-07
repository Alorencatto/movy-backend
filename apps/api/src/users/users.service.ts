import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode, type UserRole } from '@open-gym/domain';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../database/prisma.service';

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
}
