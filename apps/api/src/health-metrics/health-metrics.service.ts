import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../database/prisma.service';
import { RelationshipsService } from '../relationships/relationships.service';
import type { BatchHealthMetricsDto } from './dto/health-metrics.dto';

@Injectable()
export class HealthMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly relationshipsService: RelationshipsService,
  ) {}

  async ingestBatch(traineeId: string, dto: BatchHealthMetricsDto) {
    const sessionIds = Array.from(
      new Set(
        dto.samples
          .map((s) => s.sessionId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );

    if (sessionIds.length > 0) {
      const owned = await this.prisma.workoutSession.findMany({
        where: {
          id: { in: sessionIds },
          traineeId,
        },
        select: { id: true },
      });
      if (owned.length !== sessionIds.length) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'One or more sessionId values are invalid for this user.',
        );
      }
    }

    let created = 0;
    let reused = 0;

    for (const sample of dto.samples) {
      const recordedAt = new Date(sample.recordedAt);
      if (Number.isNaN(recordedAt.getTime())) {
        throw new AppException(
          HttpStatus.BAD_REQUEST,
          ErrorCode.VALIDATION_ERROR,
          'Invalid recordedAt.',
        );
      }

      const existingById = await this.prisma.healthMetricSample.findUnique({
        where: { id: sample.id },
        select: { id: true, traineeId: true },
      });
      if (existingById) {
        if (existingById.traineeId !== traineeId) {
          throw new AppException(
            HttpStatus.CONFLICT,
            ErrorCode.IDEMPOTENCY_CONFLICT,
            'Health metric id belongs to another user.',
          );
        }
        reused += 1;
        continue;
      }

      if (sample.rawRef) {
        const existingByRaw = await this.prisma.healthMetricSample.findUnique({
          where: {
            traineeId_source_rawRef: {
              traineeId,
              source: sample.source,
              rawRef: sample.rawRef,
            },
          },
          select: { id: true },
        });
        if (existingByRaw) {
          reused += 1;
          continue;
        }
      }

      await this.prisma.healthMetricSample.create({
        data: {
          id: sample.id,
          traineeId,
          type: sample.type,
          recordedAt,
          value: sample.value,
          unit: sample.unit.trim(),
          source: sample.source,
          sessionId: sample.sessionId ?? null,
          rawRef: sample.rawRef?.trim() || null,
        },
      });
      created += 1;
    }

    return { created, reused, total: dto.samples.length };
  }

  async listOwnSessionMetrics(userId: string, sessionId: string) {
    const session = await this.prisma.workoutSession.findFirst({
      where: { id: sessionId, traineeId: userId },
      select: { id: true },
    });
    if (!session) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Workout session not found.',
      );
    }
    return this.listSessionMetrics(sessionId);
  }

  async listStudentSessionMetrics(trainerId: string, studentId: string, sessionId: string) {
    await this.relationshipsService.assertActiveLink(trainerId, studentId);
    const session = await this.prisma.workoutSession.findFirst({
      where: { id: sessionId, traineeId: studentId },
      select: { id: true },
    });
    if (!session) {
      throw new AppException(
        HttpStatus.NOT_FOUND,
        ErrorCode.NOT_FOUND,
        'Workout session not found.',
      );
    }
    return this.listSessionMetrics(sessionId);
  }

  private async listSessionMetrics(sessionId: string) {
    const items = await this.prisma.healthMetricSample.findMany({
      where: { sessionId },
      orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        type: true,
        recordedAt: true,
        value: true,
        unit: true,
        source: true,
        sessionId: true,
        rawRef: true,
        createdAt: true,
      },
    });

    return {
      items: items.map((item) => ({
        id: item.id,
        type: item.type,
        recordedAt: item.recordedAt.toISOString(),
        value: item.value,
        unit: item.unit,
        source: item.source,
        sessionId: item.sessionId,
        rawRef: item.rawRef,
        createdAt: item.createdAt.toISOString(),
      })),
    };
  }
}
