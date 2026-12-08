import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PlannedSetType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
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

export class PlannedSetInputDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Existing planned set ID to preserve across revisions',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(100)
  position!: number;

  @ApiProperty({ enum: PlannedSetType, default: PlannedSetType.WORK })
  @IsEnum(PlannedSetType)
  type!: PlannedSetType;

  @ApiPropertyOptional({ example: 10, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  targetReps?: number | null;

  @ApiPropertyOptional({ example: 45, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(86400)
  targetSeconds?: number | null;

  @ApiPropertyOptional({ example: 40.5, minimum: 0 })
  @IsOptional()
  @IsNumber({ allowInfinity: false, allowNaN: false, maxDecimalPlaces: 2 })
  @Min(0)
  @Max(5000)
  targetLoadKg?: number | null;
}

export class WorkoutExerciseInputDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Existing workout-exercise ID to preserve across revisions',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  exerciseId!: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(200)
  position!: number;

  @ApiPropertyOptional({ example: 90, minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3600)
  restSeconds?: number | null;

  @ApiPropertyOptional({ example: 'Controlar a fase excêntrica.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;

  @ApiProperty({ type: [PlannedSetInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PlannedSetInputDto)
  plannedSets!: PlannedSetInputDto[];
}

export class WorkoutInputDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Existing workout ID to preserve across revisions' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Treino A', minLength: 1, maxLength: 150 })
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name!: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(100)
  position!: number;

  @ApiProperty({ type: [WorkoutExerciseInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkoutExerciseInputDto)
  exercises!: WorkoutExerciseInputDto[];
}

export class CreateRoutineDto {
  @ApiProperty({ example: 'Hipertrofia ABC', minLength: 2, maxLength: 150 })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({ type: [WorkoutInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkoutInputDto)
  workouts?: WorkoutInputDto[];
}

export class ReplaceRoutineDto {
  @ApiProperty({ example: 1, minimum: 1, description: 'Expected current routine revision for optimistic locking' })
  @IsInt()
  @Min(1)
  baseRevision!: number;

  @ApiProperty({ example: 'Hipertrofia ABC - Fase 2', minLength: 2, maxLength: 150 })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;

  @ApiProperty({ type: [WorkoutInputDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkoutInputDto)
  workouts!: WorkoutInputDto[];
}

export class CopyRoutineDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Student to receive the copied ASSIGNED routine (requires active link)',
  })
  @IsOptional()
  @IsUUID()
  targetTraineeId?: string;

  @ApiPropertyOptional({
    description: 'When true, creates a TEMPLATE owned by the author',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  asTemplate?: boolean;

  @ApiPropertyOptional({ minLength: 2, maxLength: 150 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;
}

export class ApplyRoutineTemplateDto {
  @ApiProperty({ format: 'uuid', description: 'Actively linked student that will receive the draft' })
  @IsUUID()
  traineeId!: string;

  @ApiPropertyOptional({ minLength: 2, maxLength: 150 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;
}
