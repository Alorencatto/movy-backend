import { CursorPaginationQueryDto } from '../../common/pagination/pagination-query.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PlannedSetType,
  RunWorkoutType,
  WorkoutModality,
  WorkoutSegmentRole,
  WorkoutWeekday,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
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

  @ApiPropertyOptional({
    example: 90,
    minimum: 0,
    description: 'Rest after this set, in seconds. Prefer over exercise-level restSeconds.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3600)
  restSeconds?: number | null;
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

  @ApiPropertyOptional({
    example: 90,
    minimum: 0,
    description:
      'Legacy default rest for the exercise. Prefer plannedSets[].restSeconds for per-set rest.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3600)
  restSeconds?: number | null;

  @ApiPropertyOptional({
    type: String,
    maxLength: 16,
    nullable: true,
    description: 'Consecutive exercises with the same key form a group. Rest follows the last exercise.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  groupKey?: string | null;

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

export class WorkoutSegmentInputDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Existing segment ID to preserve across revisions',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 1, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(100)
  position!: number;

  @ApiProperty({ enum: WorkoutSegmentRole, example: WorkoutSegmentRole.WORK })
  @IsEnum(WorkoutSegmentRole)
  role!: WorkoutSegmentRole;

  @ApiPropertyOptional({ example: 5, minimum: 2, description: 'Required when role is REPEAT_GROUP' })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(100)
  repeatCount?: number | null;

  @ApiPropertyOptional({ example: 1000, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200_000)
  targetDistanceMeters?: number | null;

  @ApiPropertyOptional({ example: 600, minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(86400)
  targetDurationSeconds?: number | null;

  @ApiPropertyOptional({ example: 230, minimum: 60, description: 'Pace lower bound in sec/km' })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(3600)
  targetPaceSecPerKmMin?: number | null;

  @ApiPropertyOptional({ example: 240, minimum: 60, description: 'Pace upper bound in sec/km' })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(3600)
  targetPaceSecPerKmMax?: number | null;

  @ApiPropertyOptional({ example: 'RPE 6' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;

  @ApiPropertyOptional({
    type: [WorkoutSegmentInputDto],
    description: 'Children only allowed when role is REPEAT_GROUP',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkoutSegmentInputDto)
  children?: WorkoutSegmentInputDto[];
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

  @ApiPropertyOptional({
    enum: WorkoutModality,
    default: WorkoutModality.STRENGTH,
    description: 'STRENGTH uses exercises; RUNNING uses segments',
  })
  @IsOptional()
  @IsEnum(WorkoutModality)
  modality?: WorkoutModality;

  @ApiPropertyOptional({
    enum: RunWorkoutType,
    description: 'Required when modality is RUNNING; must be null/omitted for STRENGTH',
  })
  @IsOptional()
  @IsEnum(RunWorkoutType)
  runType?: RunWorkoutType | null;

  @ApiPropertyOptional({
    example: '2026-12-15',
    description: 'Specific calendar date for execution (YYYY-MM-DD).',
  })
  @IsOptional()
  @IsDateString()
  scheduledDate?: string | null;

  @ApiPropertyOptional({
    enum: WorkoutWeekday,
    description: 'Recurring weekday for execution. Cannot be combined with scheduledDate.',
  })
  @IsOptional()
  @IsEnum(WorkoutWeekday)
  scheduledWeekday?: WorkoutWeekday | null;

  @ApiPropertyOptional({
    type: [WorkoutExerciseInputDto],
    description: 'Required (possibly empty) for STRENGTH; must be empty for RUNNING',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkoutExerciseInputDto)
  exercises?: WorkoutExerciseInputDto[];

  @ApiPropertyOptional({
    type: [WorkoutSegmentInputDto],
    description: 'Required (non-empty) for RUNNING; must be empty for STRENGTH',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkoutSegmentInputDto)
  segments?: WorkoutSegmentInputDto[];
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

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'When asTemplate=true, attach the template to a studio library',
  })
  @IsOptional()
  @IsUUID()
  studioId?: string;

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

export class RenameRoutineTemplateDto {
  @ApiProperty({ minLength: 2, maxLength: 150, example: 'Hipertrofia ABC' })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name!: string;
}

const routineStatuses = ['DRAFT', 'ACTIVE', 'ARCHIVED'] as const;
const templateScopes = ['all', 'system', 'mine', 'studio'] as const;

export class ListRoutinesQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ enum: routineStatuses })
  @IsOptional()
  @IsIn(routineStatuses)
  status?: (typeof routineStatuses)[number];

  @ApiPropertyOptional({
    enum: templateScopes,
    default: 'all',
    description:
      'Template list only: system=Movy curated, mine=own personal templates, studio=unit libraries, all=union',
  })
  @IsOptional()
  @IsIn(templateScopes)
  scope?: (typeof templateScopes)[number];

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'When scope=studio, filter a single studio library (must be a membership)',
  })
  @IsOptional()
  @IsUUID()
  studioId?: string;
}

export class DuplicateWorkoutDto {
  @ApiPropertyOptional({ minLength: 2, maxLength: 150 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  name?: string;
}

export class RoutineStatusResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: routineStatuses })
  status!: (typeof routineStatuses)[number];

  @ApiProperty({ enum: ['ASSIGNED', 'TEMPLATE'] })
  kind!: 'ASSIGNED' | 'TEMPLATE';

  @ApiProperty()
  revision!: number;

  @ApiProperty({ format: 'date-time' })
  updatedAt!: string;
}
