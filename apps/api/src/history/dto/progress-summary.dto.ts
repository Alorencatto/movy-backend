import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional } from 'class-validator';

export class ProgressSummaryQueryDto {
  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Início da janela (ISO-8601). Omitido com `to` → últimos 28 dias no fuso do aluno.',
  })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Fim da janela (ISO-8601). Omitido com `from` → últimos 28 dias no fuso do aluno.',
  })
  @IsOptional()
  @IsDateString()
  to?: string;
}

export const progressSummarySchema = {
  type: 'object' as const,
  required: [
    'studentId',
    'from',
    'to',
    'timezone',
    'strength',
    'running',
    'adherence',
    'attention',
    'lastSessionAt',
  ],
  properties: {
    studentId: { type: 'string' as const, format: 'uuid' },
    from: { type: 'string' as const, format: 'date-time' },
    to: { type: 'string' as const, format: 'date-time' },
    timezone: { type: 'string' as const, example: 'America/Sao_Paulo' },
    strength: {
      type: 'object' as const,
      properties: {
        sessions: { type: 'integer' as const },
        sets: { type: 'integer' as const },
        volumeKg: { type: 'number' as const },
        sessionsWithTarget: { type: 'integer' as const },
        previous: {
          type: 'object' as const,
          properties: {
            sessions: { type: 'integer' as const },
            volumeKg: { type: 'number' as const },
          },
        },
        volumeDeltaPct: { type: 'number' as const, nullable: true },
      },
    },
    running: {
      type: 'object' as const,
      properties: {
        sessions: { type: 'integer' as const },
        distanceMeters: { type: 'integer' as const },
        movingSeconds: { type: 'integer' as const },
        avgPaceSecPerKm: { type: 'integer' as const, nullable: true },
        previous: {
          type: 'object' as const,
          properties: {
            sessions: { type: 'integer' as const },
            distanceMeters: { type: 'integer' as const },
          },
        },
        distanceDeltaPct: { type: 'number' as const, nullable: true },
      },
    },
    adherence: {
      type: 'object' as const,
      properties: {
        planned: { type: 'integer' as const },
        completed: { type: 'integer' as const },
        pct: { type: 'number' as const, nullable: true },
        extraSessions: { type: 'integer' as const },
      },
    },
    attention: {
      type: 'array' as const,
      items: {
        type: 'object' as const,
        properties: {
          code: {
            type: 'string' as const,
            enum: ['NO_SESSION_7D', 'ADHERENCE_BELOW_50', 'VOLUME_DROP_20'],
          },
          daysSinceLastSession: { type: 'integer' as const },
        },
      },
    },
    lastSessionAt: { type: 'string' as const, format: 'date-time', nullable: true },
  },
};
