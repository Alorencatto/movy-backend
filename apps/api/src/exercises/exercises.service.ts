import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import type { Prisma } from '@prisma/client';
import { AppException } from '../common/errors/app.exception';
import { buildPaginatedResponse, decodeCursor } from '../common/pagination/cursor';
import { PrismaService } from '../database/prisma.service';
import type {
  CreateExerciseDto,
  ExerciseMuscleInputDto,
  ListExercisesQueryDto,
  UpdateExerciseDto,
} from './dto/exercises.dto';

interface ExerciseCursor {
  name: string;
  id: string;
}

const EXERCISE_SELECT = {
  id: true,
  ownerId: true,
  studioId: true,
  name: true,
  instructions: true,
  category: true,
  exerciseType: true,
  videoUrl: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  muscles: {
    select: {
      role: true,
      muscle: {
        select: {
          id: true,
          name: true,
          slug: true,
        },
      },
    },
  },
  media: {
    orderBy: { position: 'asc' as const },
    where: { mediaAsset: { status: 'ACTIVE', purpose: 'EXERCISE' } },
    select: {
      position: true,
      mediaAsset: {
        select: {
          id: true,
          mimeType: true,
          byteSize: true,
          source: true,
          license: true,
          attribution: true,
        },
      },
    },
  },
} satisfies Prisma.ExerciseSelect;

@Injectable()
export class ExercisesService {
  constructor(private readonly prisma: PrismaService) {}

  async listMuscles() {
    const muscles = await this.prisma.muscle.findMany({
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        slug: true,
      },
    });

