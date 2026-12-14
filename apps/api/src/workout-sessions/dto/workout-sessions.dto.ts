import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PlannedSetType, WorkoutSessionSource } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export { WorkoutSessionSource };

export class SubmitSessionSetDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  plannedSetId?: string | null;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(100)
  position!: number;

  @ApiProperty({ enum: PlannedSetType, default: PlannedSetType.WORK })
  @IsEnum(PlannedSetType)
  type!: PlannedSetType;

  @ApiPropertyOptional({ example: 10, minimum: 0, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  reps?: number | null;

  @ApiPropertyOptional({ example: 40, minimum: 0, nullable: true })
  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(5000)
  loadKg?: number | null;

  @ApiPropertyOptional({ example: null, minimum: 0, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(86400)
  durationSeconds?: number | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  @IsOptional()
  @IsDateString()
  completedAt?: string | null;

  @ApiPropertyOptional({ example: 'Drop set até a falha', nullable: true, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string | null;
}

export class SubmitSessionExerciseDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  id!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  exerciseId!: string;

  @ApiProperty({ example: 'Agachamento' })
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  nameSnapshot!: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(200)
  position!: number;

  @ApiProperty({ type: [SubmitSessionSetDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SubmitSessionSetDto)
  sets!: SubmitSessionSetDto[];
}

export class SubmitWorkoutSessionDto {
  @ApiProperty({ format: 'uuid', description: 'Client-generated UUID for idempotent submission' })
  @IsUUID()
  id!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  workoutId!: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  routineRevision!: number;

  @ApiProperty({ example: 'Treino A' })
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  workoutNameSnapshot!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-07T10:00:00Z' })
  @IsDateString()
  startedAt!: string;

  @ApiProperty({ format: 'date-time', example: '2026-12-07T10:45:00Z' })
  @IsDateString()
  finishedAt!: string;

  @ApiPropertyOptional({ example: 'Treino concluído', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  feedback?: string | null;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 10, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  effortRating?: number | null;

  @ApiPropertyOptional({ example: 128, minimum: 30, maximum: 250, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(250)
  avgHeartRate?: number | null;

  @ApiPropertyOptional({ example: 171, minimum: 30, maximum: 250, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(250)
  maxHeartRate?: number | null;

  @ApiPropertyOptional({ example: 312, minimum: 0, maximum: 5000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5000)
  calories?: number | null;

  @ApiPropertyOptional({
    enum: WorkoutSessionSource,
    default: WorkoutSessionSource.PHONE,
    description: 'Where the session was recorded. Defaults to PHONE when omitted.',
  })
  @IsOptional()
  @IsEnum(WorkoutSessionSource)
  source?: WorkoutSessionSource;

  @ApiProperty({ type: [SubmitSessionExerciseDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SubmitSessionExerciseDto)
  exercises!: SubmitSessionExerciseDto[];
}

export class PatchWorkoutSessionDto {
  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  startedAt?: string;

  @ApiPropertyOptional({ format: 'date-time' })
  @IsOptional()
  @IsDateString()
  finishedAt?: string;

  @ApiPropertyOptional({ example: 'Ajuste de horário', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  feedback?: string | null;

  @ApiPropertyOptional({ type: 'integer', minimum: 1, maximum: 10, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  effortRating?: number | null;

  @ApiPropertyOptional({ example: 128, minimum: 30, maximum: 250, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(250)
  avgHeartRate?: number | null;

  @ApiPropertyOptional({ example: 171, minimum: 30, maximum: 250, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(250)
  maxHeartRate?: number | null;

  @ApiPropertyOptional({ example: 312, minimum: 0, maximum: 5000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5000)
  calories?: number | null;
}


export const effortRatingResponseProperty = {
  type: 'integer' as const,
  minimum: 1,
  maximum: 10,
  nullable: true,
};

export const sessionWithEffortSchema = {
  type: 'object' as const,
  required: ['id', 'effortRating', 'source', 'personalReply'],
  properties: {
    id: { type: 'string' as const, format: 'uuid' },
    effortRating: effortRatingResponseProperty,
    source: { type: 'string' as const, enum: Object.values(WorkoutSessionSource) },
    personalReply: {
      type: 'object' as const,
      nullable: true,
      properties: {
        body: { type: 'string' as const },
        senderId: { type: 'string' as const, format: 'uuid' },
        createdAt: { type: 'string' as const, format: 'date-time' },
      },
    },
  },
  additionalProperties: true,
};

export const workoutSessionsSummarySchema = {
  type: 'object' as const,
  required: ['strength', 'running', 'since'],
  properties: {
    strength: { type: 'integer' as const, minimum: 0 },
    running: { type: 'integer' as const, minimum: 0 },
    since: { type: 'string' as const, format: 'date-time', nullable: true },
  },
};

export const paginatedSessionsWithEffortSchema = {
  type: 'object' as const,
  required: ['items', 'nextCursor'],
  properties: {
    items: { type: 'array' as const, items: sessionWithEffortSchema },
    nextCursor: { type: 'string' as const, nullable: true },
  },
};
