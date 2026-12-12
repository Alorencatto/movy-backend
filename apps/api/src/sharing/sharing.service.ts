import { MediaService } from '../media/media.service';
import { estimateWorkoutDurationMinutes } from '../routines/estimated-duration.util';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { generateOpaqueToken, sha256Hex } from '../common/crypto/crypto.util';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../database/prisma.service';
import { RelationshipsService } from '../relationships/relationships.service';
import { RoutinesService } from '../routines/routines.service';
import type { CreateShareLinkDto } from './dto/sharing.dto';

@Injectable()
export class SharingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly routinesService: RoutinesService,
    private readonly relationshipsService: RelationshipsService,
    private readonly mediaService: MediaService,
  ) {}

  async createShareLink(authorId: string, routineId: string, dto: CreateShareLinkDto) {
    await this.routinesService.assertAuthorAccess(authorId, routineId);

    const token = generateOpaqueToken(32);
    const tokenHash = sha256Hex(token);
    const expiresAt = dto.expiresInHours
      ? new Date(Date.now() + dto.expiresInHours * 60 * 60 * 1000)
      : null;

    const link = await this.prisma.shareLink.create({
      data: {
        routineId,
        tokenHash,
        expiresAt,
        createdBy: authorId,
      },
      select: {
        id: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    return {
      id: link.id,
      token,
      expiresAt: link.expiresAt ? link.expiresAt.toISOString() : null,
      createdAt: link.createdAt.toISOString(),
    };
  }

  async revokeShareLink(authorId: string, routineId: string, linkId: string) {
    await this.routinesService.assertAuthorAccess(authorId, routineId);

    const link = await this.prisma.shareLink.findFirst({
      where: {
        id: linkId,
        routineId,
      },
      select: { id: true, revokedAt: true },
    });

    if (!link) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Share link not found.');
    }

    if (link.revokedAt === null) {
      await this.prisma.shareLink.update({
        where: { id: link.id },
        data: { revokedAt: new Date() },
      });
    }

    return { revoked: true };
  }

  async getPublicRoutineByToken(token: string) {
    if (!token || token.length < 16 || token.length > 256) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Shared routine not found.');
    }

    const tokenHash = sha256Hex(token);
    const now = new Date();

    const shareLink = await this.prisma.shareLink.findUnique({
      where: { tokenHash },
      include: {
        routine: {
          include: {
            workouts: {
              orderBy: { position: 'asc' },
              include: {
                exercises: {
                  orderBy: { position: 'asc' },
                  include: {
                    exercise: {
                      select: {
                        name: true,
                        category: true,
                        exerciseType: true,
                        media: {
                          orderBy: { position: 'asc' },
                          where: {
                            mediaAsset: {
                              status: 'ACTIVE',
                              purpose: 'EXERCISE',
                              source: { not: 'profile_avatar' },
                              avatarForUsers: { none: {} },
                            },
                          },
                          select: {
                            mediaAsset: { select: { id: true, mimeType: true, ownerId: true } },
                          },
                        },
                      },
                    },
                    plannedSets: {
                      orderBy: { position: 'asc' },
                    },
                  },
                },
                segments: {
                  where: { parentId: null },
                  orderBy: { position: 'asc' },
                  include: {
                    children: {
                      orderBy: { position: 'asc' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (
      !shareLink ||
      shareLink.revokedAt !== null ||
      (shareLink.expiresAt !== null && shareLink.expiresAt <= now)
    ) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Shared routine not found.');
    }

    const { routine } = shareLink;
    if (routine.authorId !== routine.traineeId) {
      const active = await this.relationshipsService.hasActiveLink(
        routine.authorId,
        routine.traineeId,
      );
      if (!active) {
        throw new AppException(
          HttpStatus.NOT_FOUND,
          ErrorCode.NOT_FOUND,
          'Shared routine not found.',
        );
      }
    }

    // Only global or routine author media attached to the exercise may be shared.
    return {
      routineName: routine.name,
      revision: routine.revision,
      workouts: routine.workouts.map((w) => {
        const exercises = w.exercises.map((we) => ({
          name: we.exercise.name,
          category: we.exercise.category,
          exerciseType: we.exercise.exerciseType,
          position: we.position,
          restSeconds: we.restSeconds,
          groupKey: we.groupKey,
          notes: we.notes,
          media: we.exercise.media
            .filter(({ mediaAsset }) =>
              (mediaAsset.ownerId === null || mediaAsset.ownerId === routine.authorId) &&
              /^(image|video)\//.test(mediaAsset.mimeType),
            )
            .map(({ mediaAsset }) =>
              this.mediaService.buildPublicExerciseMediaView(mediaAsset, shareLink.expiresAt),
            ),
          plannedSets: we.plannedSets.map((ps) => ({
            position: ps.position,
            type: ps.type,
            targetReps: ps.targetReps,
            targetSeconds: ps.targetSeconds,
            targetLoadKg: ps.targetLoadKg !== null ? Number(ps.targetLoadKg) : null,
            restSeconds: ps.restSeconds,
          })),
        }));
        const segments = w.segments.map((segment) => ({
          position: segment.position,
          role: segment.role,
          repeatCount: segment.repeatCount,
          targetDistanceMeters: segment.targetDistanceMeters,
          targetDurationSeconds: segment.targetDurationSeconds,
          targetPaceSecPerKmMin: segment.targetPaceSecPerKmMin,
          targetPaceSecPerKmMax: segment.targetPaceSecPerKmMax,
          notes: segment.notes,
          children: segment.children.map((child) => ({
            position: child.position,
            role: child.role,
            repeatCount: child.repeatCount,
            targetDistanceMeters: child.targetDistanceMeters,
            targetDurationSeconds: child.targetDurationSeconds,
            targetPaceSecPerKmMin: child.targetPaceSecPerKmMin,
            targetPaceSecPerKmMax: child.targetPaceSecPerKmMax,
            notes: child.notes,
            children: [],
          })),
        }));
        return {
          name: w.name,
          position: w.position,
          modality: w.modality,
          runType: w.runType,
          scheduledDate: w.scheduledDate?.toISOString().slice(0, 10) ?? null,
          scheduledWeekday: w.scheduledWeekday,
          estimatedDurationMinutes: estimateWorkoutDurationMinutes({
            modality: w.modality,
            exercises,
            segments,
          }),
          exercises,
          segments,
        };
      }),
    };
  }
}