    return { items: muscles };
  }

  async listExercises(userId: string, query: ListExercisesQueryDto) {
    const limit = query.limit ?? 20;
    const decoded = query.cursor ? decodeCursor<ExerciseCursor>(query.cursor) : null;
    const studioIds = await this.listMemberStudioIds(userId);

    if (query.scope === 'studio' && !query.studioId) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'studioId is required when scope=studio.',
      );
    }
    if (query.studioId && !studioIds.includes(query.studioId)) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Studio not found.');
    }

    const ownerFilter: Prisma.ExerciseWhereInput =
      query.scope === 'global'
        ? { ownerId: null, studioId: null }
        : query.scope === 'mine'
          ? { ownerId: userId, studioId: null }
          : query.scope === 'studio'
            ? { studioId: query.studioId }
            : {
                OR: [
                  { ownerId: null, studioId: null },
                  { ownerId: userId, studioId: null },
                  ...(studioIds.length > 0 ? [{ studioId: { in: studioIds } }] : []),
                ],
              };

    const where: Prisma.ExerciseWhereInput = {
      AND: [
        ownerFilter,
        { status: 'ACTIVE' },
        ...(query.category ? [{ category: query.category.trim().toLowerCase() }] : []),
        ...(query.exerciseType ? [{ exerciseType: query.exerciseType }] : []),
        ...(query.q
          ? [
              {
                searchText: {
                  contains: query.q.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(),
                },
              },
            ]
          : []),
        ...(query.muscle
          ? [
              {
                muscles: {
                  some: {
                    muscle: { slug: query.muscle.trim().toLowerCase() },
                  },
                },
              },
            ]
          : []),
        ...(query.hasMedia === true
          ? [
              {
                OR: [
                  { videoUrl: { not: null } },
                  {
                    media: {
                      some: { mediaAsset: { status: 'ACTIVE' as const, purpose: 'EXERCISE' as const } },
                    },
                  },
                ],
              },
            ]
          : query.hasMedia === false
            ? [
                {
                  AND: [
                    { OR: [{ videoUrl: null }, { videoUrl: '' }] },
                    {
                      NOT: {
                        media: {
                          some: {
                            mediaAsset: { status: 'ACTIVE' as const, purpose: 'EXERCISE' as const },
                          },
                        },
                      },
                    },
                  ],
                },
              ]
            : []),
        ...(decoded
          ? [
              {
                OR: [
                  { name: { gt: decoded.name } },
                  { name: decoded.name, id: { gt: decoded.id } },
                ],
              },
            ]
          : []),
      ],
    };

    const rows = await this.prisma.exercise.findMany({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      select: EXERCISE_SELECT,
    });

    return buildPaginatedResponse(
      rows.map((row) => this.serializeExercise(row)),
      limit,
      (last) => ({ name: last.name, id: last.id }),
    );
  }

  async createExercise(userId: string, dto: CreateExerciseDto) {
    await this.validateMuscles(dto.muscles);
    await this.validateVisibleMedia(userId, dto.mediaIds);
    if (dto.studioId) {
      await this.assertStudioMember(userId, dto.studioId);
    }

    const created = await this.prisma.exercise.create({
      data: {
        ownerId: userId,
        studioId: dto.studioId ?? null,
        name: dto.name.trim(),
        instructions: dto.instructions?.trim() || null,
        category: dto.category.trim().toLowerCase(),
        exerciseType: dto.exerciseType,
        videoUrl: dto.videoUrl?.trim() || null,
        ...(dto.muscles && dto.muscles.length > 0
          ? {
              muscles: {
                createMany: {
                  data: dto.muscles.map((m) => ({
                    muscleId: m.muscleId,
                    role: m.role,
                  })),
                },
              },
            }
          : {}),
        ...(dto.mediaIds && dto.mediaIds.length > 0
          ? {
              media: {
                createMany: {
                  data: dto.mediaIds.map((mediaAssetId, index) => ({
                    mediaAssetId,
                    position: index,
                  })),
                },
              },
            }
          : {}),
      },
      select: EXERCISE_SELECT,
    });

    return this.serializeExercise(created);
  }

  async updateExercise(userId: string, exerciseId: string, dto: UpdateExerciseDto) {
    const existing = await this.prisma.exercise.findFirst({
      where: { id: exerciseId, status: 'ACTIVE' },
      select: { id: true, ownerId: true },
    });

    if (!existing) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Exercise not found.');
    }

    if (existing.ownerId === null) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        ErrorCode.FORBIDDEN,
        'Global exercises cannot be modified.',
      );
    }

    if (existing.ownerId !== userId) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Exercise not found.');
    }

    await this.validateMuscles(dto.muscles);
    await this.validateVisibleMedia(userId, dto.mediaIds);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.muscles !== undefined) {
        await tx.exerciseMuscle.deleteMany({ where: { exerciseId } });
        if (dto.muscles.length > 0) {
          await tx.exerciseMuscle.createMany({
            data: dto.muscles.map((m) => ({
              exerciseId,
              muscleId: m.muscleId,
              role: m.role,
            })),
          });
        }
      }

      if (dto.mediaIds !== undefined) {
        await tx.exerciseMedia.deleteMany({ where: { exerciseId } });
        if (dto.mediaIds.length > 0) {
          await tx.exerciseMedia.createMany({
            data: dto.mediaIds.map((mediaAssetId, index) => ({
              exerciseId,
              mediaAssetId,
              position: index,
            })),
          });
        }
      }

      return tx.exercise.update({
        where: { id: exerciseId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.instructions !== undefined
            ? { instructions: dto.instructions.trim() || null }
            : {}),
          ...(dto.category !== undefined ? { category: dto.category.trim().toLowerCase() } : {}),
          ...(dto.exerciseType !== undefined ? { exerciseType: dto.exerciseType } : {}),
          ...(dto.videoUrl !== undefined
            ? { videoUrl: dto.videoUrl === null ? null : dto.videoUrl.trim() }
            : {}),
        },
        select: EXERCISE_SELECT,
      });
    });

    return this.serializeExercise(updated);
  }

  async assertExercisesVisibleToUser(userId: string, exerciseIds: string[]): Promise<void> {
    const uniqueIds = Array.from(new Set(exerciseIds));
    if (uniqueIds.length === 0) return;

    const studioIds = await this.listMemberStudioIds(userId);
    const visible = await this.prisma.exercise.findMany({
      where: {
        id: { in: uniqueIds },
        status: 'ACTIVE',
        OR: [
          { ownerId: null, studioId: null },
          { ownerId: userId },
          ...(studioIds.length > 0 ? [{ studioId: { in: studioIds } }] : []),
        ],
      },
      select: { id: true },
    });

    if (visible.length !== uniqueIds.length) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'One or more referenced exercises are unavailable.',
      );
    }
  }

  private async listMemberStudioIds(userId: string): Promise<string[]> {
    const rows = await this.prisma.studioMembership.findMany({
      where: { userId, studio: { status: 'ACTIVE' } },
      select: { studioId: true },
    });
    return rows.map((r) => r.studioId);
  }

  private async assertStudioMember(userId: string, studioId: string): Promise<void> {
    const membership = await this.prisma.studioMembership.findFirst({
      where: { userId, studioId, studio: { status: 'ACTIVE' } },
      select: { id: true },
    });
    if (!membership) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Studio not found.');
    }
  }

  private async validateMuscles(muscles?: ExerciseMuscleInputDto[]): Promise<void> {
    if (!muscles || muscles.length === 0) return;
    const uniqueIds = Array.from(new Set(muscles.map((m) => m.muscleId)));
    if (uniqueIds.length !== muscles.length) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'Duplicate muscle entries are not allowed.',
      );
    }

    const found = await this.prisma.muscle.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true },
    });

    if (found.length !== uniqueIds.length) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'One or more muscle IDs do not exist.',
      );
    }
  }

  private async validateVisibleMedia(userId: string, mediaIds?: string[]): Promise<void> {
    if (!mediaIds || mediaIds.length === 0) return;
    const found = await this.prisma.mediaAsset.findMany({
      where: {
        id: { in: mediaIds },
        status: 'ACTIVE',
        purpose: 'EXERCISE',
        OR: [{ ownerId: null }, { ownerId: userId }],
      },
      select: { id: true },
    });

    if (found.length !== mediaIds.length) {
      throw new AppException(
        HttpStatus.BAD_REQUEST,
        ErrorCode.VALIDATION_ERROR,
        'One or more media assets are unavailable.',
      );
    }
  }

  private serializeExercise(row: Prisma.ExerciseGetPayload<{ select: typeof EXERCISE_SELECT }>) {
    const origin: 'SYSTEM' | 'PERSONAL' | 'STUDIO' =
      row.studioId != null ? 'STUDIO' : row.ownerId == null ? 'SYSTEM' : 'PERSONAL';
    return {
      id: row.id,
      ownerId: row.ownerId,
      studioId: row.studioId,
      isGlobal: row.ownerId === null && row.studioId === null,
      origin,
      name: row.name,
      instructions: row.instructions,
      category: row.category,
      exerciseType: row.exerciseType,
      videoUrl: row.videoUrl,
      status: row.status,
      muscles: row.muscles.map((m) => ({
        id: m.muscle.id,
        name: m.muscle.name,
        slug: m.muscle.slug,
        role: m.role,
      })),
      media: row.media.map((em) => ({
        id: em.mediaAsset.id,
        mimeType: em.mediaAsset.mimeType,
        byteSize: em.mediaAsset.byteSize,
        position: em.position,
        source: em.mediaAsset.source,
        license: em.mediaAsset.license,
        attribution: em.mediaAsset.attribution,
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
