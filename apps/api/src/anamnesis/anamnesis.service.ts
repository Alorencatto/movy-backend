import { HttpStatus, Injectable } from '@nestjs/common';
import { ErrorCode } from '@open-gym/domain';
import { type AnamnesisVersion, Prisma } from '@prisma/client';
import { AppException } from '../common/errors/app.exception';
import { PrismaService } from '../database/prisma.service';
import { type AnamnesisResponseDto, type SaveAnamnesisDto } from './anamnesis.dto';

@Injectable()
export class AnamnesisService {
  constructor(private readonly prisma: PrismaService) {}

  async get(studentId: string, trainerId?: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.assertAccess(tx, studentId, trainerId);
      const version = await tx.anamnesisVersion.findFirst({
        where: { studentId },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      });
      return version ? this.toResponse(version) : null;
    });
  }

  async save(studentId: string, dto: SaveAnamnesisDto, trainerId?: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.assertAccess(tx, studentId, trainerId);
      const version = await tx.anamnesisVersion.create({
        data: {
          studentId,
          updatedBy: trainerId ?? studentId,
          heightCm: dto.heightCm ?? null,
          weightKg: dto.weightKg ?? null,
          injuries: dto.injuries ?? null,
          conditions: dto.conditions ?? [],
          medications: dto.medications ?? null,
          surgeries: dto.surgeries ?? null,
          activityLevel: dto.activityLevel ?? null,
          parqAnswers: dto.parqAnswers ? { ...dto.parqAnswers } : Prisma.DbNull,
          notes: dto.notes ?? null,
        },
      });
      return this.toResponse(version);
    });
  }

  private async assertAccess(
    tx: Prisma.TransactionClient,
    studentId: string,
    trainerId?: string,
  ): Promise<void> {
    // Keep account deletion and link deactivation from racing with the questionnaire write.
    const students = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM users WHERE id = ${studentId}::uuid AND status = 'ACTIVE' FOR SHARE
    `;
    if (students.length === 0) {
      throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student not found.');
    }

    if (trainerId) {
      const links = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM trainer_student_links
        WHERE student_id = ${studentId}::uuid AND trainer_id = ${trainerId}::uuid AND status = 'ACTIVE'
        FOR SHARE
      `;
      if (links.length === 0) {
        throw new AppException(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, 'Student not found.');
      }
    }
  }

  private toResponse(version: AnamnesisVersion): AnamnesisResponseDto {
    return {
      heightCm: version.heightCm,
      weightKg: version.weightKg,
      injuries: version.injuries,
      conditions: version.conditions,
      medications: version.medications,
      surgeries: version.surgeries,
      activityLevel: version.activityLevel as AnamnesisResponseDto['activityLevel'],
      parqAnswers: version.parqAnswers as unknown as AnamnesisResponseDto['parqAnswers'],
      notes: version.notes,
      updatedAt: version.updatedAt.toISOString(),
      updatedBy: version.updatedBy,
    };
  }
}
